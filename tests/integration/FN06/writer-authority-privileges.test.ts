import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { writerHash } from '../../../contracts/runtime/project-writer-authority-v1.ts';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';

test('앱 역할은 두 표를 직접 읽거나 쓸 수 없고, 함수도 다른 사람과 꾸며 낸 사건을 거절한다', async () => {
  const w = await openWriterQa(), { qa } = w, admin = await openAdmin();
  try {
    await w.ok(w.establish(null));
    for (const table of ['project_writer_authority_events', 'project_writer_authority_heads']) for (const sql of [`SELECT * FROM anvil.${table}`, `DELETE FROM anvil.${table}`, `UPDATE anvil.${table} SET scope_hash=scope_hash`]) await assert.rejects(qa.pool.query(sql), { code: '42501' }, sql);
    for (const name of ['writer_access_state', 'writer_access_apply', 'writer_access_registration', 'writer_access_human']) assert.equal((await qa.pool.query("SELECT bool_or(has_function_privilege('anvil_v3_app',oid,'EXECUTE')) ok FROM pg_proc WHERE proname=$1", [name])).rows[0].ok, false, name);
    const session = (await qa.pool.query('SELECT id FROM anvil.auth_sessions WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL', [qa.user, qa.own.clientId])).rows[0].id;
    const read = (args: string[]) => qa.pool.query('SELECT anvil.writer_authority_read($1,$2,$3,$4) s', args);
    assert.equal((await read([session, qa.user, qa.own.clientId, qa.projectId])).rows[0].s.events.length, 2);
    await assert.rejects(read([randomUUID(), qa.user, qa.own.clientId, qa.projectId]), { code: '42501' }); await assert.rejects(read([session, qa.user, qa.own.clientId, randomUUID()]), { code: '42501' });
    // 앱이 함수로 스스로 활성 사건을 만들어 넣을 수 없다.
    const [event] = (await w.poll()).requests, snapshot = { ...event!.snapshot, kind: 'ACTIVATED' }, forged = { events: [{ ref: { id: randomUUID(), version: 1, contentHash: writerHash(snapshot) }, snapshot }], head: null };
    await assert.rejects(qa.pool.query('SELECT anvil.writer_authority_connector_write($1,$2)', [w.registration.id, JSON.stringify(forged)]), /WRITER_REQUEST_CONFLICT/);
    await assert.rejects(qa.pool.query('SELECT anvil.writer_authority_human_write($1,$2,$3,$4,$5,$6)', [session, qa.user, qa.own.clientId, qa.projectId, event!.snapshot.commandRef!.id, JSON.stringify(forged)]), { code: '42501' });
    assert.equal((await admin.query('SELECT count(*)::int n FROM anvil.project_writer_authority_events WHERE project_id=$1', [qa.projectId])).rows[0].n, 2);
  } finally { await admin.end(); await qa.close(); }
});
