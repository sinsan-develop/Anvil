import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';
import { canonicalJson, contentHash } from '../../../contracts/canonical.ts';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import type { DocumentSourceObservationPort } from '../../../apps/server/modules/documents/document-source-observation.ts';
import { proofBytes, publicKeyFingerprint } from '../../../apps/server/modules/connections/registration-proof.ts';
import { connectorRef, registrationRef } from '../../../apps/server/modules/connections/project-registrations.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

type Qa = Awaited<ReturnType<typeof openDefinitionQa>>;
type Ref = { id: string; version: number; contentHash: string };
const hash = (value: unknown) => contentHash(canonicalJson(value as any));
const ref = (value: string = randomUUID()): Ref => ({ id: value, version: 1, contentHash: 'a'.repeat(64) });
const openAdmin = async () => { const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 }); await requireDisposableDb(admin); return admin; };
const risks = { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '없음' };
const session = async (qa: Qa) => (await qa.pool.query('SELECT id FROM anvil.auth_sessions WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL', [qa.user, qa.own.clientId])).rows[0].id as string;
/** 되돌릴 지점 안에서 조건을 바꾸고 같은 검사를 다시 부른다. 바꾼 행이 없으면 시험이 틀린 것이다. 지점을 닫지 않으면 뒤의 저장이 하위 트랜잭션에 들어가 같은 트랜잭션 확인에 걸린다. */
const probe = async (db: PoolClient, check: () => Promise<unknown>, sql?: string, args: unknown[] = []) => {
  await db.query('SAVEPOINT probe');
  try { if (sql) assert.equal((await db.query(sql, args)).rowCount, 1, sql); return await check(); } finally { await db.query('ROLLBACK TO SAVEPOINT probe'); await db.query('RELEASE SAVEPOINT probe'); }
};
const setting = "SELECT set_config($1,$2,true)";

