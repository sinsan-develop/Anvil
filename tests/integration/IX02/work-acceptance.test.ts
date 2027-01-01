import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

const code = async (r: Promise<any>, expected: string) => { const v = await r; assert.notEqual(v.statusCode, 200, expected); assert.equal(v.json().code, expected); };
test('증거가 하나라도 빠지거나 확인 명령이 0으로 끝나지 않으면 합격을 거절하고, 고쳐 달라고 하면 다음 작업에 이유가 간다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin();
  try {
    const { assignment } = await confirmedAssignment(qa); await m.active(['src/a.ts']); const asked = await m.understood(assignment.ref), start = () => [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')];
    for (const checks of [[], ['a\nb'], ['a', 'a'], 'npm test']) await code(m.work(assignment.ref, asked, checks as any), 'MISSION_INPUT_INVALID');
    const h = 'a'.repeat(64), begin = async () => (await w.ok(m.work(assignment.ref, asked))).data.ref;
    // 증거가 없는 결과, 파일이나 명령이 빠진 증거, 실패하거나 끝나지 않은 명령
    const cases: [any[], string][] = [[[m.answered(3)], 'MISSION_EVIDENCE_REQUIRED'], [[m.evidence(3, { files: [{ path: 'src/b.ts', before: null, after: h }] }), m.answered(4)], 'MISSION_EVIDENCE_REQUIRED'], [[m.evidence(3, { checks: [] }), m.answered(4)], 'MISSION_EVIDENCE_REQUIRED'], [[m.evidence(3, {}, 1), m.answered(4)], 'MISSION_CHECK_FAILED'], [[m.evidence(3, {}, null), m.answered(4)], 'MISSION_CHECK_FAILED']];
    let previous: any = null;
    for (const [n, [events, expected]] of cases.entries()) {
      const ref = await begin(), { snapshot } = (await m.exchange()).mission!; assert.deepEqual(snapshot.previousRef, previous); if (snapshot.mode !== 'WORK') return; assert.deepEqual(snapshot.checks, ['npm test']);
      if (previous) { assert.match(snapshot.prompt, new RegExp(`사람이 고쳐 달라고 한 이유\n이유 ${n - 1}`)); }
      await m.exchange({ missionRef: ref, events: [...start(), ...events] }); await code(m.review(ref, 'ACCEPTED'), expected);
      const [item] = (await m.list(assignment.ref.id)).items; assert.equal(item.review, null); await w.ok(m.review(ref, 'REVISE', `이유 ${n}`)); await code(m.review(ref, 'ACCEPTED'), 'MISSION_ALREADY_REVIEWED'); previous = ref;
    }
    // 고치는 작업이 끝까지 가지 못해도 고쳐 달라고 한 이유는 다음 작업에 남는다.
    for (const n of [1, 2]) {
      const cut = await begin(), { snapshot } = (await m.exchange()).mission!; assert.deepEqual(snapshot.previousRef, previous); if (snapshot.mode !== 'WORK') return; assert.match(snapshot.prompt, /사람이 고쳐 달라고 한 이유\n이유 4/, String(n)); if (n > 1) assert.match(snapshot.prompt, /지난번 작업은 끝까지 하지 못하고/);
      await m.exchange({ missionRef: cut, events: [...start(), m.event(3, 'FAILED', { code: 'WRITER_LEASE_ENDED' })] }); previous = cut;
    }
    // 증거는 한 번만 받고, 이해 확인에는 받지 않는다.
    const old = await begin(); await m.exchange({ missionRef: old, events: [...start(), m.evidence(3)] }); await code(m.send({ missionRef: old, events: [m.evidence(4)] }), 'MISSION_EVENT_CONFLICT'); await m.exchange({ missionRef: old, events: [m.answered(4)] });
    const good = await begin(); await m.exchange({ missionRef: good, events: [...start(), m.evidence(3), m.answered(4)] });
    await code(m.review(old, 'ACCEPTED'), 'MISSION_SUPERSEDED');
    // 두 번 동시에 눌러도 판정은 하나다.
    const both = await Promise.all([m.review(good, 'ACCEPTED'), m.review(good, 'ACCEPTED')]); assert.deepEqual(both.map(r => r.statusCode).sort(), [200, 409], both.map(r => r.body).join());
    const [item] = (await m.list(assignment.ref.id)).items; assert.equal(item.progress, '검수 완료'); assert.equal(item.review.decision, 'ACCEPTED'); assert.equal(item.events.find((e: any) => e.kind === 'EVIDENCE').payload.checks[0].exitCode, 0); assert.deepEqual([item.targets, item.checks], [['src/a.ts'], ['npm test']]);
    const read = (await w.ok(m.request(assignment.ref))).data.ref; await m.exchange({ missionRef: read, events: start() }); await code(m.send({ missionRef: read, events: [m.evidence(3)] }), 'MISSION_EVENT_CONFLICT');
    assert.equal((await admin.query('SELECT count(*)::int n FROM anvil.agent_mission_reviews WHERE project_id=$1 AND decision=$2', [qa.projectId, 'ACCEPTED'])).rows[0].n, 2);
  } finally { await admin.end(); await qa.close(); }
});

