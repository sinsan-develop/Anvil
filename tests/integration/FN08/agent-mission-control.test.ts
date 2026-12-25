import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

const open = async () => { const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), m = missionQa(w); return { w, qa: w.qa, m, assignment: (await confirmedAssignment(w.qa)).assignment }; };
const code = async (r: Promise<any>, expected: string) => { const v = await r; assert.notEqual(v.statusCode, 200, expected); assert.equal(v.json().code, expected); };

test('중지를 요청하면 PC가 센 뒤에만 중지됨이 되고, 요청하지 않은 중지는 받지 않는다', async () => {
  const { w, qa, m, assignment } = await open();
  try {
    await w.ok(w.establish(null)); await w.answer();
    const { ref } = (await w.ok(m.request(assignment.ref))).data, start = [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')];
    assert.equal((await m.exchange({ missionRef: ref, events: start })).mission!.stopRequested, false);
    await code(m.send({ missionRef: ref, events: [m.event(3, 'STOPPED', { processes: 0 })] }), 'MISSION_EVENT_CONFLICT');
    await w.ok(m.stop(ref)); await code(m.stop(ref), 'MISSION_ALREADY_STOPPING');
    let [item] = (await m.list(assignment.ref.id)).items; assert.equal(item.progress, '중지하는 중'); assert.equal(item.open, true); assert.equal(item.stopRequested, true); assert.equal((await m.list(assignment.ref.id)).busy, false); assert.equal((await m.list(randomUUID())).busy, true);
    assert.equal((await m.exchange()).mission!.stopRequested, true);
    assert.equal((await m.exchange({ missionRef: ref, events: [m.event(3, 'STOPPED', { processes: 0 })] })).mission, null);
    [item] = (await m.list(assignment.ref.id)).items; assert.equal(item.progress, '중지됨'); assert.equal(item.open, false); assert.equal((await m.list(randomUUID())).busy, false); await code(m.stop(ref), 'MISSION_NOT_OPEN');
    // 읽기 임무는 사람에게 승인을 물을 수 없다.
    const next = (await w.ok(m.request(assignment.ref))).data.ref; await m.exchange({ missionRef: next, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')] });
    await code(m.send({ missionRef: next, events: [m.event(3, 'APPROVAL_REQUESTED', { approvalId: randomUUID(), type: 'COMMAND', command: 'npm test', files: [] })] }), 'MISSION_EVENT_CONFLICT');
  } finally { await qa.close(); }
});

test('파일 작업은 이해 확인과 활성 쓰기 권한이 있어야 하고, 승인은 한 번만 정하고 한 번만 적용한다', async () => {
  const { w, qa, m, assignment } = await open(), admin = await openAdmin();
  try {
    await code(m.work(assignment.ref, assignment.ref), 'MISSION_PC_REQUIRED');
    const head = await m.active(['src/a.ts']); assert.equal(head.snapshot.phase, 'ACTIVE');
    const asked = (await w.ok(m.request(assignment.ref))).data.ref; await m.exchange({ missionRef: asked, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.answered(3)] });
    await code(m.work(assignment.ref, asked), 'MISSION_UNDERSTANDING_REQUIRED'); await w.ok(m.review(asked, 'ACCEPTED'));
    await code(m.work(assignment.ref, { ...asked, id: randomUUID() }), 'MISSION_UNDERSTANDING_REQUIRED');
    const { ref } = (await w.ok(m.work(assignment.ref, asked))).data, got = (await m.exchange()).mission!, s = got.snapshot; assert.equal(s.mode, 'WORK');
    if (s.mode !== 'WORK') return; assert.deepEqual(s.targets, ['src/a.ts']); assert.equal(s.leaseId, head.snapshot.leaseId); assert.deepEqual(s.understandingRef, asked); assert.match(s.prompt, /src\/a\.ts/); assert.doesNotMatch(s.prompt, /파일을 바꾸지 마세요/);
    const [first, second] = [randomUUID(), randomUUID()], file = { path: 'src/a.ts', change: 'UPDATE', diff: '-a\n+b' };
    await m.exchange({ missionRef: ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'APPROVAL_REQUESTED', { approvalId: first, type: 'FILE_CHANGE', command: null, files: [file] })] });
    let item = (await m.list(assignment.ref.id)).items[0]; assert.equal(item.mode, 'WORK'); assert.equal(item.progress, '승인 기다리는 중'); assert.deepEqual(item.events.at(-1).payload.files, [file]);
    await code(m.send({ missionRef: ref, events: [m.event(4, 'APPROVAL_APPLIED', { approvalId: first, decision: 'ACCEPT' })] }), 'MISSION_EVENT_CONFLICT');
    await code(m.decide(ref, second, 'ACCEPT'), 'MISSION_APPROVAL_NOT_FOUND');
    // 두 번 동시에 눌러도 하나만 저장된다.
    const both = await Promise.all([m.decide(ref, first, 'ACCEPT'), m.decide(ref, first, 'DECLINE')]), won = both.filter(r => r.statusCode === 200); assert.equal(won.length, 1, both.map(r => r.body).join()); assert.equal(both.find(r => r.statusCode !== 200)!.json().code, 'MISSION_APPROVAL_DECIDED');
    const { decisions } = (await m.exchange()).mission!; assert.equal(decisions.length, 1); const { decision } = decisions[0]!;
    await code(m.send({ missionRef: ref, events: [m.event(4, 'APPROVAL_APPLIED', { approvalId: first, decision: decision === 'ACCEPT' ? 'DECLINE' : 'ACCEPT' })] }), 'MISSION_EVENT_CONFLICT');
    await m.exchange({ missionRef: ref, events: [m.event(4, 'APPROVAL_APPLIED', { approvalId: first, decision })] });
    await code(m.send({ missionRef: ref, events: [m.event(5, 'APPROVAL_APPLIED', { approvalId: first, decision })] }), 'MISSION_EVENT_CONFLICT');
    // 중지를 요청한 뒤에는 새 승인을 정할 수 없다.
    await m.exchange({ missionRef: ref, events: [m.event(5, 'APPROVAL_REQUESTED', { approvalId: second, type: 'COMMAND', command: 'npm test', files: [] })] }); await w.ok(m.stop(ref)); await code(m.decide(ref, second, 'ACCEPT'), 'MISSION_NOT_OPEN');
    assert.equal((await m.exchange({ missionRef: ref, events: [m.event(6, 'STOPPED', { processes: 0 })] })).mission, null);
    item = (await m.list(assignment.ref.id)).items[0]; assert.equal(item.progress, '중지됨'); await code(m.review(ref, 'ACCEPTED'), 'MISSION_NOT_ANSWERED');
    for (const table of ['agent_mission_stops', 'agent_mission_decisions']) { for (const sql of [`SELECT * FROM anvil.${table}`, `INSERT INTO anvil.${table} DEFAULT VALUES`]) await assert.rejects(qa.pool.query(sql), { code: '42501' }, sql); assert.equal((await admin.query(`DELETE FROM anvil.${table}`)).rowCount, 0); }
    for (const fn of ['agent_mission_ends', 'agent_mission_open']) assert.equal((await admin.query("SELECT has_function_privilege('anvil_v3_app',oid,'EXECUTE') ok FROM pg_proc WHERE proname=$1", [fn])).rows[0].ok, false);
  } finally { await admin.end(); await qa.close(); }
});

test('쓰기 권한의 범위가 확정한 임무와 다르거나 회수 중이면 파일 작업을 시키지 못한다', async () => {
  const { w, qa, m, assignment } = await open();
  try {
    const head = await m.active(['src/b.ts']), asked = await m.understood(assignment.ref);
    await code(m.work(assignment.ref, asked), 'MISSION_SCOPE_CONFLICT');
    await w.ok(w.revoke(head)); await code(m.work(assignment.ref, asked), 'MISSION_WRITER_REQUIRED');
  } finally { await qa.close(); }
});