/** 실제 등록·증명·확인 API로 신뢰된 연결기를 만든다. */
async function trustedConnector(qa: Qa) {
  const host = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), spki = host.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), fingerprint = publicKeyFingerprint(spki);
  const signature = (payload: any) => sign('sha256', proofBytes(payload), { key: host.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const post = async (url: string, payload: Record<string, unknown>) => { const r = await qa.app.inject({ method: 'POST', url: '/api/v1/connectors/' + url, headers: { host: qa.headers.host, origin: qa.headers.origin }, payload }); assert.equal(r.statusCode, 200, url + ' ' + r.body); return r.json(); };
  const expiresAt = new Date(Date.now() + 600_000).toISOString();
  const made = await qa.save('registerConnector', { kind: 'HOST_TRUST_REGISTRATION', hostLabel: '시험 host', expectedHostFingerprint: fingerprint, policyRef: qa.policyRef, expiresAt, reason: '연결 확인' }), id = made.registrationRef.id;
  const { challenge } = await post('enroll', { registrationId: id, oneTimeCode: made.oneTimeCode, observedHostFingerprint: fingerprint, clientNonce: randomBytes(32).toString('base64url'), connectorVersion: 'synthetic-qa-1', publicKeySpki: spki });
  const proved = await post(`registrations/${id}/proof`, { challengeId: challenge.id, payload: challenge.payload, signature: signature(challenge.payload) });
  await qa.save('confirmConnectorRegistration', { registrationId: id, observedHostFingerprint: fingerprint, scopeDigest: proved.scopeDigest, decision: 'APPROVE', reason: '지문 확인' }, { targetId: id, expectedVersion: proved.registrationRef.version });
  const payload = { ...challenge.payload, clientNonce: randomBytes(32).toString('base64url'), expiresAt }, fresh = (await post(`registrations/${id}/exchange`, { kind: 'CHALLENGE', payload, signature: signature(payload) })).challenge;
  await post(`registrations/${id}/exchange`, { kind: 'ISSUE', challengeId: fresh.id, payload: fresh.payload, signature: signature(fresh.payload) });
  const row = (await qa.pool.query('SELECT r.*,c.generation FROM anvil.connector_registrations r JOIN anvil.connectors c ON c.id=r.connector_id WHERE r.id=$1', [id])).rows[0];
  return { registrationRef: registrationRef(row), connectorRef: connectorRef(row, Number(row.generation)) };
}
type Command = ReturnType<Qa['command']>;
/** 실제 요청·결정 API를 거친 승인 참조. */
async function decided(qa: Qa, command: Command, targetRef: Ref | null, decision = 'APPROVE', baselineRefs: Ref[] = []) {
  const details = { reason: '소스 확인', risks, rollback: { method: '연결 해제', limitations: '이력은 남는다', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), actionScope: { operation: command.operation, targetRef, expectedVersion: command.expectedVersion, payloadHash: hash(command.payload), baselineRefs, environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 }, candidateCommandId: command.commandId };
  const { request } = await qa.save('requestApproval', { details });
  const saved = await qa.save('decideApproval', { requestId: request.id, expectedVersion: 1, scopeDigest: request.scopeDigest, decision, reason: '이번만 결정' }, { targetId: request.id, expectedVersion: 1 });
  return { requestId: request.id, decisionId: saved.decision.id, scopeDigest: request.scopeDigest } as any;
}

test('승인받은 문서 연결과 소스 변경이 끝까지 저장되고 잘못된 승인은 거절된다', async () => {
  // 파일을 읽는 실제 연결기만 정해 둔 관측값으로 대신한다. 승인·저장량·저장 검사는 모두 실제 경로다.
  const observed = new Map<string, { blob: any; root: any; trust: any; record?: any }>();
  const port: DocumentSourceObservationPort = {
    read: async (_db, _actor, scope, snapshotRef) => {
      const source = observed.get(snapshotRef.id)!;
      if (!source.record) {
        const now = Date.now(), snapshot = { scope: { ...scope, documentRef: { ...scope.documentRef } }, sourceRootRef: source.root, sourceSnapshotRef: { ...snapshotRef }, blobHash: source.blob.contentHash, artifactRef: source.blob, registrationRef: source.trust.registrationRef, connectorRef: source.trust.connectorRef, proofRef: ref(), observedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 600_000).toISOString() };
        source.record = { ref: { id: randomUUID(), version: 1, contentHash: hash(snapshot) }, snapshot };
      }
      return structuredClone(source.record);
    },
    current: async (_db, _actor, record) => structuredClone(record),
  };
  const qa = await openDefinitionQa([...assignmentOperations, 'requestApproval', 'decideApproval', 'registerConnector', 'confirmConnectorRegistration', 'saveSourceRoot'], ['linkDocumentSource', 'proposeDocumentSourceChange'], port), admin = await openAdmin();
  const connect = qa.pool.connect.bind(qa.pool) as () => Promise<PoolClient>, seen: Record<string, unknown>[] = []; let hook: ((db: PoolClient, args: any[]) => Promise<void>) | null = null;
  // 승인 소비를 넣기 직전에 같은 트랜잭션에서 조건을 바꿔 본다. 서버의 앞선 검사가 아니라 DB 검사 자체를 확인한다.
  (qa.pool as any).connect = async (callback?: any) => {
    if (callback) return (Pool.prototype.connect as any).call(qa.pool, callback);
    const db = await connect();
    return { query: async (sql: any, args: any) => { if (hook && typeof sql === 'string' && sql.startsWith('INSERT INTO anvil.approval_consumptions')) await hook(db, args); return db.query(sql, args); }, release: (error?: any) => db.release(error) };
  };
  try {
    await confirmedAssignment(qa);
    const documents = (await qa.pool.query('SELECT d.document_id,d.version::int,d.content_hash,d.content_json FROM anvil.document_versions d JOIN anvil.documents h ON h.id=d.document_id AND h.head_version=d.version WHERE d.project_id=$1 ORDER BY d.document_id', [qa.projectId])).rows;
    const documentRef = { id: documents[0].document_id, version: documents[0].version, contentHash: documents[0].content_hash }, before = documents[0].content_json.body, after = documents[1].content_json.body;
    const trust = await trustedConnector(qa), root = (await qa.save('saveSourceRoot', { declaration: { hostLabel: '시험 host', displayName: '원 소스', pathHint: '/srv/source', reason: '위치 선언', connectorId: trust.connectorRef.id }, baseRef: null, reason: '최초 선언' })).ref;
    const observe = (blob: any) => { const snapshotRef = ref(); observed.set(snapshotRef.id, { blob, root, trust }); return snapshotRef; };
    const sessionId = await session(qa);
    hook = async (db, [, projectId, decisionId, commandId]) => {
      const check = (decision = decisionId, command = commandId) => async () => (await db.query('SELECT anvil.one_time_consumption_command_authorized($1,$2,$3) ok', [projectId, command, decision])).rows[0].ok;
      const other = (await db.query('SELECT id FROM anvil.commands WHERE project_id=$1 AND id<>$2 LIMIT 1', [projectId, commandId])).rows[0].id;
      seen.push({
        exact: await probe(db, check()), decision: await probe(db, check(randomUUID())), actor: await probe(db, check(), setting, ['anvil.actor_id', randomUUID()]), client: await probe(db, check(), setting, ['anvil.client_id', randomUUID()]),
        command: await probe(db, check(), setting, ['anvil.command_id', other]), session: await probe(db, check(), 'UPDATE anvil.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sessionId]),
        helper: await probe(db, async () => (await db.query('SELECT anvil.document_source_approval_current($1,$2) ok', [other, decisionId])).rows[0].ok),
      });
    };
    // 관찰 기록은 앱 역할에 읽기 보호가 있어 소유자 연결로 센다.
    const counts = async () => (await admin.query('SELECT (SELECT count(*)::int FROM anvil.document_source_links WHERE project_id=$1) links,(SELECT count(*)::int FROM anvil.document_source_observation_events WHERE project_id=$1) events,(SELECT count(*)::int FROM anvil.document_proposals WHERE project_id=$1) proposals', [qa.projectId])).rows[0];
    const status = async (approval: any) => (await qa.pool.query('SELECT status FROM anvil.approval_requests WHERE id=$1', [approval.requestId])).rows[0].status;
    const refused = async (body: Command) => { const was = await counts(), r = await qa.send(body); assert.notEqual(r.statusCode, 200); assert.deepEqual(await counts(), was); };

    const link = qa.command('linkDocumentSource', { documentRef, sourceRootId: root.id, relativePath: 'docs/design.md', sourceSnapshotRef: observe(before), blobHash: before.contentHash, reason: '원 소스 연결' });
    await refused(link);
    const rejected = await decided(qa, link, null, 'REJECT'); await refused({ ...link, approvalRef: rejected });
    const first = { ...link, commandId: randomUUID() }, approval = await decided(qa, first, null);
    await refused({ ...first, payload: { ...first.payload, reason: '승인과 다른 내용' }, approvalRef: approval });
    // 새 연결 저장은 원본 검증 기능이 켜질 때까지 제품이 닫아 둔다(0040). 승인 소비까지 통과해도 함께 되돌아간다.
    const closed = { ...link, commandId: randomUUID() }, unused = await decided(qa, closed, null);
    await refused({ ...closed, approvalRef: unused }); assert.equal(await status(unused), 'APPROVED'); assert.equal(seen.length, 1);
    // 일회용 DB에서만 그 문을 열어 승인 검사 뒤의 저장까지 확인한다.
    await admin.query('ALTER TABLE anvil.document_source_links DISABLE TRIGGER source_content_no_link_insert');
    const linked = await qa.send({ ...first, approvalRef: approval }); assert.equal(linked.statusCode, 200, linked.body); assert.equal(linked.json().data.status, 'DOCUMENT_SOURCE_LINKED');
    assert.equal(await status(approval), 'CONSUMED'); assert.deepEqual(await counts(), { links: 1, events: 1, proposals: 0 });
    await refused({ ...first, commandId: randomUUID(), approvalRef: approval });

    const linkRef = linked.json().data.ref as Ref, change = (choice: string, blob: any) => qa.command('proposeDocumentSourceChange', { sourceLinkRef: linkRef, observedSnapshotRef: observe(blob), choice, reason: '소스 변경 확인' }, { targetId: linkRef.id, expectedVersion: 1 });
    // 승인 대상 확인: 실제 연결과 정확히 같은 참조만 맞다.
    const target = async (targetRef: Ref) => { const scope = { operation: 'proposeDocumentSourceChange', targetRef, expectedVersion: 1, payloadHash: 'a'.repeat(64), baselineRefs: [], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 }; return (await qa.pool.query('SELECT anvil.connection_candidate_approval_target_valid($1,$2) ok', [qa.projectId, JSON.stringify(scope)])).rows[0].ok; };
    assert.equal(await target(linkRef), true); assert.equal(await target({ ...linkRef, contentHash: 'b'.repeat(64) }), false); assert.equal(await target({ ...linkRef, id: randomUUID() }), false);
    for (const [choice, blob, total] of [['KEEP_SERVER', before, { links: 1, events: 2, proposals: 0 }], ['COLLECT_PROPOSAL', after, { links: 1, events: 3, proposals: 1 }]] as const) {
      const next = change(choice, blob); await refused(next);
      const allowed = await decided(qa, next, linkRef), r = await qa.send({ ...next, approvalRef: allowed });
      assert.equal(r.statusCode, 200, choice + ' ' + r.body); assert.equal(r.json().data.status, 'DOCUMENT_SOURCE_CHANGE_RECORDED'); assert.equal(await status(allowed), 'CONSUMED'); assert.deepEqual(await counts(), total);
      await refused({ ...next, commandId: randomUUID(), approvalRef: allowed });
    }
    assert.deepEqual(seen, Array(4).fill({ exact: true, decision: false, actor: false, client: false, command: false, session: false, helper: false }));
  } finally { await admin.end(); await qa.close(); }
});

const insertRow = (db: Pool | PoolClient, table: string, row: Record<string, unknown>) => { const names = Object.keys(row); return db.query(`INSERT INTO anvil.${table}(${names.join(',')}) VALUES(${names.map((_, n) => '$' + (n + 1)).join(',')})`, names.map(name => row[name] !== null && typeof row[name] === 'object' ? JSON.stringify(row[name]) : row[name])); };
/** 이전 기록은 트리거를 끄고 넣는다. 일회용 DB의 소유자만 할 수 있다. */
const seed = async (admin: Pool, rows: [string, Record<string, unknown>][]) => {
  const db = await admin.connect(), tables = [...new Set(rows.map(([table]) => table))];
  try { await db.query('BEGIN'); for (const t of tables) await db.query(`ALTER TABLE anvil.${t} DISABLE TRIGGER USER`); for (const [t, row] of rows) await insertRow(db, t, row); await db.query('SET CONSTRAINTS ALL IMMEDIATE'); for (const t of tables) await db.query(`ALTER TABLE anvil.${t} ENABLE TRIGGER USER`); await db.query('COMMIT'); }
  catch (error) { await db.query('ROLLBACK'); throw error; } finally { db.release(); }
};
/** persistProjectReceipt와 같은 세 행을 앱 역할로 넣고 현재 명령으로 지정한다. */
async function receipt(db: PoolClient, qa: Qa, c: { id: string; commandId: string; operation: string; request: any; policyRef: Ref; target: Ref; data: any; reason: string; approval?: any; consumptionId?: string; payloadRef?: any }) {
  const operationId = randomUUID(), receiptId = randomUUID(), requestHash = hash(c.request), scopeDigest = hash({ projectId: qa.projectId, actorId: qa.user, clientId: qa.own.clientId, controlGeneration: 1, requestHash, policyRef: c.policyRef, targetRef: c.target });
  const result = { operationId, commandId: c.commandId, projectId: qa.projectId, status: 'APPLIED', targetId: c.target.id, version: 1, data: { ref: c.target, ...c.data }, evidenceRefs: [], warnings: [], serverReceivedAt: new Date().toISOString() };
  await insertRow(db, 'commands', { id: c.id, scope_kind: 'PROJECT', scope_id: qa.projectId, project_id: qa.projectId, actor_id: qa.user, client_id: qa.own.clientId, operation: c.operation, command_id: c.commandId, request_hash: requestHash, operation_id: operationId, state: 'APPLIED', authorization_receipt_id: receiptId, approval_consumption_id: c.consumptionId ?? null, expected_version: 0, control_generation: 1, policy_ref: c.policyRef, payload_ref: c.payloadRef ?? null, result_ref: result, completed_at: new Date() });
  await insertRow(db, 'authorization_receipts', { id: receiptId, scope_kind: 'PROJECT', scope_id: qa.projectId, command_id: c.id, subject_ref: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, policy_ref: c.policyRef, scope_digest: scopeDigest, approval_decision_ref: c.approval?.decisionId ?? null });
  const sequence = (await db.query('SELECT COALESCE(max(server_sequence),0)+1 n FROM anvil.audit_events WHERE project_id=$1', [qa.projectId])).rows[0].n;
  await insertRow(db, 'audit_events', { project_id: qa.projectId, server_sequence: sequence, event_id: randomUUID(), actor_ref: { kind: 'HUMAN', userId: qa.user }, client_ref: qa.own.clientId, command_id: c.id, operation_id: operationId, target_ref: c.target, policy_ref: c.policyRef, approval_ref: c.approval ?? null, outcome: 'APPLIED', reason_code: c.reason, scope_digest: scopeDigest, source_kind: 'HUMAN_COMMAND' });
  for (const [name, value] of [['anvil.actor_id', qa.user], ['anvil.client_id', qa.own.clientId], ['anvil.command_id', c.id]]) await db.query(setting, [name, value]);
}
/** 저장 뒤의 지연 검사는 실행 허가·예산 등 나머지 행을 요구하므로 되돌린다. */
const inApp = async <T>(qa: Qa, body: (db: PoolClient) => Promise<T>) => { const db = await qa.pool.connect(); try { await db.query('BEGIN'); return await body(db); } finally { await db.query('ROLLBACK'); db.release(); } };

test('승인받은 실행 시작 재사용의 승인 소비와 대기열 검사가 통과하고 잘못된 승인은 거절된다', async () => {
  // 서버의 재사용 흐름에는 실행 준비 증거 일체가 필요하다. 여기서는 완성된 승인 기록으로 DB 검사 두 곳만 앱 역할로 확인한다.
  const qa = await openDefinitionQa(['applyLimitPolicy']), admin = await openAdmin();
  try {
    const budgetPolicyRef = (await qa.save('applyLimitPolicy', { scope: { kind: 'PROJECT', projectId: qa.projectId }, limits: { maxAttempts: 3, maxElapsedMs: 7200000, maxCalls: 50, maxConcurrentAssignments: 1, maxSpoolBytes: 1024, maxOfflineMs: 0 }, policyBaseVersion: 0, reason: '시험 한도' })).ref as Ref;
    const executionId = randomUUID(), sourceScopes = [{ sourceRootRef: ref(), mappingRef: null, observationRef: ref(), baselineRef: ref(), targets: [{ relativePath: 'src/a.ts', kind: 'FILE', access: 'WRITE', recursive: false }] }], person = { kind: 'HUMAN', userId: qa.user }, expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    const policyRef = (await qa.save('savePermissionPolicy', { rules: [{ ruleId: 'RUN', subjectRef: person, operations: ['authorizeExecution', 'queueExecutionCommand', 'reuseExecutionStartOrigin'], targetScopes: [{ kind: 'EXECUTION', projectId: qa.projectId, executionId, executionGeneration: 1, sourceScopes }], disposition: 'AUTO', limitPolicyRef: budgetPolicyRef, expiresAt }], reason: '실행 범위', reviewRefs: [] }, { targetId: qa.policyRef.id, expectedVersion: 1 })).ref as Ref;
    const sessionId = await session(qa), base = (await qa.pool.query('SELECT id FROM anvil.commands WHERE project_id=$1 LIMIT 1', [qa.projectId])).rows[0].id;
    type Variant = { decision?: string; expired?: boolean; status?: string; session?: string; policy?: Ref; candidate?: boolean; payload?: boolean; scopes?: any; scopeDigest?: string };
    const attempt = async (v: Variant, body: (db: PoolClient, ids: { id: string; decisionId: string; consumptionId: string; consume: () => Promise<unknown>; queue: () => Promise<unknown> }) => Promise<void>) => {
      const originRef = ref(), reservationRef = ref(), preparationRef = ref(), contextBundleRef = ref(), subject = { ...person, clientId: qa.own.clientId }, requestPolicy = v.policy ?? policyRef, commandId = randomUUID();
      const payload = { preparationRef, executionId, executionGeneration: 1, permissionPolicyRef: requestPolicy, budgetPolicyRef, operation: 'START_SESSION', payload: { contextBundleRef, optionsRef: preparationRef }, originReuse: { originRef, reservationRef } }, candidateCommandId = v.candidate ? randomUUID() : commandId;
      const createdAt = new Date(Date.now() - 60_000).toISOString(), until = new Date(Date.now() + (v.expired ? -1000 : 1_800_000)).toISOString(), requestId = randomUUID(), decisionId = randomUUID();
      const actionScope = { operation: 'queueExecutionCommand', targetRef: null, expectedVersion: 0, payloadHash: hash(payload), baselineRefs: [], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: subject, controlGeneration: 1 }, scopeDigest = hash(actionScope);
      const details = { reason: '재사용', risks, rollback: { method: '중지', limitations: '없음', evidenceRefs: [] }, expiresAt: until, actionScope, candidateCommandId };
      const originReuseEvidence = { purpose: 'FN09_ORIGIN_REUSE_SYNTHETIC_START_V1', projectId: qa.projectId, originRef, reservationRef, originCommand: { serverCommandId: base, commandId: randomUUID(), requestHash: 'b'.repeat(64) }, subject: { ...subject, humanSessionId: v.session ?? sessionId, credentialGeneration: 1, controlGeneration: 1 }, execution: { executionId, executionGeneration: 1 }, p1Ref: qa.policyRef, p2Ref: requestPolicy, stageRequestRef: ref(), assignmentRef: ref(), roleBindingRef: ref(), sessionBindingRef: ref(), preparationRef, connectionRef: ref(), environmentRef: ref(), contextBundleRef, optionsRef: preparationRef, sourceScopes, budgetPolicyRef, dependencies: [], candidateCommandId, candidatePayloadHash: hash(payload), candidatePayload: payload };
      const core = { projectId: qa.projectId, details, scopeDigest, requiredDecider: person, policyRef: requestPolicy, requestedBy: subject, controlGeneration: 1, originReuseEvidence }, request = { id: requestId, version: 1, status: 'PENDING', ...core, createdAt }, requestHash = hash(core);
      const decisionCore = { projectId: qa.projectId, requestRef: { id: requestId, version: 1, contentHash: requestHash }, scopeDigest, decision: v.decision ?? 'APPROVE', reason: '이번만 허용', policyRef: requestPolicy, decidedBy: subject, controlGeneration: 1 };
      // 요청과 결정은 저마다 자기 명령을 가리킨다.
      const own = (operation: string) => ({ id: randomUUID(), scope_kind: 'PROJECT', scope_id: qa.projectId, project_id: qa.projectId, actor_id: qa.user, client_id: qa.own.clientId, operation, command_id: randomUUID(), request_hash: 'b'.repeat(64), operation_id: randomUUID(), state: 'APPLIED', expected_version: 0, control_generation: 1, policy_ref: requestPolicy, result_ref: {}, completed_at: createdAt });
      const asked = own('requestApproval'), answered = own('decideApproval');
      await seed(admin, [['commands', asked], ['commands', answered], ['approval_requests', { id: requestId, project_id: qa.projectId, version: v.status === 'PENDING' ? 1 : 2, candidate_command_id: candidateCommandId, action_scope_json: actionScope, scope_digest: scopeDigest, details_json: details, required_decider_ref: person, status: v.status ?? 'APPROVED', expires_at: until, created_by: qa.user, client_id: qa.own.clientId, command_id: asked.id, policy_ref: requestPolicy, content_hash: requestHash, request_json: request, created_at: createdAt }],
        ['approval_decisions', { id: decisionId, project_id: qa.projectId, request_id: requestId, request_version: 1, scope_digest: scopeDigest, decision: v.decision ?? 'APPROVE', reason: '이번만 허용', decided_by: qa.user, client_id: qa.own.clientId, control_generation: 1, command_id: answered.id, content_hash: hash(decisionCore), decision_json: { id: decisionId, ...decisionCore, decidedAt: createdAt } }]]);
      await inApp(qa, async db => {
        const id = randomUUID(), consumptionId = randomUUID(), approval = { requestId, decisionId, scopeDigest }, sent = v.payload ? { ...payload, executionGeneration: 2 } : payload;
        const snapshot = { transport: 'SYNTHETIC_ONLY', executionId, executionGeneration: 1, state: 'SYNTHETIC_QUEUED', grantRef: ref(), reservationRef: ref(), executorRegistrationRef: ref(), operation: 'START_SESSION', payload: payload.payload, humanSessionId: sessionId, sourceScopes: v.scopes ?? sourceScopes, budgetPolicyRef, queuedAt: new Date((await db.query('SELECT clock_timestamp() at')).rows[0].at).toISOString(), executionAuthorized: false, dispatchPerformed: false };
        await receipt(db, qa, { id, commandId, operation: 'queueExecutionCommand', policyRef, approval, consumptionId, reason: 'EXPLICIT_SYNTHETIC_QUEUE_ONLY', target: { id: randomUUID(), version: 1, contentHash: hash(snapshot) }, payloadRef: { kind: 'ONE_TIME_APPROVAL_SCOPE', payloadHash: hash(sent), scopeDigest },
          data: { status: 'SYNTHETIC_QUEUE_STORED', snapshot, executionAuthorized: false, dispatchPerformed: false }, request: { schemaVersion: 1, projectId: qa.projectId, commandId, clientId: qa.own.clientId, controlGeneration: 1, operation: 'queueExecutionCommand', targetId: null, expectedVersion: 0, baselineRefs: [], approvalRef: approval, payload: sent } });
        const consume = async () => { await insertRow(db, 'approval_consumptions', { id: consumptionId, project_id: qa.projectId, decision_id: decisionId, command_id: id, scope_digest: v.scopeDigest ?? scopeDigest, policy_id: policyRef.id, policy_version: policyRef.version }); return (await db.query("UPDATE anvil.approval_requests SET status='CONSUMED',version=3 WHERE id=$1 AND version=2 AND status='APPROVED'", [requestId])).rowCount; };
        await body(db, { id, decisionId, consumptionId, consume, queue: async () => (await db.query('SELECT anvil.execution_queue_authorized($1,$2) ok', [qa.projectId, id])).rows[0].ok });
      });
    };
    let checked = 0;
    await attempt({}, async (db, q) => {
      const allowed = async () => (await db.query('SELECT anvil.one_time_consumption_command_authorized($1,$2,$3) ok', [qa.projectId, q.id, q.decisionId])).rows[0].ok;
      assert.equal(await probe(db, allowed), true); assert.equal(await probe(db, q.queue), false, '소비 전에는 대기열에 넣지 못한다');
      assert.equal(await probe(db, allowed, setting, ['anvil.actor_id', randomUUID()]), false);
      assert.equal(await probe(db, allowed, 'UPDATE anvil.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sessionId]), false);
      assert.equal(await q.consume(), 1); assert.equal(await probe(db, q.queue), true);
      assert.equal(await probe(db, q.queue, setting, ['anvil.command_id', base]), false);
      assert.equal(await probe(db, q.queue, 'UPDATE anvil.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [sessionId]), false);
      assert.equal(await probe(db, q.queue, "UPDATE anvil.auth_sessions SET reauth_until=clock_timestamp()-interval '1 second' WHERE id=$1", [sessionId]), false);
      await assert.rejects(q.consume(), /APPROVAL_CONSUMPTION_EXACT_CURRENT_COMMAND_REQUIRED/); checked++;
    });
    const refusals: [string, Variant][] = [['거절된 결정', { decision: 'REJECT' }], ['아직 승인 전', { status: 'PENDING' }], ['만료', { expired: true }], ['다른 세션', { session: randomUUID() }], ['이전 정책', { policy: qa.policyRef }], ['다른 명령의 승인', { candidate: true }], ['승인과 다른 내용', { payload: true }], ['다른 범위 해시', { scopeDigest: 'c'.repeat(64) }]];
    for (const [name, variant] of refusals) await attempt(variant, async (_db, q) => { await assert.rejects(q.consume(), /APPROVAL_CONSUMPTION_EXACT_CURRENT_COMMAND_REQUIRED/, name); checked++; });
    // 승인은 맞지만 정책이 허용하지 않은 파일이면 대기열 검사에서 거절된다.
    await attempt({ scopes: [{ ...sourceScopes[0], targets: [{ relativePath: 'src/b.ts', kind: 'FILE', access: 'WRITE', recursive: false }] }] }, async (db, q) => { assert.equal(await q.consume(), 1); assert.equal(await probe(db, q.queue), false); checked++; });
    assert.equal(checked, 10);
  } finally { await admin.end(); await qa.close(); }
});

test('도구 경계 준비의 승인 대상은 자기 요청이 가리킨 현재 기록일 때만 맞다', async () => {
  const qa = await openDefinitionQa(['requestApproval']), admin = await openAdmin();
  try {
    const eventId = randomUUID(), head = { id: randomUUID(), version: 1, contentHash: 'd'.repeat(64) }, expires = new Date(Date.now() + 600_000);
    // 쓰기 권한 기록 두 표는 제공자가 연결될 때까지 소유자도 읽지 못하게 제품이 잠가 둔다. 일회용 DB에서만 풀어 통과를 확인한다.
    const lock = async (on: boolean) => { for (const table of ['events', 'heads']) await admin.query(`ALTER TABLE anvil.project_writer_authority_${table} ${on ? 'ENABLE' : 'DISABLE'} ROW LEVEL SECURITY`); };
    await lock(false);
    await seed(admin, [['project_writer_authority_events', { project_id: qa.projectId, id: eventId, version: 1, authority_epoch: 1, sequence: 1, kind: 'BOUNDARY_ESTABLISHED', previous_ref: 'null', content_hash: 'e'.repeat(64), payload_json: {}, at: new Date(), expires_at: expires, subject_json: {}, registration_ref: {}, host_fingerprint: 'f'.repeat(64), source_scopes_json: '[]', scope_hash: 'f'.repeat(64), command_ref: {}, authorization_receipt_ref: {}, audit_ref: {}, request_ref: 'null' }],
      ['project_writer_authority_heads', { project_id: qa.projectId, id: head.id, authority_epoch: 1, head_generation: 1, current_event_ref: { id: eventId, version: 1, contentHash: 'e'.repeat(64) }, phase: 'EMPTY_AT', registration_ref: {}, scope_hash: 'f'.repeat(64), expires_at: expires, content_hash: head.contentHash }]]);
    const scope = (targetRef: Ref) => ({ operation: 'prepareNativeBoundary', targetRef, expectedVersion: targetRef.version, payloadHash: 'a'.repeat(64), baselineRefs: [targetRef], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 });
    const check = (operation: string, own: unknown, asked: unknown, project = qa.projectId) => inApp(qa, async db => {
      const commandId = randomUUID();
      await receipt(db, qa, { id: randomUUID(), commandId, operation, policyRef: qa.policyRef, target: ref(), reason: 'EXPLICIT_ONE_TIME_APPROVAL_REQUEST', data: { status: 'APPROVAL_REQUESTED', request: { details: { actionScope: own } } }, request: { commandId } });
      return (await db.query('SELECT anvil.connection_candidate_approval_target_valid($1,$2) ok', [project, JSON.stringify(asked)])).rows[0].ok;
    });
    await lock(true); assert.equal(await check('requestApproval', scope(head), scope(head)), false, '제품 상태에서는 잠금 때문에 계속 거절된다');
    await lock(false);
    assert.equal(await check('requestApproval', scope(head), scope(head)), true);
    const stale = scope({ ...head, contentHash: 'b'.repeat(64) }); assert.equal(await check('requestApproval', stale, stale), false);
    // 자기 요청에 없는 대상·다른 명령·다른 프로젝트로는 현재 기록을 알아낼 수 없다.
    assert.equal(await check('requestApproval', stale, scope(head)), false); assert.equal(await check('decideApproval', scope(head), scope(head)), false); assert.equal(await check('requestApproval', scope(head), scope(head), randomUUID()), false);
    assert.equal((await qa.pool.query('SELECT anvil.native_preparation_target_current($1,$2) ok', [qa.projectId, JSON.stringify(scope(head))])).rows[0].ok, false);
  } finally { await admin.end(); await qa.close(); }
});

test('도구 경계 준비는 요청·승인·사용이 끝까지 통과하고 기준이 대상 하나와 다르면 거절된다', async () => {
  const qa = await openDefinitionQa(['requestApproval', 'decideApproval'], ['prepareNativeBoundary']), admin = await openAdmin();
  try {
    const eventId = randomUUID(), head = { id: randomUUID(), version: 1, contentHash: 'd'.repeat(64) }, expires = new Date(Date.now() + 3_600_000);
    // 쓰기 권한 기록은 제공자가 연결될 때까지 제품이 잠가 둔다. 일회용 DB에서만 푼다.
    for (const table of ['events', 'heads']) await admin.query(`ALTER TABLE anvil.project_writer_authority_${table} DISABLE ROW LEVEL SECURITY`);
    await seed(admin, [['project_writer_authority_events', { project_id: qa.projectId, id: eventId, version: 1, authority_epoch: 1, sequence: 1, kind: 'BOUNDARY_ESTABLISHED', previous_ref: 'null', content_hash: 'e'.repeat(64), payload_json: {}, at: new Date(), expires_at: expires, subject_json: {}, registration_ref: {}, host_fingerprint: 'f'.repeat(64), source_scopes_json: '[]', scope_hash: 'f'.repeat(64), command_ref: {}, authorization_receipt_ref: {}, audit_ref: {}, request_ref: 'null' }],
      ['project_writer_authority_heads', { project_id: qa.projectId, id: head.id, authority_epoch: 1, head_generation: 1, current_event_ref: { id: eventId, version: 1, contentHash: 'e'.repeat(64) }, phase: 'EMPTY_AT', registration_ref: {}, scope_hash: 'f'.repeat(64), expires_at: expires, content_hash: head.contentHash }]]);
    const native = () => ({ ...qa.command('prepareNativeBoundary', { registrationRef: ref(), nativeFactoryRef: ref(), sourceScopes: [], expectedWriterHeadRef: head, reason: '경계 준비' }, { targetId: head.id, expectedVersion: 1 }), baselineRefs: [head] }) as any;
    const command = native(), approval = await decided(qa, command, head, 'APPROVE', [head]);
    const status = async () => (await qa.pool.query('SELECT status FROM anvil.approval_requests WHERE id=$1', [approval.requestId])).rows[0].status; assert.equal(await status(), 'APPROVED');

    // 서버가 먼저 막는 잘못된 기준을 DB 저장 검사까지 보내, 두 곳이 각각 거절하는지 확인한다.
    const stale = { ...head, contentHash: 'b'.repeat(64) }, other = ref();
    for (const [name, target, refs] of [['0개', head, []], ['2개', head, [head, head]], ['다른 대상', head, [other]], ['예전 기록', stale, [stale]]] as [string, Ref, Ref[]][]) await assert.rejects(decided(qa, native(), target, 'APPROVE', refs), name);
    const row = (await admin.query('SELECT * FROM anvil.approval_requests WHERE id=$1', [approval.requestId])).rows[0], policyRef = row.policy_ref;
    const store = (baselineRefs: Ref[], operation = 'prepareNativeBoundary', target: Ref = head) => inApp(qa, async db => {
      const id = randomUUID(), candidate = randomUUID(), actionScope = { ...row.action_scope_json, operation, targetRef: target, baselineRefs }, scopeDigest = hash(actionScope), expiresAt = new Date(Date.now() + 600_000).toISOString(), createdAt = new Date(Date.now() - 1000).toISOString();
      const details = { ...row.details_json, actionScope, candidateCommandId: candidate, expiresAt }, { id: _i, version: _v, status: _s, createdAt: _c, ...sealed } = row.request_json, core = { ...sealed, details, scopeDigest }, request = { id, version: 1, status: 'PENDING', ...core, createdAt }, command = randomUUID();
      await receipt(db, qa, { id: command, commandId: randomUUID(), operation: 'requestApproval', policyRef, target: { id, version: 1, contentHash: hash(core) }, reason: 'EXPLICIT_ONE_TIME_APPROVAL_REQUEST', data: { status: 'APPROVAL_REQUESTED', request }, request: { id } });
      await insertRow(db, 'approval_requests', { id, project_id: qa.projectId, version: 1, candidate_command_id: candidate, action_scope_json: actionScope, scope_digest: scopeDigest, details_json: details, required_decider_ref: row.required_decider_ref, status: 'PENDING', expires_at: expiresAt, created_by: qa.user, client_id: qa.own.clientId, command_id: command, policy_ref: policyRef, content_hash: hash(core), request_json: request, created_at: createdAt });
      return true;
    });
    assert.equal(await store([head]), true);
    for (const [name, refs, operation, target] of [['0개', []], ['2개', [head, head]], ['다른 대상', [other]], ['예전 기록', [stale], 'prepareNativeBoundary', stale], ['다른 작업', [head], 'uploadArtifact']] as [string, Ref[], string?, Ref?][]) await assert.rejects(store(refs, operation, target), /^error: APPROVAL_REQUEST_EXACT_CURRENT_SCOPE_REQUIRED$/, name);

    // 승인 사용: 저장된 결정으로 같은 명령만 통과한다.
    const use = (change: (sent: any) => void, project = qa.projectId) => inApp(qa, async db => {
      const id = randomUUID(), consumptionId = randomUUID(), sent = structuredClone({ ...command, approvalRef: approval }); change(sent);
      const intent = { purpose: 'NATIVE_BOUNDARY_PREPARATION_INTENT', expectedWriterHeadRef: sent.payload.expectedWriterHeadRef, policyRef, codingAgentExecutionAuthorized: false, agentDispatchPerformed: false };
      await receipt(db, qa, { id, commandId: command.commandId, operation: 'prepareNativeBoundary', policyRef, approval, consumptionId, reason: 'EXPLICIT_NATIVE_BOUNDARY_PREPARATION', target: ref(), payloadRef: { kind: 'ONE_TIME_APPROVAL_SCOPE', payloadHash: hash(sent.payload), scopeDigest: approval.scopeDigest }, data: { status: 'NATIVE_BOUNDARY_PREPARATION_RECORDED', preparationIntent: intent, commandSnapshot: sent }, request: sent });
      const allowed = (await db.query('SELECT anvil.one_time_consumption_command_authorized($1,$2,$3) ok', [project, id, approval.decisionId])).rows[0].ok;
      if (allowed) { await insertRow(db, 'approval_consumptions', { id: consumptionId, project_id: qa.projectId, decision_id: approval.decisionId, command_id: id, scope_digest: approval.scopeDigest, policy_id: policyRef.id, policy_version: policyRef.version }); assert.equal((await db.query("UPDATE anvil.approval_requests SET status='CONSUMED',version=3 WHERE id=$1 AND version=2 AND status='APPROVED'", [approval.requestId])).rowCount, 1); }
      return allowed;
    });
    assert.equal(await use(() => {}), true);
    assert.equal(await use(() => {}, randomUUID()), false);
    for (const change of [(c: any) => { c.baselineRefs = []; }, (c: any) => { c.baselineRefs = [head, head]; }, (c: any) => { c.baselineRefs = [other]; }, (c: any) => { c.payload.expectedWriterHeadRef = stale; c.baselineRefs = [stale]; }, (c: any) => { c.payload.reason = '바꾼 내용'; }]) assert.equal(await use(change), false);
    assert.equal(await status(), 'APPROVED');
  } finally { await admin.end(); await qa.close(); }
});

test('앱 권한은 확인 함수 두 개만 늘고 보호 함수의 실행 주체는 그대로다', async () => {
  const qa = await openDefinitionQa(['requestApproval']), admin = await openAdmin();
  try {
    for (const signature of ['anvil.fn01_hash(jsonb)', 'anvil.quota_current(uuid,uuid,uuid,uuid,jsonb)', 'anvil.native_preparation_approval_scope(uuid,jsonb)', 'anvil.writer_authority_ref(jsonb)']) assert.equal((await qa.pool.query("SELECT has_function_privilege(current_user,$1,'EXECUTE') ok", [signature])).rows[0].ok, false, signature);
    await assert.rejects(qa.pool.query('SELECT 1 FROM anvil.project_writer_authority_heads'), { code: '42501' });
    const rows = (await admin.query("SELECT proname,prosecdef,has_function_privilege('anvil_v3_app',oid,'EXECUTE') app,EXISTS(SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0) everyone FROM pg_proc WHERE pronamespace='anvil'::regnamespace AND proname=ANY($1) ORDER BY 1", [['connection_candidate_approval_target_before_membership', 'connection_candidate_approval_target_before_source', 'document_source_approval_current', 'execution_queue_authorized_pre0083', 'guard_one_time_approval_consumption', 'guard_one_time_approval_request', 'native_preparation_target_current', 'one_time_consumption_command_authorized', 'one_time_consumption_command_before_membership']])).rows;
    assert.equal(rows.length, 9); assert.deepEqual(rows.filter(row => row.prosecdef).map(row => [row.proname, row.app, row.everyone]), [['document_source_approval_current', true, false], ['native_preparation_target_current', true, false]]);
  } finally { await admin.end(); await qa.close(); }
});
