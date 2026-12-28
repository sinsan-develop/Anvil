import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';
import { canonicalJson, contentHash } from '../../../contracts/canonical.ts';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { collectProjectControlLedgerInventory } from '../../../apps/server/modules/backups/project-control-ledger-inventory.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

type Qa = Awaited<ReturnType<typeof openDefinitionQa>>;
interface Device { token: string; csrfToken: string; clientId: string }
let admin: Pool;
before(async () => { admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 }); await requireDisposableDb(admin); });
after(async () => { await admin?.end(); });

/** 기기 쿠키 없이 로그인하면 언제나 새 기기다. */
const newDevice = async (qa: Qa, reauth = true): Promise<Device> => { const made = await qa.access.login(qa.loginName, qa.password, '새 기기', 'device-' + randomUUID()); return reauth ? qa.access.reauthenticate(made.token, made.csrfToken, qa.password, 'device-' + made.clientId) : made; };
const headersOf = (device: Device) => ({ host: 'localhost:3830', origin: 'https://localhost:3830', cookie: '__Host-anvil.sid=' + device.token, 'x-anvil-csrf': device.csrfToken });
const url = (qa: Qa) => `/api/v1/projects/${qa.projectId}/control/takeover`;
const status = (qa: Qa, device: Device) => qa.app.inject({ method: 'GET', url: url(qa), headers: headersOf(device) });
const body = (device: Device, extra: Record<string, unknown> = {}) => ({ schemaVersion: 1, commandId: randomUUID() as string, clientId: device.clientId, expectedGeneration: 1, expectedVersion: 1, endPreviousSession: false, reason: '새 기기에서 이어서 작업', ...extra });
const take = (qa: Qa, device: Device, payload: Record<string, unknown> = body(device)) => qa.app.inject({ method: 'POST', url: url(qa), headers: headersOf(device), payload });
const logout = (qa: Qa, device: Device) => qa.access.logout(device.token, device.csrfToken);
const control = async (qa: Qa) => (await qa.pool.query('SELECT actor_id,client_id,generation::int,version::int FROM anvil.project_control WHERE project_id=$1', [qa.projectId])).rows[0];
const traces = async (qa: Qa) => (await admin.query("SELECT (SELECT count(*)::int FROM anvil.control_takeovers WHERE project_id=$1) AS takeovers,(SELECT count(*)::int FROM anvil.commands WHERE project_id=$1) AS commands,(SELECT count(*)::int FROM anvil.auth_sessions WHERE user_id=$2 AND revoked_at IS NULL) AS sessions", [qa.projectId, qa.user])).rows[0];
const savePolicy = async (qa: Qa, device: Device, controlGeneration: number, operations = ['requestApproval', 'decideApproval'], approval: string[] = []) => {
  const head = (await qa.pool.query('SELECT id,head_version::int FROM anvil.permission_policies WHERE project_id=$1', [qa.projectId])).rows[0];
  const rule = (ruleId: string, list: string[], disposition: string) => ({ ruleId, subjectRef: { kind: 'HUMAN', userId: qa.user }, operations: list, targetScopes: [{ kind: 'PROJECT', projectId: qa.projectId }], disposition, limitPolicyRef: null, expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  return command(qa, device, 'savePermissionPolicy', { rules: [rule('AUTO', operations, 'AUTO'), ...(approval.length ? [rule('ASK', approval, 'REQUIRE_APPROVAL')] : [])], reason: '정책 확인', reviewRefs: [] }, { controlGeneration, targetId: head.id, expectedVersion: head.head_version });
};
const command = (qa: Qa, device: Device, operation: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => { const value = qa.command(operation, payload, { clientId: device.clientId, ...extra }); return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/commands`, headers: { ...headersOf(device), 'idempotency-key': value.commandId }, payload: value }); };
const code = (response: { statusCode: number; json(): any }) => [response.statusCode, response.json().code];
const scenario = (name: string, work: (qa: Qa) => Promise<void>, auto = ['requestApproval', 'decideApproval'], approval: string[] = []) => test(name, async () => { const qa = await openDefinitionQa(auto, approval); try { await work(qa); } finally { await qa.close(); } });

scenario('새 기기에서 이어받으면 저장되고 옛 기기는 거절되며 다시 이어받을 수 있다', async qa => {
  await logout(qa, qa.own);
  const second = await newDevice(qa), before = await status(qa, second); assert.equal(before.statusCode, 200, before.body);
  const view = before.json(); assert.equal(view.state, 'AVAILABLE'); assert.equal(view.reason, null); assert.deepEqual(view.control, { generation: 1, version: 1 });
  assert.equal(view.previousDevice.label, '연결 정의 QA'); assert.equal(view.previousDevice.sessionActive, false); assert.equal(view.approvalsToRepeat, 0);
  assert.deepEqual(code(await savePolicy(qa, second, 1)), [403, 'PROJECT_CONTROL_REQUIRED']);
  const request = body(second), taken = await take(qa, second, request); assert.equal(taken.statusCode, 200, taken.body);
  const result = taken.json(); assert.equal(result.status, 'APPLIED'); assert.deepEqual(result.data.nextControl, { actorId: qa.user, clientId: second.clientId, generation: 2, version: 2 }); assert.equal(result.data.endedSessions, 0);
  assert.deepEqual(await control(qa), { actor_id: qa.user, client_id: second.clientId, generation: 2, version: 2 });
  assert.equal((await status(qa, second)).json().state, 'CURRENT');
  const saved = await savePolicy(qa, second, 2); assert.equal(saved.statusCode, 200, saved.body);
  // 같은 명령은 처음 결과를 돌려주고 세대를 다시 올리지 않는다. 내용이 다르면 거절한다.
  const again = await take(qa, second, request); assert.equal(again.statusCode, 200); assert.deepEqual(again.json(), result);
  assert.deepEqual(code(await take(qa, second, { ...request, reason: '다른 이유' })), [409, 'IDEMPOTENCY_CONFLICT']);
  assert.equal((await control(qa)).generation, 2);
  // 옛 기기 번호로 다시 로그인해도 저장할 수 없다. 이어받으면 세대 3이 된다.
  await logout(qa, second); const third = await newDevice(qa);
  assert.deepEqual(code(await savePolicy(qa, third, 2)), [403, 'PROJECT_CONTROL_REQUIRED']);
  const next = await take(qa, third, body(third, { expectedGeneration: 2, expectedVersion: 2 })); assert.equal(next.statusCode, 200, next.body);
  assert.equal((await savePolicy(qa, third, 3)).statusCode, 200);
  // 로그인 정보는 기록과 응답에 남지 않는다.
  const rows = JSON.stringify((await admin.query('SELECT (SELECT jsonb_agg(to_jsonb(t)) FROM anvil.control_takeovers t WHERE project_id=$1) AS a,(SELECT jsonb_agg(to_jsonb(c)) FROM anvil.commands c WHERE project_id=$1) AS b,(SELECT jsonb_agg(to_jsonb(e)) FROM anvil.audit_events e WHERE project_id=$1) AS c', [qa.projectId])).rows) + taken.body + before.body;
  for (const secret of [qa.password, second.token, second.csrfToken, third.token, third.csrfToken, contentHash(second.token)]) assert(!rows.includes(secret));
  // 백업의 명령 원장이 이어받기 기록을 원 명령과 맞춰 읽는다.
  const ledger = await collectProjectControlLedgerInventory(qa.access, third.token, { projectId: qa.projectId, limits: { metadataBytes: 16777216, inputBytes: 1, fileCount: 1, deadlineMs: 10000 } }, new AbortController().signal);
  const moved = ledger.commands.filter((row: any) => row.controlTakeover); assert.deepEqual(moved.map((row: any) => row.controlTakeover.nextGeneration).sort(), [2, 3]);
});

scenario('옛 기기에 로그인이 남아 있으면 끝내기를 선택해야 하고 그 기기의 로그인만 끝난다', async qa => {
  const other = await newDevice(qa, false), next = await newDevice(qa), before = await traces(qa);
  assert.equal((await status(qa, next)).json().previousDevice.sessionActive, true);
  assert.deepEqual(code(await take(qa, next)), [409, 'CONTROL_TAKEOVER_SESSION_ACTIVE']); assert.deepEqual(await traces(qa), before);
  const invalidated: string[] = [], session = (await qa.pool.query('SELECT id FROM anvil.auth_sessions WHERE client_id=$1 AND revoked_at IS NULL', [qa.own.clientId])).rows[0].id;
  qa.access.installationKeyRegistry = { invalidateSession: (id: string) => { invalidated.push(id); } } as unknown as NonNullable<Qa['access']['installationKeyRegistry']>;
  const taken = await take(qa, next, body(next, { endPreviousSession: true })); delete qa.access.installationKeyRegistry; assert.equal(taken.statusCode, 200, taken.body); assert.equal(taken.json().data.endedSessions, 1);
  assert.deepEqual(invalidated, [session]); assert(!taken.body.includes(session));
  assert.equal((await qa.app.inject({ method: 'GET', url: '/api/v1/session', headers: qa.headers })).statusCode, 401);
  assert.equal((await qa.app.inject({ method: 'GET', url: '/api/v1/session', headers: headersOf(other) })).statusCode, 200);
});

scenario('조건을 어기면 정해진 코드로 거절하고 권한과 기록을 바꾸지 않는다', async qa => {
  await logout(qa, qa.own);
  const plain = await newDevice(qa, false), next = await newDevice(qa), initial = await control(qa), before = await traces(qa);
  assert.deepEqual(code(await take(qa, plain)), [412, 'REAUTHENTICATION_REQUIRED']);
  await qa.pool.query("UPDATE anvil.auth_sessions SET reauth_until=now()-interval '1 second' WHERE client_id=$1", [plain.clientId]); assert.deepEqual(code(await take(qa, plain)), [412, 'REAUTHENTICATION_REQUIRED']);
  for (const extra of [{ expectedGeneration: 2 }, { expectedVersion: 2 }]) assert.deepEqual(code(await take(qa, next, body(next, extra))), [409, 'CONTROL_GENERATION_CONFLICT']);
  for (const extra of [{ expectedGeneration: 0 }, { expectedVersion: '1' }, { endPreviousSession: 1 }, { reason: ' ' }, { reason: 'x'.repeat(2001) }, { commandId: 'x' }, { extra: true }, { clientId: randomUUID() }]) assert.equal((await take(qa, next, body(next, extra))).statusCode, 400, JSON.stringify(extra).slice(0, 80));
  assert.equal((await qa.app.inject({ method: 'POST', url: url(qa), headers: { ...headersOf(next), origin: 'https://evil.test' }, payload: body(next) })).statusCode, 403);
  assert.equal((await qa.app.inject({ method: 'POST', url: url(qa), headers: { ...headersOf(next), 'x-anvil-csrf': plain.csrfToken }, payload: body(next) })).statusCode, 403);
  await admin.query('ALTER TABLE anvil.projects DISABLE TRIGGER USER'); await admin.query('UPDATE anvil.projects SET archived_at=now() WHERE id=$1', [qa.projectId]);
  assert.deepEqual(code(await take(qa, next)), [412, 'PROJECT_ARCHIVED']); assert.equal((await status(qa, next)).json().reason, 'PROJECT_ARCHIVED');
  await admin.query('UPDATE anvil.projects SET archived_at=NULL WHERE id=$1', [qa.projectId]); await admin.query('ALTER TABLE anvil.projects ENABLE TRIGGER USER');
  assert.deepEqual(await control(qa), initial); assert.deepEqual(await traces(qa), before);
  const denials = (await qa.pool.query("SELECT reason_code FROM anvil.audit_events WHERE project_id=$1 AND source_kind='SERVER_DENIAL'", [qa.projectId])).rows.map(row => row.reason_code);
  for (const reason of ['REAUTHENTICATION_REQUIRED', 'CONTROL_GENERATION_CONFLICT', 'PROJECT_ARCHIVED']) assert(denials.includes(reason), reason);
  assert.equal((await take(qa, next)).statusCode, 200);
  assert.deepEqual(code(await take(qa, next, body(next, { expectedGeneration: 2, expectedVersion: 2 }))), [409, 'CONTROL_TAKEOVER_NOT_ALLOWED'], '이미 이 기기가 가진 권한은 옮기지 않는다');
});

scenario('소유자가 아니거나 다른 사용자가 권한을 가지면 이어받을 수 없다', async qa => {
  const stranger = randomUUID(); await qa.pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'다른 사용자','ACTIVE')", [stranger, 'qa-' + stranger]);
  await qa.pool.query('INSERT INTO anvil.password_credentials SELECT $1,argon2_phc,1 FROM anvil.password_credentials WHERE user_id=$2', [stranger, qa.user]);
  const made = await qa.access.login('qa-' + stranger, qa.password, '다른 기기', stranger), other = await qa.access.reauthenticate(made.token, made.csrfToken, qa.password, stranger);
  assert.equal((await status(qa, other)).statusCode, 404); assert.equal((await take(qa, other)).statusCode, 404);
  const role = (participation: string, version: number) => qa.save('saveProjectMembership', { targetUserRef: { kind: 'HUMAN', userId: stranger }, participation, reason: '참여 확인' }, version ? { targetId: stranger, expectedVersion: version } : {});
  for (const [version, participation] of ['VIEWER', 'HANDOFF_ELIGIBLE'].entries()) { await role(participation, version); assert.deepEqual(code(await status(qa, other)), [403, 'PROJECT_WRITE_DENIED']); assert.deepEqual(code(await take(qa, other, body(other, { endPreviousSession: true }))), [403, 'PROJECT_WRITE_DENIED'], participation); }
  // 정식 인계로 다른 사용자가 권한을 가진 상태만 만든다. 인계 절차는 검사하지 않는다.
  await admin.query('ALTER TABLE anvil.project_control DISABLE TRIGGER USER'); await admin.query('UPDATE anvil.project_control SET actor_id=$2,client_id=$3 WHERE project_id=$1', [qa.projectId, stranger, other.clientId]); await admin.query('ALTER TABLE anvil.project_control ENABLE TRIGGER USER');
  const next = await newDevice(qa), view = (await status(qa, next)).json(); assert.equal(view.reason, 'CONTROL_TAKEOVER_NOT_ALLOWED'); assert.equal(view.previousDevice, null, '다른 사용자의 기기 정보는 보이지 않는다');
  assert.deepEqual(code(await take(qa, next, body(next, { endPreviousSession: true }))), [409, 'CONTROL_TAKEOVER_NOT_ALLOWED']); assert.equal((await control(qa)).actor_id, stranger);
}, ['saveProjectMembership']);

scenario('앱 역할은 기록을 꾸미거나 기록 없이 권한을 옮길 수 없다', async qa => {
  await logout(qa, qa.own); const next = await newDevice(qa), rejected = async (sql: string, args: unknown[], reason: RegExp, settle = true) => { const db = await qa.pool.connect(); try { await db.query('BEGIN'); await assert.rejects(async () => { await db.query(sql, args); if (settle) await db.query('SET CONSTRAINTS ALL IMMEDIATE'); }, reason); } finally { await db.query('ROLLBACK'); db.release(); } };
  const move = (set: string, args: unknown[] = []) => rejected(`UPDATE anvil.project_control SET ${set} WHERE project_id=$1`, [qa.projectId, ...args], /FN15_CONTROL_CAS_INCOMPLETE/);
  await move('client_id=$2,generation=2,version=2', [next.clientId]); await move('client_id=$2', [next.clientId]); await move('client_id=$2,generation=3,version=3', [next.clientId]);
  assert.equal((await take(qa, next)).statusCode, 200);
  // 지난 이어받기 기록을 다시 쓰거나 다른 사용자로 옮길 수 없다.
  await move('client_id=$2,generation=1,version=1', [qa.own.clientId]); await move('client_id=$2,generation=3,version=3', [qa.own.clientId]); await move('actor_id=$2,generation=3,version=3', [randomUUID()]);
  for (const sql of ['INSERT INTO anvil.control_takeovers SELECT * FROM anvil.control_takeovers WHERE project_id=$1', 'UPDATE anvil.control_takeovers SET ended_sessions=9 WHERE project_id=$1', 'DELETE FROM anvil.control_takeovers WHERE project_id=$1']) await rejected(sql, [qa.projectId], /permission denied for table control_takeovers/);
  await assert.rejects(admin.query('DELETE FROM anvil.control_takeovers WHERE project_id=$1', [qa.projectId]), /FN15_ACCEPTANCE_METADATA_IMMUTABLE/);
  // 원 명령과 감사 기록도 나중에 바꾸거나 지울 수 없다.
  for (const sql of ["UPDATE anvil.commands SET result_ref='{}' WHERE project_id=$1 AND operation='takeOverControl'", "DELETE FROM anvil.commands WHERE project_id=$1 AND operation='takeOverControl'"]) await rejected(sql, [qa.projectId], /CONTROL_TAKEOVER_HISTORY_IMMUTABLE/);
  for (const [sql, table] of [["DELETE FROM anvil.audit_events WHERE project_id=$1 AND reason_code='CONTROL_TAKEN_OVER'", 'audit_events'], ["UPDATE anvil.authorization_receipts SET policy_ref='{}' WHERE scope_id=$1", 'authorization_receipts']] as const) await rejected(sql, [qa.projectId], new RegExp('permission denied for table ' + table));
  // 확인 함수는 활성 세션이 아니면 답하지 않는다.
  await rejected('SELECT anvil.fn15_takeover_status($2,$3,$4,$1)', [qa.projectId, randomUUID(), qa.user, next.clientId], /FN01_ACTIVE_SESSION_REQUIRED/);
  await rejected('SELECT anvil.fn15_takeover_execution_present($1)', [qa.projectId], /permission denied for function/);
  await rejected('SELECT anvil.fn15_takeover_blocked($1)', [qa.projectId], /permission denied for function/);
});

scenario('동시에 이어받으면 하나만 성공하고 옛 기기의 저장과 섞이지 않는다', async qa => {
  const devices = [await newDevice(qa), await newDevice(qa)], raced = await Promise.all(devices.map(device => take(qa, device, body(device, { endPreviousSession: true }))));
  assert.deepEqual(raced.map(r => r.statusCode).sort(), [200, 409], raced.map(r => r.body).join()); assert.equal(raced.find(r => r.statusCode === 409)!.json().code, 'CONTROL_GENERATION_CONFLICT');
  const winner = devices[raced.findIndex(r => r.statusCode === 200)]!, next = await newDevice(qa); assert.deepEqual(await control(qa), { actor_id: qa.user, client_id: winner.clientId, generation: 2, version: 2 });
  const [saved, taken] = await Promise.all([savePolicy(qa, winner, 2), take(qa, next, body(next, { expectedGeneration: 2, expectedVersion: 2, endPreviousSession: true }))]);
  assert.equal(taken.statusCode, 200, taken.body); assert([200, 401].includes(saved.statusCode), saved.body);
  const versions = (await qa.pool.query('SELECT head_version::int FROM anvil.permission_policies WHERE project_id=$1', [qa.projectId])).rows[0].head_version; assert.equal(versions, saved.statusCode === 200 ? 2 : 1);
  const same = await newDevice(qa), repeated = body(same, { expectedGeneration: 3, expectedVersion: 3, endPreviousSession: true }), both = await Promise.all([take(qa, same, repeated), take(qa, same, repeated)]);
  assert.deepEqual(both.map(r => r.statusCode), [200, 200]); assert.deepEqual(both[0]!.json(), both[1]!.json()); assert.equal((await control(qa)).generation, 4);
});

scenario('옛 승인은 새 기기에서 쓸 수 없고 새로 받은 승인은 쓸 수 있다', async qa => {
  const other = randomUUID(); await qa.pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'참여자','ACTIVE')", [other, 'qa-' + other]);
  const payload = { targetUserRef: { kind: 'HUMAN', userId: other }, participation: 'VIEWER', reason: '참여 확인' }, commandId = randomUUID();
  const approve = async (device: Device, controlGeneration: number, candidateCommandId: string, decide = true) => {
    const details = { reason: '참여 확인', risks: { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '없음' }, rollback: { method: '새 판 저장', limitations: '이력은 남는다', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), actionScope: { operation: 'saveProjectMembership', targetRef: null, expectedVersion: 0, payloadHash: contentHash(canonicalJson(payload)), baselineRefs: [], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: device.clientId }, controlGeneration }, candidateCommandId };
    const asked = await command(qa, device, 'requestApproval', { details, candidatePayload: payload }, { controlGeneration }); assert.equal(asked.statusCode, 200, asked.body); const { request } = asked.json().data; if (!decide) return null;
    const done = await command(qa, device, 'decideApproval', { requestId: request.id, expectedVersion: 1, scopeDigest: request.scopeDigest, decision: 'APPROVE', reason: '이번만 허용' }, { controlGeneration, targetId: request.id, expectedVersion: 1 }); assert.equal(done.statusCode, 200, done.body);
    return { requestId: request.id, decisionId: done.json().data.decision.id, scopeDigest: request.scopeDigest };
  };
  const old = await approve(qa.own, 1, commandId); await approve(qa.own, 1, randomUUID(), false); await logout(qa, qa.own);
  const next = await newDevice(qa); assert.equal((await status(qa, next)).json().approvalsToRepeat, 2); assert.equal((await take(qa, next)).statusCode, 200);
  const denied = await command(qa, next, 'saveProjectMembership', payload, { commandId, controlGeneration: 2, approvalRef: old }); assert(denied.statusCode >= 400 && denied.statusCode < 500, denied.body);
  assert.equal((await qa.pool.query('SELECT count(*)::int n FROM anvil.project_members WHERE user_id=$1', [other])).rows[0].n, 0);
  const fresh = randomUUID(), approvalRef = await approve(next, 2, fresh), saved = await command(qa, next, 'saveProjectMembership', payload, { commandId: fresh, controlGeneration: 2, approvalRef }); assert.equal(saved.statusCode, 200, saved.body);
}, ['requestApproval', 'decideApproval'], ['saveProjectMembership']);

scenario('업로드 도중 이어받으면 옛 업로드는 완료되지 않고 새 기기의 업로드는 저장된다', async qa => {
  const next = await newDevice(qa), upload = (device: Device, controlGeneration: number, text: string) => { const bytes = Buffer.from(text), value = qa.command('uploadArtifact', { mediaType: 'text/plain;charset=utf-8', bytes: bytes.length, contentHash: contentHash(text) }, { clientId: device.clientId, controlGeneration }); return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/files`, headers: { ...headersOf(device), 'content-type': 'application/octet-stream', 'idempotency-key': value.commandId, 'x-anvil-command': JSON.stringify(value) }, payload: bytes }); };
  // 파일을 쓰기 시작했다고 기록한 직후, 다음 DB 연결 전에 이어받기를 끼워 넣는다.
  const connect = qa.pool.connect.bind(qa.pool) as () => Promise<PoolClient>; let started = false, taken: Awaited<ReturnType<typeof take>> | undefined;
  (qa.pool as any).connect = async (callback?: any) => {
    if (callback) return (Pool.prototype.connect as any).call(qa.pool, callback);
    if (started) { started = false; taken = await take(qa, next, body(next, { endPreviousSession: true })); }
    const db = await connect(); return { query: async (sql: any, args: any) => { const result = await db.query(sql, args); if (typeof sql === 'string' && sql.includes('anvil.quota_start(')) started = true; return result; }, release: (error?: any) => db.release(error) };
  };
  const old = await upload(qa.own, 1, '옛 기기 자료'); delete (qa.pool as any).connect;
  assert.equal(taken?.statusCode, 200, taken?.body); assert(old.statusCode >= 400, old.body);
  assert.equal((await qa.pool.query("SELECT count(*)::int n FROM anvil.commands WHERE project_id=$1 AND operation='uploadArtifact'", [qa.projectId])).rows[0].n, 0);
  const saved = await upload(next, 2, '새 기기 자료'); assert.equal(saved.statusCode, 201, saved.body);
}, ['uploadArtifact']);

