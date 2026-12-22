import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { canonicalJson, contentHash } from '../../../contracts/canonical.ts';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

type Qa = Awaited<ReturnType<typeof openDefinitionQa>>;
const openAdmin = async () => { const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 }); await requireDisposableDb(admin); return admin; };
const addUser = async (qa: Qa) => { const id = randomUUID(); await qa.pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'참여자','ACTIVE')", [id, 'qa-' + id]); return id; };
const member = (userId: string, participation: string) => ({ targetUserRef: { kind: 'HUMAN', userId }, participation, reason: '참여 확인' });
const session = async (qa: Qa) => (await qa.pool.query('SELECT id FROM anvil.auth_sessions WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL', [qa.user, qa.own.clientId])).rows[0].id as string;
const members = async (qa: Qa, userId: string) => (await qa.pool.query('SELECT participation,version::int FROM anvil.project_members WHERE project_id=$1 AND user_id=$2', [qa.projectId, userId])).rows;
// 앱 역할로 표에 직접 쓴다. 명령 없이 쓰는 우회가 막히는지 확인한다.
const direct = async (qa: Qa, sql: string, args: unknown[], settings: Record<string, string> = {}) => {
  const db = await qa.pool.connect();
  try { await db.query('BEGIN'); for (const [name, value] of Object.entries(settings)) await db.query('SELECT set_config($1,$2,true)', [name, value]); const { rowCount } = await db.query(sql, args); assert.equal(rowCount, 1, '넣을 행을 만들지 못함'); await db.query('SET CONSTRAINTS ALL IMMEDIATE'); } finally { await db.query('ROLLBACK'); db.release(); }
};

test('참여자를 추가하고 역할을 바꾸며 명령 없는 직접 쓰기는 거절한다', async () => {
  const qa = await openDefinitionQa(['saveProjectMembership']), admin = await openAdmin();
  try {
    const other = await addUser(qa);
    const added = await qa.save('saveProjectMembership', member(other, 'VIEWER')); assert.equal(added.status, 'PROJECT_MEMBERSHIP_SAVED');
    assert.deepEqual(await members(qa, other), [{ participation: 'VIEWER', version: 1 }]);
    await qa.save('saveProjectMembership', member(other, 'HANDOFF_ELIGIBLE'), { targetId: other, expectedVersion: 1 });
    assert.deepEqual(await members(qa, other), [{ participation: 'HANDOFF_ELIGIBLE', version: 2 }]);
    // 판이 다른 변경과 마지막 소유자 강등은 저장되지 않는다.
    assert.notEqual((await qa.send(qa.command('saveProjectMembership', member(other, 'VIEWER'), { targetId: other, expectedVersion: 1 }))).statusCode, 200);
    assert.notEqual((await qa.send(qa.command('saveProjectMembership', member(qa.user, 'VIEWER'), { targetId: qa.user, expectedVersion: 1 }))).statusCode, 200);
    const third = await addUser(qa);
    await assert.rejects(direct(qa, "INSERT INTO anvil.project_members(project_id,user_id,participation,version) VALUES($1,$2,'OWNER',1)", [qa.projectId, third]), /MEMBERSHIP_CURRENT_COMMAND_REQUIRED/);
    // 소유자가 정상 관리 화면에 들어온 상태를 만들어 행이 보이게 한 뒤, 명령 없는 쓰기만 막히는지 본다.
    const sessionId = await session(qa), actor = { 'anvil.actor_id': qa.user, 'anvil.client_id': qa.own.clientId, 'anvil.membership_context': JSON.stringify({ schemaVersion: 1, purpose: 'PROJECT_MEMBERSHIP_MANAGEMENT', sessionId, actorId: qa.user, clientId: qa.own.clientId, projectId: qa.projectId }) };
    const copy = `INSERT INTO anvil.project_membership_versions SELECT (jsonb_populate_record(v,jsonb_build_object('version',3,'content_hash',$3::text,'snapshot_json',v.snapshot_json||'{"version":3}'))).* FROM anvil.project_membership_versions v WHERE project_id=$1 AND user_id=$2 AND version=2`;
    await assert.rejects(direct(qa, copy, [qa.projectId, other, 'a'.repeat(64)], actor), /MEMBERSHIP_VERSION_INVALID/);
    const snapshot = (await admin.query('SELECT snapshot_json FROM anvil.project_membership_versions WHERE project_id=$1 AND user_id=$2 AND version=2', [qa.projectId, other])).rows[0].snapshot_json;
    await assert.rejects(direct(qa, copy, [qa.projectId, other, contentHash(canonicalJson({ ...snapshot, version: 3 }))], actor), /MEMBERSHIP_COMMAND_REQUIRED/);
    assert.deepEqual(await members(qa, other), [{ participation: 'HANDOFF_ELIGIBLE', version: 2 }]); assert.deepEqual(await members(qa, third), []);
  } finally { await admin.end(); await qa.close(); }
});

