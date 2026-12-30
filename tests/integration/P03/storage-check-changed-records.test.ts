import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { ApiClient } from '../../../apps/web/src/api/client.ts';
import { readDocument } from '../../../apps/web/src/features/design-trace/api.ts';
import { continueDocumentSave, editDocument, newDocument, prepareDocumentSave } from '../../../apps/web/src/features/design-trace/editor-api.ts';
import { continueDocumentProposal, prepareDocumentProposal } from '../../../apps/web/src/features/design-trace/proposal-api.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

const FAILED = /PROJECT_STORAGE_QUOTA_INTEGRITY_FAILED/;
const tables = ['project_storage_reservations', 'commands', 'authorization_receipts', 'artifacts', 'audit_events', 'document_proposals'];

async function open() {
  const qa = await openDefinitionQa(['uploadArtifact', 'saveDocumentDraft', 'proposeDocumentChange']);
  const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 4 });
  await requireDisposableDb(admin);
  const upload = (text: string) => {
    const bytes = Buffer.from(text), body = qa.command('uploadArtifact', { mediaType: 'text/plain;charset=utf-8', bytes: bytes.length, contentHash: createHash('sha256').update(bytes).digest('hex') });
    return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/files`, headers: { ...qa.headers, 'content-type': 'application/octet-stream', 'x-anvil-command': JSON.stringify(body) }, payload: bytes });
  };
  const saved = async (text: string) => { const r = await upload(text); assert.equal(r.statusCode, 201, r.body); return r.json().data.artifactRef.artifactId as string; };
  /** 화면과 같은 코드로 문서를 저장하고 변경 제안을 남긴다. */
  const propose = async () => {
    const client = new ApiClient(async (input, init) => {
      const r = await qa.app.inject({ method: init?.method as 'GET' | 'POST', url: String(input), headers: { ...qa.headers, ...Object.fromEntries(new Headers(init?.headers).entries()) }, payload: init?.body instanceof Uint8Array ? Buffer.from(init.body) : typeof init?.body === 'string' ? init.body : undefined });
      return new Response(new Uint8Array(r.rawPayload), { status: r.statusCode, headers: { 'content-type': String(r.headers['content-type'] ?? '') } });
    });
    const session = { user: { id: qa.user }, clientId: qa.own.clientId, csrfToken: qa.own.csrfToken };
    const form = (await qa.app.inject({ method: 'GET', url: '/api/v1/forms/a6f30000-0000-4000-8000-000000000002/versions/1', headers: qa.headers })).json();
    const first = newDocument(qa.projectId, form, qa.user, 1), lines = ['# 문서'];
    for (const item of form.definition.items) { first.content.sections.push({ itemId: item.itemId, anchor: 'line:' + (lines.length + 1) }); lines.push('## ' + item.title, '내용'); }
    Object.assign(first, { title: '문서', body: lines.join('\n'), reason: '시험', dirty: true });
    const ref = await continueDocumentSave(client, await prepareDocumentSave(first, session), session, () => {}, () => true);
    const next = editDocument(qa.projectId, await readDocument(client, qa.projectId, ref.id, 1), qa.user, 1); Object.assign(next, { body: next.body + '\n바꾼 줄', reason: '제안', dirty: true });
    await continueDocumentProposal(client, await prepareDocumentProposal(next, session), session, () => {}, () => true);
  };
  /** 관리자가 다른 보호를 끄고 고친다. 저장 공간 확인 트리거만 남겨 그 확인이 알아채는지 본다. */
  const guards = async (state: 'OFF' | 'ON') => {
    for (const table of tables) {
      await admin.query(`ALTER TABLE anvil.${table} ${state === 'OFF' ? 'DISABLE' : 'ENABLE'} TRIGGER USER`);
      if (state === 'OFF') for (const { tgname } of (await admin.query("SELECT t.tgname FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid=('anvil.'||$1)::regclass AND p.proname='quota_final_guard'", [table])).rows) await admin.query(`ALTER TABLE anvil.${table} ENABLE TRIGGER ${tgname}`);
    }
  };
  const inside = async (work: (db: PoolClient) => Promise<unknown>) => {
    const db = await admin.connect();
    try { await db.query('BEGIN'); await work(db); await db.query('COMMIT'); } catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; } finally { db.release(); }
  };
  const row = async (id: string) => (await admin.query("SELECT r.id,r.server_command_id command FROM anvil.project_storage_reservations r WHERE r.project_id=$1 AND r.plan_json->'parts'->0->>'id'=$2", [qa.projectId, id])).rows[0] as { id: string; command: string };
  return { qa, admin, upload, saved, propose, guards, inside, row, close: async () => { await admin.end(); await qa.close(); } };
}

/** 저장 공간 확인을 부르는 변경 하나. 값은 바꾸지 않는다. */
const touch = 'UPDATE anvil.project_storage_accounts SET updated_at=clock_timestamp() WHERE project_id=$1';

test('저장 기록이 늘어도 저장 한 번이 자세히 확인하는 기록 수는 늘지 않는다', async () => {
  const w = await open();
  try {
    const original = (await w.admin.query("SELECT pg_get_functiondef('anvil.quota_settled_complete_before_source(anvil.project_storage_reservations)'::regprocedure) d")).rows[0].d as string;
    await w.admin.query('CREATE SEQUENCE anvil.qa_detail_checks');
    await w.admin.query(original.replace(/\nBEGIN\n/, "\nBEGIN\n PERFORM pg_catalog.nextval('anvil.qa_detail_checks');\n"));
    const count = async () => (await w.admin.query('SELECT CASE WHEN is_called THEN last_value ELSE 0 END::int n FROM anvil.qa_detail_checks')).rows[0].n as number;
    const checks = async (text: string) => { const before = await count(); await w.saved(text); return (await count()) - before; };
    await w.saved('첫 파일'); const early = await checks('두 번째'); for (let i = 0; i < 8; i++) await w.saved('쌓는 파일 ' + i); await w.propose(); const late = await checks('나중 파일');
    assert.ok(early > 0, '이번에 저장한 기록은 자세히 확인한다'); assert.equal(late, early);
  } finally { await w.close(); }
});

test('이번 거래에서 과거 기록과 연결된 행을 고치거나 지우면 저장점 안이라도 거절한다', async () => {
  const w = await open();
  try {
    const id = await w.saved('지킬 파일'), old = await w.row(id); await w.propose(); await w.saved('다른 파일');
    const proposal = (await w.admin.query("SELECT server_command_id command FROM anvil.project_storage_reservations WHERE project_id=$1 AND operation='proposeDocumentChange'", [w.qa.projectId])).rows[0].command as string;
    await w.guards('OFF');
    await w.inside(db => db.query(touch, [w.qa.projectId]));
    const changes: [string, string, string][] = [
      ['기록의 계획 해시', "UPDATE anvil.project_storage_reservations SET plan_hash=repeat('0',64) WHERE id=$1", old.id],
      ['명령의 요청 해시', "UPDATE anvil.commands SET request_hash=repeat('0',64) WHERE id=$1", old.command],
      ['영수증의 범위', "UPDATE anvil.authorization_receipts SET scope_digest=repeat('0',64) WHERE command_id=$1", old.command],
      ['파일의 해시', "UPDATE anvil.artifacts SET content_hash=repeat('0',64) WHERE id=$1", id],
      ['감사의 결과', "UPDATE anvil.audit_events SET outcome='DENIED' WHERE command_id=$1", old.command],
      ['감사의 대상', "UPDATE anvil.audit_events SET target_ref='{}'::jsonb WHERE command_id=$1", old.command],
      ['감사 지우기', 'DELETE FROM anvil.audit_events WHERE command_id=$1', old.command],
      ['감사 하나 더', "INSERT INTO anvil.audit_events SELECT (jsonb_populate_record(e,jsonb_build_object('event_id',gen_random_uuid(),'server_sequence',(SELECT max(server_sequence)+1 FROM anvil.audit_events m WHERE m.project_id=e.project_id)))).* FROM anvil.audit_events e WHERE e.command_id=$1", old.command],
      ['제안의 내용', "UPDATE anvil.document_proposals SET proposal_json='{}'::jsonb WHERE command_id=$1", proposal],
      ['제안 지우기', 'DELETE FROM anvil.document_proposals WHERE command_id=$1', proposal],
      ['제안의 파일 해시', "UPDATE anvil.artifacts SET content_hash=repeat('0',64) WHERE command_id=$1", proposal],
    ];
    for (const [name, sql, key] of changes) {
      for (const nested of [false, true]) {
        await assert.rejects(w.inside(async db => {
          if (nested) await db.query('SAVEPOINT s');
          assert.equal((await db.query(sql, [key])).rowCount, 1, name);
          if (nested) await db.query('RELEASE SAVEPOINT s');
          await db.query(touch, [w.qa.projectId]);
        }), FAILED, name + (nested ? ' (저장점)' : ''));
      }
    }
    await w.inside(db => db.query(touch, [w.qa.projectId]));
    await w.guards('ON'); await w.saved('이어서 저장');
  } finally { await w.close(); }
});

test('저장 기록이 없는 파일이나 끝난 저장 명령이 있으면 거절한다', async () => {
  const w = await open();
  try {
    const id = await w.saved('본보기 파일');
    const policy = (await w.admin.query("SELECT id FROM anvil.commands WHERE project_id=$1 AND operation='savePermissionPolicy' AND state='APPLIED'", [w.qa.projectId])).rows[0].id as string;
    await w.guards('OFF');
    const changes: [string, string, unknown[]][] = [
      ['기록 없는 파일', "INSERT INTO anvil.artifacts SELECT (jsonb_populate_record(b,jsonb_build_object('id',n.id,'command_id',$2::uuid,'storage_key','blobs/'||b.project_id||'/'||n.id))).* FROM anvil.artifacts b,(SELECT gen_random_uuid() id) n WHERE b.id=$1", [id, policy]],
      ['기록 없는 저장 명령', "UPDATE anvil.commands SET operation='saveCheckpoint' WHERE id=$1", [policy]],
    ];
    for (const [name, sql, args] of changes) await assert.rejects(w.inside(async db => { assert.equal((await db.query(sql, args)).rowCount, 1, name); await db.query(touch, [w.qa.projectId]); }), FAILED, name);
    await w.guards('ON'); await w.saved('이어서 저장');
  } finally { await w.close(); }
});

test('이미 끝난 손상이라도 감사 행이 없어졌거나 하나 더 있으면 다음 저장이 알아챈다', async () => {
  const w = await open();
  try {
    const old = await w.row(await w.saved('지킬 파일')); await w.saved('다른 파일');
    // 모든 보호를 끄고 고쳐 이미 끝난 손상을 만든다. 되돌리면 다시 저장된다.
    const damage = async (sql: string, args: unknown[]) => { await w.admin.query('ALTER TABLE anvil.audit_events DISABLE TRIGGER USER'); const r = await w.admin.query(sql, args); await w.admin.query('ALTER TABLE anvil.audit_events ENABLE TRIGGER USER'); assert.equal(r.rowCount, 1); };
    const extra = randomUUID();
    await damage("INSERT INTO anvil.audit_events SELECT (jsonb_populate_record(e,jsonb_build_object('event_id',$2::uuid,'server_sequence',(SELECT max(server_sequence)+1 FROM anvil.audit_events m WHERE m.project_id=e.project_id)))).* FROM anvil.audit_events e WHERE e.command_id=$1", [old.command, extra]);
    assert.notEqual((await w.upload('감사가 둘일 때')).statusCode, 201);
    await damage('DELETE FROM anvil.audit_events WHERE event_id=$1', [extra]); await w.saved('되돌린 뒤');
    await damage('DELETE FROM anvil.audit_events WHERE command_id=$1', [old.command]);
    assert.notEqual((await w.upload('감사가 없을 때')).statusCode, 201);
  } finally { await w.close(); }
});

test('다른 거래가 오래 열려 있어도, 동시에 저장해도 모두 저장되고 변조는 거절한다', async () => {
  const w = await open(), holder = await w.admin.connect();
  try {
    await holder.query('BEGIN'); await holder.query('SELECT pg_current_xact_id()');
    const id = await w.saved('열린 거래 뒤에 저장'), old = await w.row(id);
    // 겹쳐서 밀린 저장은 화면처럼 다시 보낸다. 넷 다 끝내 저장돼야 한다.
    const eventually = async (text: string) => { let last = ''; for (let i = 0; i < 30; i++) { const r = await w.upload(text); if (r.statusCode === 201) return; assert.ok(r.statusCode === 409 || r.statusCode === 503, r.body); last = r.body; await new Promise(done => setTimeout(done, 100)); } assert.fail('저장되지 않음 ' + last); };
    await Promise.all([1, 2, 3, 4].map(n => eventually('동시 저장 ' + n)));
    await w.guards('OFF');
    const tamper = () => assert.rejects(w.inside(db => db.query("UPDATE anvil.artifacts SET content_hash=repeat('0',64) WHERE id=$1", [id])), FAILED);
    await tamper(); await holder.query('COMMIT'); await tamper();
    await w.guards('ON'); await w.saved('거래가 끝난 뒤 ' + randomUUID()); await w.guards('OFF');
    await assert.rejects(w.inside(async db => { await db.query("UPDATE anvil.commands SET request_hash=repeat('0',64) WHERE id=$1", [old.command]); }), FAILED);
    await assert.rejects(w.inside(async db => { await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'); await db.query('SELECT 1'); await db.query("UPDATE anvil.artifacts SET content_hash=repeat('0',64) WHERE id=$1", [id]); await db.query(touch, [w.qa.projectId]); }), FAILED);
  } finally { holder.release(); await w.close(); }
});