scenario('실행 관련 표마다 기록이 하나라도 있으면 거절한다', async qa => {
  await logout(qa, qa.own); const next = await newDevice(qa), session = (await qa.pool.query('SELECT id FROM anvil.auth_sessions WHERE client_id=$1 AND revoked_at IS NULL', [next.clientId])).rows[0].id;
  const tables = ['executions', 'execution_commands', 'execution_grants', 'execution_preparations', 'execution_start_origins', 'execution_start_permits', 'execution_challenges', 'execution_credentials', 'execution_ownership_heads', 'execution_ownership_events', 'writer_claims', 'project_writer_authority_heads', 'project_writer_authority_events', 'stage_runs', 'queue_requests', 'delivery_outbox', 'provider_session_claims', 'native_preparation_authorities', 'native_receive_tickets', 'native_receive_heads', 'normal_start_preparation_claims'];
  for (const table of tables) {
    // 같은 열을 가진 빈 표로 잠시 바꿔 행 하나만 있는 상태를 만든다. 실행 기록의 내용은 검사 대상이 아니다.
    await admin.query(`ALTER TABLE anvil.${table} RENAME TO takeover_original`);
    try { await admin.query(`CREATE TABLE anvil.${table}(LIKE anvil.takeover_original)`);
      for (const { attname } of (await admin.query('SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnotnull AND attnum>0', ['anvil.' + table])).rows) await admin.query(`ALTER TABLE anvil.${table} ALTER COLUMN ${attname} DROP NOT NULL`);
      await admin.query(`INSERT INTO anvil.${table}(project_id) VALUES($1)`, [qa.projectId]);
      assert.equal((await admin.query('SELECT anvil.fn15_takeover_execution_present($1) v', [qa.projectId])).rows[0].v, true, table + ' (다른 사용자에게 넘길 때)');
      assert.equal((await status(qa, next)).json().reason, 'CONTROL_TAKEOVER_EXECUTION_PRESENT', table); await assert.rejects(qa.pool.query('SELECT anvil.fn15_takeover_control($1,$2,$3,$4,$5::jsonb)', [session, qa.user, next.clientId, qa.projectId, JSON.stringify({ ...body(next), operation: 'takeOverControl', projectId: qa.projectId })]), /CONTROL_TAKEOVER_EXECUTION_PRESENT/, table);
      // 빈 대역 행은 일부 표의 완결 검사를 통과하지 못해 거절 감사를 저장할 수 없으므로 HTTP 응답은 이 표로만 확인한다.
      if (table === 'executions') assert.deepEqual(code(await take(qa, next)), [409, 'CONTROL_TAKEOVER_EXECUTION_PRESENT']);
    } finally { await admin.query(`DROP TABLE IF EXISTS anvil.${table}`); await admin.query(`ALTER TABLE anvil.takeover_original RENAME TO ${table}`); }
  }
  assert.equal((await control(qa)).generation, 1); assert.equal((await take(qa, next)).statusCode, 200);
});