test('승인이 필요한 참여자 추가는 요청·결정을 거쳐 한 번만 저장된다', async () => {
  const qa = await openDefinitionQa(['requestApproval', 'decideApproval'], ['saveProjectMembership']);
  try {
    const other = await addUser(qa), payload = member(other, 'VIEWER'), candidate = qa.command('saveProjectMembership', payload);
    assert.notEqual((await qa.send(candidate)).statusCode, 200); assert.deepEqual(await members(qa, other), []);
    const details = { reason: '참여 확인', risks: { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '없음' }, rollback: { method: '새 판 저장', limitations: '이력은 남는다', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), actionScope: { operation: 'saveProjectMembership', targetRef: null, expectedVersion: 0, payloadHash: contentHash(canonicalJson(payload)), baselineRefs: [], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 }, candidateCommandId: candidate.commandId };
    const { request } = await qa.save('requestApproval', { details, candidatePayload: payload });
    const decision = await qa.save('decideApproval', { requestId: request.id, expectedVersion: 1, scopeDigest: request.scopeDigest, decision: 'APPROVE', reason: '이번만 허용' }, { targetId: request.id, expectedVersion: 1 });
    const approvalRef = { requestId: request.id, decisionId: decision.decision?.id ?? decision.ref.id, scopeDigest: request.scopeDigest } as any;
    // 승인한 내용과 다른 역할로는 쓸 수 없다.
    assert.notEqual((await qa.send({ ...candidate, payload: member(other, 'OWNER'), approvalRef })).statusCode, 200); assert.deepEqual(await members(qa, other), []);
    const saved = await qa.send({ ...candidate, approvalRef }); assert.equal(saved.statusCode, 200, saved.body);
    assert.deepEqual(await members(qa, other), [{ participation: 'VIEWER', version: 1 }]);
    assert.equal((await qa.pool.query('SELECT status FROM anvil.approval_requests WHERE id=$1', [request.id])).rows[0].status, 'CONSUMED');
    assert.notEqual((await qa.send({ ...candidate, commandId: randomUUID(), approvalRef })).statusCode, 200);
  } finally { await qa.close(); }
});

test('체크포인트를 이어서 저장하고 저장량 예약이 묶이지 않으며 예약 없는 직접 쓰기는 거절한다', async () => {
  const qa = await openDefinitionQa([...assignmentOperations, 'saveCheckpoint']), admin = await openAdmin();
  try {
    const { assignment, definition } = await confirmedAssignment(qa);
    const state = { assignmentRef: assignment.ref, executionRefs: [], baselineRefs: definition.baselineRefs, currentPosition: { taskRef: definition.taskRef, description: '진행' }, completedItems: [{ itemId: 'a', description: '확인', evidenceRefs: [] }], inProgress: [], remaining: [], sourceSnapshotRefs: [], changedFiles: [], verificationRefs: [], errorFingerprints: [], attemptCounts: [], lastLocalSequence: null, lastServerAck: null, untransmittedRefs: [], pendingDecisions: [], nextAction: '다음', forbiddenActions: ['배포'], recordFileRef: null };
    const save = (baseRef: unknown) => qa.save('saveCheckpoint', { baseRef, state, reason: '확인' }, { targetId: assignment.ref.id, expectedVersion: assignment.ref.version });
    const first = await save(null), second = await save(first.ref); assert.notDeepEqual(second.ref, first.ref);
    const count = async () => (await qa.pool.query('SELECT count(*)::int n FROM anvil.checkpoint_records WHERE project_id=$1', [qa.projectId])).rows[0].n;
    assert.equal(await count(), 2);
    const held = await admin.query("SELECT phase,count(*)::int n FROM anvil.project_storage_reservations WHERE project_id=$1 AND operation='saveCheckpoint' GROUP BY 1", [qa.projectId]);
    assert.deepEqual(held.rows, [{ phase: 'SETTLED', n: 2 }]);
    assert.equal((await admin.query('SELECT held_bytes::int n FROM anvil.project_storage_accounts WHERE project_id=$1', [qa.projectId])).rows[0].n, 0);
    // 앱 역할은 저장량 표를 직접 읽지 못하고, 이미 쓴 명령으로 기록을 더 넣지 못한다.
    await assert.rejects(qa.pool.query('SELECT 1 FROM anvil.project_storage_accounts'), { code: '42501' });
    const row = (await qa.pool.query('SELECT command_id,created_by,client_id FROM anvil.checkpoint_records WHERE project_id=$1 LIMIT 1', [qa.projectId])).rows[0];
    const copy = "INSERT INTO anvil.checkpoint_records SELECT (jsonb_populate_record(r,jsonb_build_object('id',gen_random_uuid()))).* FROM anvil.checkpoint_records r WHERE project_id=$1 AND command_id=$2";
    await assert.rejects(direct(qa, copy, [qa.projectId, row.command_id]), /CHECKPOINT_CURRENT_REQUIRED/);
    const sid = await session(qa);
    await assert.rejects(direct(qa, copy, [qa.projectId, row.command_id], { 'anvil.command_id': row.command_id, 'anvil.actor_id': row.created_by, 'anvil.client_id': row.client_id, 'anvil.checkpoint_session_id': sid }), /PROJECT_STORAGE_QUOTA_UNVERIFIED/);
    assert.equal(await count(), 2);
  } finally { await admin.end(); await qa.close(); }
});

