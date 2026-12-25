import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { canonicalJson, contentHash } from '../../../contracts/canonical.ts';
import { openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

type Qa = Awaited<ReturnType<typeof openWriterQa>>['qa'];
/** 같은 사용자의 휴대폰. PC 브라우저와 다른 기기로 로그인한다. */
async function phone(qa: Qa) {
  const own = await qa.access.login(qa.loginName, qa.password, '휴대폰', 'phone-' + randomUUID()), next = await qa.access.reauthenticate(own.token, own.csrfToken, qa.password, 'phone-' + own.clientId);
  return { clientId: next.clientId, headers: { ...qa.headers, cookie: '__Host-anvil.sid=' + next.token, 'x-anvil-csrf': next.csrfToken } };
}
const post = (qa: Qa, path: string, headers: any, body: any) => qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/${path}`, headers: { ...headers, 'idempotency-key': body.commandId }, payload: body });
const count = async (qa: Qa, table: string) => (await qa.pool.query(`SELECT count(*)::int n FROM anvil.${table} WHERE project_id=$1`, [qa.projectId])).rows[0].n as number;

test('같은 승인 요청을 PC와 휴대폰에서 동시에 눌러도 결정은 한 번이고, 권한이 없는 기기는 결정하지 못한다', { timeout: 120_000 }, async () => {
  const w = await openWriterQa(600_000, ['requestApproval', 'decideApproval'], ['revokeConnector']), { qa } = w;
  try {
    const mobile = await phone(qa), payload = { connectorRef: w.connectorRef, reason: '신뢰 해제' }, command = qa.command('revokeConnector', payload, { targetId: w.connectorRef.id, expectedVersion: w.connectorRef.version });
    const details = { reason: '연결 해제', risks: { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '없음' }, rollback: { method: '다시 연결', limitations: '없음', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), candidateCommandId: command.commandId,
      actionScope: { operation: 'revokeConnector', targetRef: w.connectorRef, expectedVersion: w.connectorRef.version, payloadHash: contentHash(canonicalJson(payload)), baselineRefs: [], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 } };
    const { request } = await qa.save('requestApproval', { details });
    // 휴대폰에서도 같은 요청의 전체 범위와 위험을 본다.
    const seen = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/approvals/${request.id}`, headers: mobile.headers }); assert.equal(seen.statusCode, 200, seen.body); assert.match(seen.body, new RegExp(request.scopeDigest));
    const decide = (clientId: string, decision: string) => qa.command('decideApproval', { requestId: request.id, expectedVersion: 1, scopeDigest: request.scopeDigest, decision, reason: '확인' }, { clientId, targetId: request.id, expectedVersion: 1 });
    const results = await Promise.all([post(qa, 'commands', qa.headers, decide(qa.own.clientId, 'APPROVE')), post(qa, 'commands', qa.headers, decide(qa.own.clientId, 'REJECT')), post(qa, 'commands', mobile.headers, decide(mobile.clientId, 'APPROVE'))]);
    assert.equal(results.filter(r => r.statusCode === 200).length, 1, results.map(r => r.statusCode + r.body).join('\n')); assert.deepEqual([results[2]!.statusCode, results[2]!.json().code], [403, 'PROJECT_CONTROL_REQUIRED']);
    assert.equal(await count(qa, 'approval_decisions'), 1);
  } finally { await qa.close(); }
});

test('Agent의 도구 승인과 중지도 한 번만 저장되고, 휴대폰은 진행을 보지만 권한 없이 바꾸지 못한다', { timeout: 120_000 }, async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), codes = (all: any[]) => all.map(r => r.statusCode === 200 ? 'OK' : r.json().code).sort();
  try {
    const { assignment } = await confirmedAssignment(qa), a = assignment.ref; await m.active(['src/a.ts']); const u = await m.understood(a);
    await w.ok(m.work(a, u)); const { ref } = (await m.exchange()).mission!, approvalId = randomUUID();
    await m.exchange({ missionRef: ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'APPROVAL_REQUESTED', { approvalId, type: 'COMMAND', command: 'npm test', files: [] })] });
    const mobile = await phone(qa), list = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions?assignmentId=${a.id}`, headers: mobile.headers }); assert.equal(list.statusCode, 200, list.body); assert.equal(list.json().items[0].events.at(-1).kind, 'APPROVAL_REQUESTED');
    // 휴대폰은 승인을 기다리는 임무를 찾아 정확한 작업 화면으로 간다. 요청문과 명령 원문은 목록에 없다.
    const recent = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions/recent`, headers: mobile.headers }); assert.equal(recent.statusCode, 200, recent.body);
    assert.deepEqual(recent.json().items.map((i: any) => [i.mode, i.progress, i.draftRef]), [['WORK', '승인 기다리는 중', assignment.snapshot.draftRef]]); assert.doesNotMatch(recent.body, /npm test|prompt/);
    for (const [operation, payload] of [['decideAgentMissionApproval', { missionRef: ref, approvalId, decision: 'ACCEPT' }], ['stopAgentMission', { missionRef: ref }]] as const) {
      const r = await post(qa, 'agent-missions', mobile.headers, qa.command(operation, payload, { clientId: mobile.clientId })); assert.deepEqual([r.statusCode, r.json().code], [403, 'PROJECT_CONTROL_REQUIRED'], operation);
    }
    assert.deepEqual(codes(await Promise.all([m.decide(ref, approvalId, 'ACCEPT'), m.decide(ref, approvalId, 'DECLINE')])), ['MISSION_APPROVAL_DECIDED', 'OK']);
    assert.deepEqual(codes(await Promise.all([m.stop(ref), m.stop(ref)])), ['MISSION_ALREADY_STOPPING', 'OK']);
    // 로그아웃한 화면은 읽지도 못한다.
    await qa.access.logout(qa.own.token, qa.own.csrfToken); assert.equal((await m.stop(ref)).statusCode, 401);
    assert.equal((await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-runs`, headers: qa.headers })).statusCode, 401);
  } finally { await qa.close(); }
});
