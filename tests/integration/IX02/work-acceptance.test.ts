import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';
import { handoffQa } from '../support/handoff-journey.ts';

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

test('검수 초안은 판정하지 않은 최근 작업에만 만들고, 있어도 목록·합격·다음 작업은 초안이 없을 때와 같다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin();
  try {
    const { assignment } = await confirmedAssignment(qa); await m.active(['src/a.ts']); const asked = await m.understood(assignment.ref), start = () => [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')], begin = async () => (await w.ok(m.work(assignment.ref, asked))).data.ref;
    await code(m.draft(assignment.ref, asked), 'MISSION_SUPERSEDED');
    const first = await begin(); await m.exchange({ missionRef: first, events: start() }); await code(m.draft(assignment.ref, first), 'MISSION_NOT_ANSWERED'); await m.exchange({ missionRef: first, events: [m.evidence(3, {}, 1), m.changes(4, [{ path: 'src/a.ts', change: 'ADDED', diff: '+첫 작업의 줄', omitted: null }]), m.answered(5)] });
    // 확인 명령이 실패한 결과도 검수할 수 있다.
    const one = (await w.ok(m.draft(assignment.ref, first))).data.ref; await code(m.draft(assignment.ref, first), 'MISSION_ALREADY_OPEN'); await code(m.work(assignment.ref, asked), 'MISSION_ALREADY_OPEN');
    const sent = (await m.exchange()).mission!; assert.deepEqual(sent.ref, one); if (sent.snapshot.mode !== 'CHECK') throw Error(sent.snapshot.mode); assert.deepEqual([sent.snapshot.subjectRef, sent.snapshot.files, sent.snapshot.limits], [first, [{ path: 'src/a.ts', hash: 'a'.repeat(64) }], { calls: 30 }]); assert.equal(Date.parse(sent.snapshot.expiresAt) - Date.parse(sent.snapshot.requestedAt), 600_000); assert.match(sent.snapshot.prompt, /\+첫 작업의 줄[\s\S]*\[종료 코드\] 1/);
    const before = await m.list(assignment.ref.id); assert.equal(before.busy, true); assert.deepEqual(before.items.map((v: any) => v.mode), ['WORK', 'READ']); assert.equal((await m.recent()).items[0].mode, 'WORK'); assert.equal((await m.drafts(assignment.ref.id)).items[0].progress, '요청함');
    await code(m.review(one, 'REVISE', '이유'), 'MISSION_NOT_ANSWERED'); await m.exchange({ missionRef: one, events: start() }); await code(m.send({ missionRef: one, events: [m.evidence(3)] }), 'MISSION_EVENT_CONFLICT'); await code(m.send({ missionRef: one, events: [m.changes(3)] }), 'MISSION_EVENT_CONFLICT');
    // 만드는 중에도 원래 결과를 판정할 수 있다.
    await w.ok(m.review(first, 'REVISE', '고쳐')); const item = { result: 'FIX', reason: '이유', evidence: '줄' }, draft = Object.fromEntries(['task', 'existing', 'usability', 'settings', 'access', 'verification'].map(k => [k, item]));
    await m.exchange({ missionRef: one, events: [m.event(3, 'ANSWERED', { text: JSON.stringify(draft), commands: 1, declined: 0, fileChanges: 0 })] }); const got = (await m.drafts(assignment.ref.id)).items; assert.equal(got.length, 1); assert.deepEqual([got[0].subjectRef, got[0].draft, got[0].open, got[0].failure], [first, draft, false, null]); assert.equal((await m.list(assignment.ref.id)).busy, false);
    for (const verdict of ['ACCEPTED', 'REVISE']) await code(m.review(one, verdict, '이유'), 'MISSION_INPUT_INVALID'); await code(m.draft(assignment.ref, first), 'MISSION_ALREADY_REVIEWED');
    const cut = await begin(); await m.exchange({ missionRef: cut, events: [m.event(1, 'DELIVERED'), m.event(2, 'FAILED', { code: 'AGENT_NOT_STARTED' })] }); const second = await begin(), next = (await m.exchange()).mission!.snapshot; assert.deepEqual(next.previousRef, cut); assert.match(next.prompt, /사람이 고쳐 달라고 한 이유\n고쳐/); await m.exchange({ missionRef: second, events: [...start(), m.evidence(3), m.changes(4), m.answered(5)] }); await code(m.draft(assignment.ref, first), 'MISSION_SUPERSEDED');
    // 지시를 받기 전에 실패해 기록이 없는 작업이 사이에 있어도 그 앞의 바뀐 내용은 빠지지 않는다.
    // 이전 작업의 바뀐 내용도 함께 간다. 중지한 초안은 결과에 영향이 없다.
    const two = (await w.ok(m.draft(assignment.ref, second))).data.ref; assert.match((await m.exchange()).mission!.snapshot.prompt, /# 사람이 고쳐 달라고 한 것[\s\S]*\[요청 1\]\n고쳐\n[\s\S]*이전 작업 중 1번[\s\S]*\[이전 작업 1\][\s\S]*\+첫 작업의 줄[\s\S]*\[마지막 작업\][\s\S]*\+새 줄/); await m.exchange({ missionRef: two, events: start() }); await w.ok(m.stop(two)); await m.exchange({ missionRef: two, events: [m.event(3, 'STOPPED', { processes: 0 })] }); assert.equal((await m.drafts(assignment.ref.id)).items[0].progress, '중지됨');
    // DB는 서버를 거치지 않은 다른 해시도 거절한다. 여기서는 저장된 해시가 증거와 같은지 본다.
    assert.equal((await admin.query("SELECT count(*)::int n FROM anvil.agent_missions WHERE project_id=$1 AND snapshot_json->>'mode'='CHECK' AND snapshot_json->'files'->0->>'hash'=$2", [qa.projectId, 'a'.repeat(64)])).rows[0].n, 2);
    // 이해 확인을 새로 해도 합격하기 전까지 고쳐 달라고 한 것은 모두 간다.
    await w.ok(m.review(second, 'REVISE', '더 고쳐')); const again = await m.understood(assignment.ref), third = (await w.ok(m.work(assignment.ref, again))).data.ref; await m.exchange({ missionRef: third, events: [...start(), m.evidence(3), m.changes(4), m.answered(5)] });
    const three = (await w.ok(m.draft(assignment.ref, third))).data.ref, asks = (await m.exchange()).mission!.snapshot.prompt; assert.match(asks, /\[요청 1\]\n고쳐\n\[요청 2\]\n더 고쳐\n/); assert.match(asks, /이전 작업 중 3번의 바뀐 내용은 넣지 못했습니다/); await m.exchange({ missionRef: three, events: start() }); await w.ok(m.stop(three)); await m.exchange({ missionRef: three, events: [m.event(3, 'STOPPED', { processes: 0 })] });
    await w.ok(m.review(third, 'ACCEPTED')); await code(m.draft(assignment.ref, third), 'MISSION_ALREADY_REVIEWED');
    const other = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/00000000-0000-4000-8000-000000000001/agent-missions/drafts?assignmentId=${assignment.ref.id}`, headers: qa.headers }); assert([403, 404].includes(other.statusCode), other.body);
    assert.equal((await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions/drafts?assignmentId=${assignment.ref.id}`, headers: { host: qa.headers.host } })).statusCode, 401);
  } finally { await admin.end(); await qa.close(); }
});
test('증거나 바뀐 내용의 기록이 없는 작업은 검수 초안을 만들지 않는다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w);
  try {
    const { assignment } = await confirmedAssignment(qa); await m.active(['src/a.ts']); const asked = await m.understood(assignment.ref), start = () => [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')], begin = async () => (await w.ok(m.work(assignment.ref, asked))).data.ref;
    const bare = await begin(); await m.exchange({ missionRef: bare, events: [...start(), m.answered(3)] }); await code(m.draft(assignment.ref, bare), 'MISSION_EVIDENCE_REQUIRED');
    const partial = await begin(); await m.exchange({ missionRef: partial, events: [...start(), m.evidence(3, { checks: [] }), m.changes(4), m.answered(5)] }); await code(m.draft(assignment.ref, partial), 'MISSION_EVIDENCE_REQUIRED');
    const old = await begin(); await m.exchange({ missionRef: old, events: [...start(), m.evidence(3), m.answered(4)] }); await code(m.draft(assignment.ref, old), 'MISSION_DRAFT_PC_OLD'); await w.ok(m.review(old, 'ACCEPTED'));
  } finally { await qa.close(); }
});