test('소스 변경 제안의 저장 보호가 정확한 기록만 통과시킨다', async () => {
  const qa = await openDefinitionQa(assignmentOperations), admin = await openAdmin();
  const signature = 'anvil.document_source_current(uuid)', original = (await admin.query('SELECT pg_get_functiondef($1::regprocedure) d', [signature])).rows[0].d as string;
  try {
    await confirmedAssignment(qa);
    // 파일을 읽는 연결기가 없으므로 앞 단계 검사만 비우고 완료된 명령의 결과를 만들어 저장 보호만 확인한다. 일회용 DB에서만 가능하다.
    await admin.query('CREATE OR REPLACE FUNCTION anvil.document_source_current(cid uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN END;$$');
    const art = (alias: string) => `jsonb_build_object('artifactId',${alias}.id,'bytes',${alias}.bytes,'contentHash',${alias}.content_hash,'mediaType',${alias}.media_type)`;
    const base = (await qa.pool.query(`SELECT d.document_id,d.version::int,d.content_hash,d.content_json,a.id artifact,${art('a')} ref,c.id command,c.actor_id,c.client_id,(SELECT content_hash FROM anvil.form_versions WHERE definition_id='a6f30000-0000-4000-8000-000000000002' AND version=1) form_hash FROM anvil.document_versions d JOIN anvil.artifacts a ON a.project_id=d.project_id AND a.state='READY' JOIN anvil.commands c ON c.id=a.command_id JOIN anvil.documents h ON h.id=d.document_id AND h.head_version=d.version WHERE d.project_id=$1 LIMIT 1`, [qa.projectId])).rows[0];
    const id = randomUUID(), reason = '소스 변경', proposal = { id, status: 'PENDING', baseRef: { id: base.document_id, version: base.version, contentHash: base.content_hash }, diffRef: base.ref }, content = { ...base.content_json, sections: [], sourceRefs: [], body: base.ref };
    const candidate = { id, status: 'READY', originalRef: base.ref, extractedContentRef: base.ref, intendedFormRef: { id: 'a6f30000-0000-4000-8000-000000000002', version: 1, contentHash: base.form_hash } };
    const asCommand = async (data: unknown) => { await admin.query('ALTER TABLE anvil.commands DISABLE TRIGGER USER'); await admin.query("UPDATE anvil.commands SET operation='proposeDocumentSourceChange',result_ref=jsonb_build_object('data',$2::jsonb) WHERE id=$1", [base.command, JSON.stringify(data)]); await admin.query('ALTER TABLE anvil.commands ENABLE TRIGGER USER'); };
    const settings = { 'anvil.command_id': base.command, 'anvil.actor_id': base.actor_id, 'anvil.client_id': base.client_id };
    // 지연 검사는 원본 명령을 요구하므로 실행하지 않고 되돌린다.
    const insert = async (sql: string, args: unknown[]) => { const db = await qa.pool.connect(); try { await db.query('BEGIN'); for (const [name, value] of Object.entries(settings)) await db.query('SELECT set_config($1,$2,true)', [name, value]); return (await db.query(sql, args)).rowCount; } finally { await db.query('ROLLBACK'); db.release(); } };
    const propose = (hash: string, body: unknown = proposal) => insert('INSERT INTO anvil.document_proposals(project_id,id,document_id,base_version,base_hash,diff_artifact_id,body_artifact_id,proposal_json,content_json,content_hash,reason,command_id,created_by,client_id) VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,$12,$13)', [qa.projectId, id, base.document_id, base.version, base.content_hash, base.artifact, body, content, hash, reason, base.command, base.actor_id, base.client_id]);
    const hash = contentHash(canonicalJson({ proposal, content, reason } as any));
    await asCommand({ proposal, importCandidate: candidate, sourceEvent: { snapshot: { choice: 'COLLECT_PROPOSAL', proposalId: id, importId: id, reason, observation: { snapshot: { artifactRef: base.ref } } } } });
    assert.equal(await propose(hash), 1);
    await assert.rejects(propose('a'.repeat(64)), /DOCUMENT_SOURCE_EXACT_PROPOSAL_REQUIRED/);
    const altered = { ...proposal, diffRef: { ...base.ref, bytes: base.ref.bytes + 1 } };
    await assert.rejects(propose(contentHash(canonicalJson({ proposal: altered, content, reason } as any)), altered), /DOCUMENT_SOURCE_EXACT_PROPOSAL_REQUIRED/);
    const bring = (value: unknown, valueHash: string) => insert('INSERT INTO anvil.document_imports(project_id,id,original_artifact_id,candidate_json,content_hash,command_id,created_by,client_id,form_definition_id,form_version,form_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [qa.projectId, id, base.artifact, value, valueHash, base.command, base.actor_id, base.client_id, candidate.intendedFormRef.id, 1, base.form_hash]);
    assert.equal(await bring(candidate, contentHash(canonicalJson(candidate as any))), 1);
    await assert.rejects(bring(candidate, 'a'.repeat(64)), /DOCUMENT_SOURCE_EXACT_IMPORT_REQUIRED/);
  } finally { await admin.query(original); await admin.end(); await qa.close(); }
});

test('권한을 넓히지 않고 두 해시 계산이 같다', async () => {
  const qa = await openDefinitionQa(['saveProjectMembership']), admin = await openAdmin();
  try {
    for (const signature of ['anvil.fn01_hash(jsonb)', 'anvil.fn01_json(jsonb)', 'anvil.fn01_ref(anvil.artifacts)', 'anvil.quota_decimal(jsonb)', 'anvil.checkpoint_insert_guard()']) assert.equal((await qa.pool.query("SELECT has_function_privilege(current_user,$1,'EXECUTE') ok", [signature])).rows[0].ok, false, signature);
    // current_user로 앱을 구분하는 보호 함수는 호출한 역할로 계속 실행된다.
    assert.deepEqual((await admin.query("SELECT proname,prosecdef FROM pg_proc WHERE pronamespace='anvil'::regnamespace AND proname=ANY($1) ORDER BY 1", [['fn74_version_guard', 'fn74_member_guard', 'guard_document_import_write', 'guard_document_proposal_write', 'checkpoint_insert_guard']])).rows, [{ proname: 'checkpoint_insert_guard', prosecdef: true }, { proname: 'fn74_member_guard', prosecdef: false }, { proname: 'fn74_version_guard', prosecdef: false }, { proname: 'guard_document_import_write', prosecdef: false }, { proname: 'guard_document_proposal_write', prosecdef: false }]);
    for (const value of [null, true, 0, -1.5, 1e21, '', '한글"\\\n😀', [], {}, [[1, [2]], { b: 1, a: { ' ': null, 'Z': [true], '가': 'x', 'é': 2, '😀': 3 } }]]) assert.equal((await admin.query('SELECT anvil.fn01_hash($1::jsonb)=anvil.checkpoint_hash($1::jsonb) AND anvil.fn01_json($1::jsonb)=anvil.checkpoint_canonical($1::jsonb) ok', [JSON.stringify(value)])).rows[0].ok, true);
  } finally { await admin.end(); await qa.close(); }
});
