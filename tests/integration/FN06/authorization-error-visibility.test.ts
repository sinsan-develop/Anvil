import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

// 권한 누락이 '승인 거절'로 가려지지 않는지 확인한다. 일회용 DB에서만 앱의 조회 권한을 잠시 뺀다.
const known = '11000000-0000-4000-8000-000000000001';
/** 이름, 인자 형식, 앞의 형식 검사를 지나야 하는 검사에만 쓰는 인자 원문. */
const checks: [string, string[], string?][] = [
  ['check_execution_grant_revocation', ['uuid', 'uuid', 'jsonb']],
  ['check_initial_execution_graph_pre0083', ['uuid', 'uuid']],
  ['check_recovery_grant', ['uuid', 'uuid', 'jsonb']],
  ['check_stop_command_pre0098', ['uuid', 'uuid', 'jsonb', 'boolean']],
  ['connection_candidate_approval_target_before_membership', ['uuid', 'jsonb']],
  ['context_preparation_manifest_valid', ['uuid', 'jsonb'], `'${known}','{"projectId":"${known}","version":1,"preparationInput":{},"sourceAuthorizationVerified":false,"budgetVerified":false,"ready":false,"executionAuthorized":false,"dispatchPerformed":false}'`],
  ['execution_queue_authorized_pre0083', ['uuid', 'uuid']],
  ['fn05_context_approval_execution_valid', ['uuid', 'uuid', 'uuid', 'boolean']],
  ['fn06_capability_complete', ['uuid']],
  ['fn06_definition_report_complete', ['uuid']],
  ['fn08_start_material_complete', ['uuid', 'uuid']],
  ['fn09_prepare_approval_execution_valid', ['uuid', 'uuid', 'uuid', 'boolean']],
  ['fn09_responsible_approval_execution_valid', ['uuid', 'uuid', 'uuid', 'boolean']],
  ['fn09_understanding_approval_valid', ['uuid', 'uuid', 'uuid', 'boolean']],
  ['fn09_understanding_candidate_valid', ['uuid', 'uuid']],
  ['fn10_limit_policy_approval_execution_valid', ['uuid', 'uuid', 'uuid', 'boolean']],
  ['fn10_stage_start_approval_execution_valid', ['uuid', 'uuid', 'uuid', 'boolean']],
  ['material_registration_complete_send_0062', ['uuid', 'uuid']],
  ['normal_initial_graph', ['uuid', 'uuid']],
  ['normal_instruction_authorized', ['uuid', 'uuid']],
  ['normal_instruction_graph', ['uuid', 'uuid']],
  ['normal_instruction_permit_receipt_valid', ['anvil.execution_receipts']],
  ['normal_queue_authorized', ['uuid', 'uuid']],
  ['normal_start_material_complete', ['uuid', 'uuid']],
  ['normal_stop_graph', ['uuid', 'uuid', 'jsonb', 'boolean']],
  ['one_time_consumption_command_before_membership', ['uuid', 'uuid', 'uuid']],
  ['one_time_consumption_command_before_source', ['uuid', 'uuid', 'uuid']],
  ['result_rework_plan_current', ['uuid', 'jsonb', 'text', 'text'], `'${known}','{"id":"${known}","version":1,"contentHash":"${'a'.repeat(64)}"}','x','x'`],
  ['synthetic_grant_deadline', ['uuid', 'uuid', 'bigint', 'text']],
  ['synthetic_material_binding_complete', ['uuid', 'uuid']],
];
const guards: [string, string, object?][] = [
  ['guard_execution_acknowledgement', 'execution_acknowledgements'], ['guard_execution_challenge', 'execution_challenges'], ['guard_execution_observation', 'execution_observations', { transport: 'SYNTHETIC_ONLY' }],
  ['guard_execution_observation_result', 'execution_observation_results'], ['guard_execution_start_permit', 'execution_start_permits', { state: 'SYNTHETIC_CONSUMED_NO_AUTHORITY' }], ['guard_initial_execution_row', 'executions'],
  ['guard_instruction_permit', 'execution_instruction_permits', { state: 'SYNTHETIC_INSTRUCTION_CONSUMED_NO_AUTHORITY' }], ['guard_normal_execution_observation', 'execution_observations', { transport: 'NORMAL_PROTECTED' }], ['guard_normal_instruction_permit', 'execution_instruction_permits', { state: 'NORMAL_INSTRUCTION_PERMITTED' }],
  ['guard_provider_session_claim', 'provider_session_claims'], ['guard_synthetic_credential_reservation', 'execution_credentials'], ['guard_synthetic_execution_receipt', 'execution_receipts'], ['guard_understanding_review', 'understanding_reviews'],
];
const openAdmin = async () => { const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 }); await requireDisposableDb(admin); return admin; };
const change = { operation: 'proposeDocumentSourceChange', expectedVersion: 1 };
/** 표를 읽기 전에 형식부터 보는 검사도 있어 형식 검사 함수의 실행 권한도 함께 뺀다. */
async function withhold(admin: Pool) {
  // 앱에 준 표·열 조회 권한을 그대로 적어 두고 뺀 뒤, 돌려주는 함수로 되돌린다. 같은 파일의 다음 시험도 이 DB를 쓴다.
  const held = (await admin.query("SELECT c.relname,NULL AS attname FROM pg_class c,aclexplode(c.relacl) g WHERE c.relnamespace='anvil'::regnamespace AND c.relkind='r' AND c.relowner=current_user::regrole AND g.grantee='anvil_v3_app'::regrole AND g.privilege_type='SELECT' UNION ALL SELECT c.relname,a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid,aclexplode(a.attacl) g WHERE c.relnamespace='anvil'::regnamespace AND c.relkind='r' AND c.relowner=current_user::regrole AND g.grantee='anvil_v3_app'::regrole AND g.privilege_type='SELECT'")).rows;
  assert.ok(held.length > 100);
  const shape = 'EXECUTE ON FUNCTION anvil.execution_json_shape(jsonb,text[]),anvil.context_metadata_reason(text)', each = (sql: (row: any, columns: string) => string) => admin.query(held.map(row => sql(row, row.attname ? `(${row.attname})` : '')).join(';'));
  await each((row, columns) => `REVOKE SELECT${columns} ON anvil.${row.relname} FROM anvil_v3_app`); await admin.query(`REVOKE ${shape} FROM PUBLIC,anvil_v3_app`);
  return async () => { await each((row, columns) => `GRANT SELECT${columns} ON anvil.${row.relname} TO anvil_v3_app`); await admin.query(`GRANT ${shape} TO anvil_v3_app`); };
}
const values: Record<string, () => string> = { uuid: () => `'${randomUUID()}'::uuid`, jsonb: () => `'${JSON.stringify(change)}'::jsonb`, boolean: () => 'false', bigint: () => '1::bigint', text: () => `'x'::text`, 'anvil.execution_receipts': () => `jsonb_populate_record(NULL::anvil.execution_receipts,'{}')` };
const refused = (error: any) => ({ code: error.code, message: error.message });