test('프로젝트에 참여한 보기 계정과 다음 담당도 바뀐 내용과 초안을 읽거나 만들지 못한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations, 'saveProjectMembership']), { qa } = w, m = missionQa(w), h = handoffQa(qa), admin = await openAdmin();
  try {
    const viewer = await h.person('조회자'), next = await h.person('다음 담당'), outsider = await h.person('외부인'); await h.member(viewer, 'VIEWER'); await h.member(next, 'HANDOFF_ELIGIBLE');
    const { assignment } = await confirmedAssignment(qa); await m.active(['src/a.ts']); const asked = await m.understood(assignment.ref), work = (await w.ok(m.work(assignment.ref, asked))).data.ref;
    await m.exchange({ missionRef: work, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.evidence(3), m.changes(4), m.answered(5)] });
    const none = '00000000-0000-4000-8000-000000000001', paths = (mission: string, task: string) => [`/agent-missions/changes?missionId=${mission}`, `/agent-missions/drafts?assignmentId=${task}`];
    // 주인은 읽는다. 참여자는 프로젝트를 열 수 있지만, 있는 번호와 없는 번호의 답이 같다.
    for (const path of paths(work.id, assignment.ref.id)) assert.equal((await h.get(h.owner, path)).statusCode, 200, path);
    for (const p of [viewer, next]) assert.equal((await h.get(p, '')).statusCode, 200);
    const count = async () => (await admin.query('SELECT count(*)::int n FROM anvil.agent_missions WHERE project_id=$1', [qa.projectId])).rows[0].n, before = await count();
    for (const p of [viewer, next, outsider]) {
      const real = paths(work.id, assignment.ref.id), missing = paths(none, none);
      for (const [n, path] of real.entries()) { const a = await h.get(p, path), b = await h.get(p, missing[n]!); assert.equal(a.statusCode, 403, a.body); assert.deepEqual(a.json().code, b.json().code); assert.equal(b.statusCode, 403); assert(!a.body.includes('새 줄')); }
      const body = { ...qa.command('requestAgentMission', { assignmentRef: assignment.ref, subjectRef: work }, { clientId: p.own.clientId }) }, r = await qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/agent-missions`, headers: { ...h.headers(p.own), 'idempotency-key': body.commandId }, payload: body });
      assert([403, 404].includes(r.statusCode), r.body);
    }
    assert.equal(await count(), before);
  } finally { await admin.end(); await qa.close(); }
});
