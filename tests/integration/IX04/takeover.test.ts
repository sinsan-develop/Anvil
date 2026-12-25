import assert from 'node:assert/strict';
import { test } from 'node:test';
import { understandingItems } from '../../../contracts/runtime/agent-mission-v1.ts';
import { openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

const checks = (change: Record<string, string> = {}) => understandingItems.map(([code]) => ({ code, judgement: change[code] ? 'MISMATCH' : 'MATCH', reason: change[code] ?? '' }));
test('답을 못 받은 임무를 기록만으로 새 세션이 이어받고, 여섯 항목이 모두 맞아야 작업을 시작한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), code = async (r: any) => { const v = await r; return v.json().code; };
  try {
    const { assignment } = await confirmedAssignment(qa), a = assignment.ref, takeover = () => m.human('requestAgentMission', { assignmentRef: a, contextBundleRef: null, takeover: true }), judge = (ref: any, decision: string, items: unknown, reason = '') => m.human('reviewAgentMission', { missionRef: ref, decision, reason, checks: items });
    let head = await m.active(['src/a.ts']); assert.equal(await code(takeover()), 'MISSION_TAKEOVER_EMPTY');
    const u = await m.understood(a); await w.ok(m.work(a, u)); const lost = (await m.exchange()).mission!;
    await m.exchange({ missionRef: lost.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'BASELINE', { files: [{ path: 'src/a.ts', hash: null }] }), m.event(4, 'FAILED', { code: 'RESULT_UNKNOWN' })] });
    // 결과를 모르는 채로는 같은 쓰기 권한으로 다시 시작하지 못한다.
    assert.equal(await code(m.work(a, u)), 'MISSION_WRITER_UNSAFE'); assert.equal(await code(m.run([{ assignmentRef: a, understandingRef: u }])), 'MISSION_WRITER_UNSAFE');
    const asked = (await w.ok(takeover())).data.ref, mission = (await m.exchange()).mission!; assert.equal(mission.snapshot.mode, 'READ'); assert.deepEqual((mission.snapshot as any).takeover.targets, ['src/a.ts']); assert.match(mission.snapshot.prompt, /RESULT_UNKNOWN/); assert.deepEqual(mission.snapshot.previousRef, lost.ref);
    await m.exchange({ missionRef: asked, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'BASELINE', { files: [{ path: 'src/a.ts', hash: 'b'.repeat(64) }] }), m.answered(4)] });
    assert.deepEqual((await m.list(a.id)).items[0].changed, { since: 'STARTED', paths: ['src/a.ts'] });
    // 항목 판정 없이, 또는 하나라도 다르면 통과할 수 없다.
    assert.equal(await code(m.review(asked, 'ACCEPTED')), 'MISSION_CHECKS_REQUIRED'); assert.equal(await code(judge(asked, 'ACCEPTED', checks({ decisions: '결정을 뒤집었다' }))), 'MISSION_CHECKS_REQUIRED');
    await w.ok(judge(asked, 'REVISE', checks({ decisions: '결정을 뒤집었다' }), '확정한 결정을 지킨다'));
    // 고친 답도 이어받기로 다시 받는다.
    const again = (await w.ok(m.request(a))).data.ref, second = (await m.exchange()).mission!; assert.ok((second.snapshot as any).takeover); assert.match(second.snapshot.prompt, /결정을 뒤집었다/);
    await m.exchange({ missionRef: again, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.answered(3)] }); await w.ok(judge(again, 'ACCEPTED', checks()));
    const seen = (await m.list(a.id)).items; assert.equal(seen[0].review.checks.length, 6); assert.equal(seen[1].review.checks.find((c: any) => c.code === 'decisions').judgement, 'MISMATCH');
    // 이해를 확인해도 옛 권한은 그대로 막히고, 회수하고 새로 받으면 시작한다.
    assert.equal(await code(m.work(a, again)), 'MISSION_WRITER_UNSAFE'); await m.revoke(); head = await m.again(['src/a.ts']); assert.ok(head.snapshot.leaseId);
    await w.ok(m.work(a, again)); assert.match((await m.exchange()).mission!.snapshot.prompt, /# 이전 세션의 기록/);
  } finally { await qa.close(); }
});
test('앱 역할은 항목 판정을 건너뛰고 이어받기를 통과시키지 못하고, 다른 사람 임무에는 항목 판정을 붙이지 못한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w);
  try {
    const { assignment } = await confirmedAssignment(qa), a = assignment.ref; await m.active(['src/a.ts']); await m.understood(a);
    await assert.rejects(qa.pool.query('UPDATE anvil.agent_mission_reviews SET checks_json=NULL')); await assert.rejects(qa.pool.query('SELECT checks_json FROM anvil.agent_mission_reviews'));
    const plain = (await w.ok(m.request(a))).data.ref; await m.exchange({ missionRef: plain, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.answered(3)] });
    const r = await m.human('reviewAgentMission', { missionRef: plain, decision: 'ACCEPTED', reason: '', checks: checks() }); assert.equal(r.json().code, 'MISSION_INPUT_INVALID');
  } finally { await qa.close(); }
});