test('권한이 모두 있으면 검사 30개는 없는 자료를 지금처럼 거절하고, 조회 권한이 빠지면 거절 대신 권한 오류를 올린다', async () => {
  const qa = await openDefinitionQa(['requestApproval']), admin = await openAdmin();
  try {
    const run = async () => {
      const seen: Record<string, unknown> = {};
      for (const [name, types, exact] of checks) seen[name] = await qa.pool.query(`SELECT anvil.${name}(${exact ?? types.map(type => values[type]!()).join(',')}) ok`).then(result => result.rows[0].ok, error => /^permission denied for/.test(error.message) ? error.code : refused(error));
      return seen;
    };
    const expected = (value: unknown) => Object.fromEntries(checks.map(([name]) => [name, value]));
    assert.deepEqual(await run(), { ...expected(false), synthetic_grant_deadline: null });
    const restore = await withhold(admin), seen = await run(); await restore();
    assert.deepEqual(seen, expected('42501'));
  } finally { await admin.end(); await qa.close(); }
});

test('저장 검사 13개는 잘못된 저장을 지금 문구로 거절하고, 조회 권한이 빠지면 권한 오류를 그대로 올린다', async () => {
  const qa = await openDefinitionQa(['requestApproval']), admin = await openAdmin();
  try {
    // 표마다 다른 검사가 먼저 멈추지 않도록 확인할 저장 검사만 켜 둔다.
    const only = async (name: string, table: string, on: boolean) => { for (const { tgname } of (await admin.query("SELECT t.tgname FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid=$1::regclass AND NOT t.tgisinternal AND p.proname<>$2", ['anvil.' + table, name])).rows) await admin.query(`ALTER TABLE anvil.${table} ${on ? 'ENABLE' : 'DISABLE'} TRIGGER ${tgname}`); };
    const run = async () => {
      const seen: Record<string, unknown> = {};
      for (const [name, table, snapshot] of guards) { await only(name, table, false); seen[name] = await qa.pool.query(`INSERT INTO anvil.${table} ${snapshot ? `(snapshot_json) VALUES('${JSON.stringify(snapshot)}')` : 'DEFAULT VALUES'}`).then(() => 'STORED', refused); await only(name, table, true); }
      return seen as Record<string, { code: string; message: string }>;
    };
    // 제공자 세션 기록은 전용 역할만 넣는다. 저장 검사까지 닿도록 이 시험에서만 앱에 넣기를 허용한다.
    await admin.query('GRANT INSERT ON anvil.provider_session_claims TO anvil_v3_app');
    const before = await run();
    for (const [name] of guards) { assert.equal(before[name]!.code, '42501', name); assert.match(before[name]!.message, /^[A-Z][A-Z0-9_]+$/, name); }
    const restore = await withhold(admin), after = await run(); await restore(); await admin.query('REVOKE INSERT ON anvil.provider_session_claims FROM anvil_v3_app');
    for (const [name] of guards) { assert.equal(after[name]!.code, '42501', name); assert.match(after[name]!.message, /^permission denied for/, name); }
  } finally { await admin.end(); await qa.close(); }
});