test('바뀐 내용은 파일 작업에 한 번만 받고, 목록에는 있는지만 알리고, 이전 작업의 것도 하나씩 읽으며, 합격 조건은 그대로다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin();
  try {
    const { assignment } = await confirmedAssignment(qa); await m.active(['src/a.ts']); const asked = await m.understood(assignment.ref), start = () => [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')], begin = async () => (await w.ok(m.work(assignment.ref, asked))).data.ref;
    const first = await begin(); await m.exchange({ missionRef: first, events: [m.event(1, 'DELIVERED')] }); await code(m.send({ missionRef: first, events: [m.changes(2)] }), 'MISSION_EVENT_CONFLICT');
    await m.exchange({ missionRef: first, events: [m.event(2, 'RECEIVED'), m.changes(3)] }); await code(m.send({ missionRef: first, events: [m.changes(4)] }), 'MISSION_EVENT_CONFLICT'); await m.exchange({ missionRef: first, events: [m.event(4, 'FAILED', { code: 'AGENT_CALL_LIMIT' })] });
    // 가장 큰 기록도 DB의 한도 안이다.
    const second = await begin(), big = [{ path: 'src/a.ts', change: 'ADDED', diff: '+' + '\u0001'.repeat(16_000), omitted: null }]; await m.exchange({ missionRef: second, events: [...start(), m.evidence(3), m.changes(4, big), m.answered(5)] });
    const { items } = await m.list(assignment.ref.id), works = items.filter((v: any) => v.mode === 'WORK'); assert.deepEqual(works.map((v: any) => v.events.filter((e: any) => e.kind === 'CHANGES').map((e: any) => e.payload)), [[{}], [{}]]); assert(!items.find((v: any) => v.mode === 'READ').events.some((e: any) => e.kind === 'CHANGES'));
    assert.deepEqual((await m.read(second.id)).json().files, big); const old = await m.read(first.id); assert.equal(old.statusCode, 200, old.body); assert.equal(old.json().files[0].diff, '@@ -0,0 +1,1 @@\n+새 줄'); assert.equal(old.json().missionId, first.id);
    assert.equal((await m.read(asked.id)).statusCode, 404); assert.equal((await m.read('x')).statusCode, 400); const other = await m.read(first.id, '00000000-0000-4000-8000-000000000001'); assert([403, 404].includes(other.statusCode), other.body); assert.equal((await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions/changes?missionId=${first.id}`, headers: { host: qa.headers.host } })).statusCode, 401);
    await w.ok(m.review(second, 'ACCEPTED'));
    const read = (await w.ok(m.request(assignment.ref))).data.ref; await m.exchange({ missionRef: read, events: start() }); await code(m.send({ missionRef: read, events: [m.changes(3)] }), 'MISSION_EVENT_CONFLICT');
    // 기록이 없는 옛 PC 프로그램의 결과도 그대로 합격할 수 있다는 것은 앞의 시험들이 확인한다.
  } finally { await admin.end(); await qa.close(); }
});
