import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJson, contentHash } from '../../../contracts/canonical.ts';
import { openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

const changeOperations = ['proposeDocumentChange', 'proposeDesignChange', 'reviewChangeImpact', 'requestApproval', 'decideApproval'];
test('설계 변경은 사람이 영향을 정한 뒤에만 적용되고, 영향 없는 임무는 이어 가고 영향받는 임무는 새로 확정해야 한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations, ...changeOperations], ['activateDesignChange']), { qa } = w, m = missionQa(w), code = async (r: any) => { const v = await r; return v.json().code; };
  const baselines: any[] = [];
  /** 사람이 업무의 영향을 정한다. */
  const review = async (c: any, state: string) => { const { impact } = c, saved = await qa.save('reviewChangeImpact', { changeRef: c.change.ref, baseImpactRef: impact.ref, items: impact.items.map((i: any) => ({ targetRef: i.targetRef, state: i.targetRef.kind === 'PLAN_TASK' ? state : 'AFFECTED', reason: '사람이 확인', evidenceRefs: state === 'UNAFFECTED' && i.targetRef.kind === 'PLAN_TASK' ? [{ kind: 'DOCUMENT_VERSION', id: c.designRef.id, versionRef: c.designRef }] : [] })), coverageGaps: impact.coverageGaps, reason: '영향 검토' }, { targetId: impact.ref.id, expectedVersion: impact.ref.version }); c.impact = saved.impact; };
  /** 한 번만 쓰는 승인을 받아 적용 명령을 만든다. */
  const approved = async (c: any) => {
    const payload = { changeRef: c.change.ref, impactRef: c.impact.ref, approvedDesignRef: c.designRef, confirmedPlanRef: c.planRef, reason: '새 설계 적용' }, command = qa.command('activateDesignChange', payload, { targetId: c.change.ref.id, expectedVersion: c.change.ref.version, baselineRefs: [...baselines] });
    const details = { reason: '설계 적용', risks: { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '없음' }, rollback: { method: '새 변경', limitations: '이력은 남는다', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), actionScope: { operation: 'activateDesignChange', targetRef: c.change.ref, expectedVersion: c.change.ref.version, payloadHash: contentHash(canonicalJson(payload)), baselineRefs: command.baselineRefs, environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 }, candidateCommandId: command.commandId };
    const { request } = await qa.save('requestApproval', { details, candidatePayload: payload }), decision = await qa.save('decideApproval', { requestId: request.id, expectedVersion: 1, scopeDigest: request.scopeDigest, decision: 'APPROVE', reason: '이번만 허용' }, { targetId: request.id, expectedVersion: 1 });
    return { ...command, approvalRef: { requestId: request.id, decisionId: decision.ref.id, scopeDigest: request.scopeDigest } } as any;
  };
  try {
    const { assignment, changeDesign } = await confirmedAssignment(qa), a = assignment.ref; await m.active(['src/a.ts']); const u = await m.understood(a);
    const first: any = await changeDesign();
    // 새 계획이 확정됐지만 변경을 적용하기 전에는 옛 계획의 임무를 시작할 수 없다.
    assert.equal(await code(m.work(a, u)), 'ASSIGNMENT_PLAN_NOT_CURRENT');
    assert.equal(await code(qa.send(await approved(first))), 'DESIGN_ACTIVATION_REVIEW_REQUIRED'); await review(first, 'UNKNOWN'); assert.equal(await code(qa.send(await approved(first))), 'DESIGN_ACTIVATION_IMPACT_UNKNOWN');
    await review(first, 'UNAFFECTED'); const applied = await qa.send(await approved(first)); assert.equal(applied.statusCode, 200, applied.body); baselines.push(applied.json().data.ref);
    // 영향 없음으로 정한 임무는 초안을 새로 만들지 않고 그대로 이어 간다.
    const work = (await w.ok(m.work(a, u))).data.ref;
    // 두 번째 변경은 이 업무에 영향을 준다. 실행 중이면 적용하지 않는다.
    const second: any = await changeDesign(); await review(second, 'AFFECTED'); const command = await approved(second);
    assert.equal(await code(qa.send(command)), 'DESIGN_ACTIVATION_MISSION_OPEN');
    const mission = (await m.exchange()).mission!; assert.deepEqual(mission.ref, work); await m.finish(mission);
    baselines.splice(0); const again = await qa.send(command); assert.equal(again.statusCode, 200, again.body);
    assert.equal(await code(m.work(a, u)), 'ASSIGNMENT_PLAN_NOT_CURRENT');
    const current = await qa.read('baseline-activations/current'); assert.equal(current.current.activationRef.version, 2); assert.deepEqual(current.current.planRef, second.planRef);
    // 앱 역할이 확인 없이 적용 기록을 직접 넣을 수 없다.
    await assert.rejects(qa.pool.query('UPDATE anvil.baseline_activation_current SET activation_ref=activation_ref WHERE project_id=$1', [qa.projectId]));
  } finally { await qa.close(); }
});