test('검사에 필요한 표가 없으면 거절이 아니라 구성 오류를 올린다', async () => {
  const qa = await openDefinitionQa(['requestApproval']), admin = await openAdmin();
  try {
    await admin.query('ALTER TABLE anvil.document_source_links RENAME TO document_source_links_missing');
    await assert.rejects(qa.pool.query('SELECT anvil.connection_candidate_approval_target_before_membership($1,$2)', [randomUUID(), JSON.stringify(change)]), { code: '42P01' });
  } finally { await admin.query('ALTER TABLE anvil.document_source_links_missing RENAME TO document_source_links'); await admin.end(); await qa.close(); }
});

test('승인 요청 저장 중 권한이 빠지면 서버는 시스템 점검으로 알리고 아무것도 저장하지 않는다', async t => {
  const logs: string[] = []; t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args.join(' ')); });
  const qa = await openDefinitionQa(['requestApproval'], ['prepareNativeBoundary']), admin = await openAdmin(), signature = 'EXECUTE ON FUNCTION anvil.native_preparation_target_current(uuid,jsonb)';
  try {
    const risks = { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '없음' }, targetRef = { id: randomUUID(), version: 1, contentHash: 'a'.repeat(64) }, count = async () => (await admin.query('SELECT count(*)::int n FROM anvil.commands')).rows[0].n;
    const send = async () => { const r = await qa.send(qa.command('requestApproval', { details: { reason: '경계 확인', risks, rollback: { method: '중지', limitations: '없음', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 600_000).toISOString(), actionScope: { operation: 'prepareNativeBoundary', targetRef, expectedVersion: 1, payloadHash: 'b'.repeat(64), baselineRefs: [targetRef], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 }, candidateCommandId: randomUUID() } })); return [r.statusCode, r.json().code]; };
    const before = await count();
    assert.deepEqual(await send(), [503, 'STORAGE_FAILED'], '없는 대상은 지금처럼 거절된다'); assert.deepEqual(logs, []);
    await admin.query(`REVOKE ${signature} FROM anvil_v3_app`); const unchecked = await send(); await admin.query(`GRANT ${signature} TO anvil_v3_app`);
    assert.deepEqual(unchecked, [503, 'AUTHORIZATION_CHECK_FAILED']); assert.equal(await count(), before);
    assert.equal(logs.length, 1); assert.match(logs[0]!, /connection_candidate_approval_target_before_source/);
  } finally { await admin.end(); await qa.close(); }
});

test('43개 함수는 호출자 권한으로 남고 오류 처리만 같은 형식이다', async () => {
  const admin = await openAdmin();
  try {
    const names = [...checks, ...guards].map(([name]) => name), rows = (await admin.query("SELECT proname,prosecdef,prosrc FROM pg_proc WHERE pronamespace='anvil'::regnamespace AND proname=ANY($1)", [names])).rows;
    assert.equal(rows.length, 43);
    for (const row of rows) {
      assert.equal(row.prosecdef, false, row.proname);
      assert.match(row.prosrc, /EXCEPTION\s+WHEN insufficient_privilege THEN IF SQLERRM ~ '\^\[A-Z\]\[A-Z0-9_\]\+\$' THEN ([^;]+);END IF;RAISE;\s+WHEN undefined_function OR undefined_table OR undefined_column THEN RAISE;\s+WHEN OTHERS THEN \1;/, row.proname);
    }
  } finally { await admin.end(); }
});
