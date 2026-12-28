import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';

/** 거래 안에서만 검사 함수를 바꿔 보고 되돌린다. 기록 하나를 다시 검사시켜 결과를 본다. */
test('용량은 빠른 값으로 먼저 보고, 한도를 넘을 때만 정확히 재며, 거절 기준은 그대로다', async () => {
  const w = await openWriterQa(), admin = await openAdmin(), db = await admin.connect();
  try {
    await w.ok(w.establish(null)); const head = await w.answer(); await w.ok(w.reserve(head.ref)); await w.answer();
    const project = w.qa.projectId;
    const definition = (await db.query("SELECT pg_get_functiondef('anvil.writer_authority_final()'::regprocedure) d")).rows[0].d as string;
    const { exact, fast, narrow } = (await db.query(`WITH v AS (SELECT jsonb_build_object('ref',jsonb_build_object('id',x.id,'version',x.version,'contentHash',x.content_hash),'snapshot',anvil.writer_authority_event_snapshot(x)) j FROM anvil.project_writer_authority_events x WHERE x.project_id=$1
      UNION ALL SELECT jsonb_build_object('ref',jsonb_build_object('id',h.id,'version',h.head_generation,'contentHash',h.content_hash),'snapshot',anvil.writer_authority_head_snapshot(h)) FROM anvil.project_writer_authority_heads h WHERE h.project_id=$1), s AS (SELECT octet_length(anvil.execution_authority_canonical(j)) e,octet_length(j::text) f FROM v)
      SELECT sum(e)::int exact,sum(f)::int fast,min(f-e)::int narrow FROM s`, [project])).rows[0];
    assert.ok(narrow >= 0 && fast > exact, '빠른 값은 정확한 값보다 작을 수 없다');
    // 표를 바꾸지 않고 검사만 다시 돌리려고, 같은 함수를 되돌릴 시험용 표의 방아쇠로 건다.
    const check = async (edit: (body: string) => string) => {
      await db.query('BEGIN');
      try {
        await db.query(edit(definition));
        await db.query('CREATE TABLE anvil.capacity_probe(project_id uuid)'); await db.query('CREATE TRIGGER probe AFTER INSERT ON anvil.capacity_probe FOR EACH ROW EXECUTE FUNCTION anvil.writer_authority_final()');
        try { await db.query('INSERT INTO anvil.capacity_probe VALUES($1)', [project]); return null; } catch (error) { return (error as Error).message; }
      } finally { await db.query('ROLLBACK'); }
    };
    const limit = (bytes: number) => (body: string) => { assert.ok(body.includes('67108864')); return body.replaceAll('67108864', String(bytes)); };
    assert.equal(await check(body => body), null);
    assert.equal(await check(body => body.replaceAll('anvil.execution_authority_canonical(', 'anvil.must_not_be_called(')), null, '한도 안에서는 정확한 크기를 재지 않는다');
    assert.equal(await check(limit(exact)), null, '빠른 값만 넘고 정확한 값이 한도와 같으면 받아들인다');
    assert.equal(await check(limit(exact - 1)), 'WRITER_CAPACITY_EXCEEDED');
  } finally { db.release(); await admin.end(); await w.qa.close(); }
});
