import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

const files = ['src/a.ts', 'src/b.ts', 'src/c.ts'], code = async (r: Promise<any>, expected: string) => { const v = await r; assert.notEqual(v.statusCode, 200, expected); assert.equal(v.json().code, expected); };
async function open(paths = files, nodes: (all: any[], first: string) => (string | undefined)[] = (_all, first) => paths.map(() => first)) {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), m = missionQa(w), admin = await openAdmin();
  const base = await confirmedAssignment(w.qa, files), at = nodes(base.nodes, base.nodeId), made = [base.assignment];
  for (const [n, path] of paths.entries()) if (n) made.push((await base.assign(at[n]!, path, '목표 ' + (n + 1))).assignment);
  await m.active(paths); const steps = []; for (const a of made) steps.push({ assignmentRef: a.ref, understandingRef: await m.understood(a.ref) });
  const count = async () => (await admin.query("SELECT count(*)::int n FROM anvil.agent_missions WHERE project_id=$1 AND snapshot_json->>'mode'='WORK'", [w.qa.projectId])).rows[0].n;
  return { w, m, admin, base, steps, count, close: async () => { await admin.end(); await w.qa.close(); } };
}

test('이어서 할 임무는 증거가 맞을 때만 차례로 한 번씩 나가고, 같은 보고를 다시 보내도 늘지 않는다', async () => {
  const q = await open(), { w, m } = q;
  try {
    await code(m.run([]), 'MISSION_INPUT_INVALID'); await code(m.run(q.steps, { calls: 51 }), 'MISSION_INPUT_INVALID'); await code(m.run([q.steps[0]!, q.steps[0]!]), 'MISSION_INPUT_INVALID');
    await code(m.run(q.steps.slice(0, 2)), 'MISSION_SCOPE_CONFLICT'); assert.equal(await q.count(), 0); assert.equal((await m.runs()).ready.length, 3);
    const body = w.qa.command('startAgentRun', { steps: q.steps.map(s => ({ ...s, checks: ['npm test'] })), minutes: 45, calls: 20, auto: true }), post = () => w.qa.app.inject({ method: 'POST', url: `/api/v1/projects/${w.qa.projectId}/agent-missions`, headers: { ...w.qa.headers, 'idempotency-key': body.commandId }, payload: body });
    const made = await w.ok(post()); assert.deepEqual(await w.ok(post()), made); await code(m.run(q.steps), 'MISSION_ALREADY_OPEN');
    const first = (await m.exchange()).mission!; assert.equal(first.snapshot.mode, 'WORK'); if (first.snapshot.mode !== 'WORK') return;
    assert.deepEqual([first.snapshot.run, first.snapshot.limits, first.snapshot.auto, first.snapshot.targets], [{ id: made.data.ref.id, step: 1, total: 3, more: true }, { calls: 20 }, true, ['src/a.ts']]);
    assert.equal(Date.parse(first.snapshot.expiresAt) - Date.parse(first.snapshot.requestedAt), 45 * 60_000);
    const last = { missionRef: first.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.evidence(3), m.answered(4)] };
    const second = (await m.exchange(last)).mission!; assert.notEqual(second.ref.id, first.ref.id); assert.equal((await m.exchange(last)).mission!.ref.id, second.ref.id); assert.equal(await q.count(), 2);
    const third = (await m.finish(second)).mission!; assert.equal(third.snapshot.mode === 'WORK' && third.snapshot.run!.more, false); assert.equal((await m.finish(third)).mission, null);
    const { run, ready } = await m.runs(); assert.deepEqual(run.end, { step: 3, reason: 'DONE' }); assert.deepEqual(run.steps.map((s: any) => s.progress), Array(3).fill('결과 제출됨')); assert.equal(ready.length, 3, '자동으로 넘어간 것은 사람의 합격이 아니다');
    // 합격한 임무는 다시 시킬 수 없다.
    await w.ok(m.review(first.ref, 'ACCEPTED')); assert.equal((await m.runs()).ready.length, 2); await code(m.run(q.steps), 'MISSION_ALREADY_ACCEPTED');
    for (const sql of ['UPDATE anvil.agent_runs SET snapshot_json=snapshot_json', 'DELETE FROM anvil.agent_run_ends']) await assert.rejects(w.qa.pool.query(sql), /permission denied/);
  } finally { await q.close(); }
});
test('확인 실패·끝내지 못함·중지이면 다음 임무를 내보내지 않고 이유를 남긴다', async () => {
  const q = await open(files.slice(0, 2)), { m, w } = q;
  try {
    const begin = async () => { await w.ok(m.run(q.steps)); return (await m.exchange()).mission!; }, start = [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')], end = async () => (await m.runs()).run.end;
    assert.equal((await m.finish(await begin(), 1)).mission, null); assert.deepEqual(await end(), { step: 1, reason: 'MISSION_CHECK_FAILED' });
    const failed = await begin(); await m.exchange({ missionRef: failed.ref, events: [...start, m.event(3, 'FAILED', { code: 'AGENT_USAGE_LIMIT_EXCEEDED' })] }); assert.deepEqual(await end(), { step: 1, reason: 'AGENT_USAGE_LIMIT_EXCEEDED' });
    // 중지를 요청한 뒤 답이 먼저 와도 넘어가지 않는다.
    const stopped = await begin(); await w.ok(m.stop(stopped.ref)); assert.equal((await m.finish(stopped)).mission, null); assert.deepEqual(await end(), { step: 1, reason: 'STOPPED' });
    assert.equal(await q.count(), 3);
  } finally { await q.close(); }
});
test('case_mode_stops_before_next_stage / auto_stops_at_approval_node: 승인 지점 뒤의 임무는 앞 임무를 합격시켜야 시작한다', async () => {
  const q = await open(files.slice(0, 2), (all, first) => [first, all.find(n => n.role === 'STAGE_OWNER' && n.nodeId !== first)!.nodeId]), { m, w } = q;
  try {
    await w.ok(m.run(q.steps)); const first = (await m.exchange()).mission!; assert.equal(first.snapshot.mode === 'WORK' && first.snapshot.run!.more, false); assert.equal((await m.finish(first)).mission, null); assert.deepEqual((await m.runs()).run.end, { step: 1, reason: 'APPROVAL' });
    await w.ok(m.revoke()); await w.ok(m.request(q.base.assignment.ref)); // 다른 임무는 기다리지 않는다.
    const read = (await m.exchange()).mission!; await m.exchange({ missionRef: read.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'FAILED', { code: 'AGENT_FAILED' })] });
    await m.again(['src/b.ts']); await code(m.run([q.steps[1]!]), 'MISSION_APPROVAL_REQUIRED'); await code(m.work(q.steps[1]!.assignmentRef, q.steps[1]!.understandingRef), 'MISSION_APPROVAL_REQUIRED');
    await w.ok(m.review(first.ref, 'ACCEPTED')); await w.ok(m.run([q.steps[1]!])); assert.equal((await m.finish((await m.exchange()).mission!)).mission, null); assert.deepEqual((await m.runs()).run.end, { step: 1, reason: 'DONE' });
  } finally { await q.close(); }
});
test('limit_not_reset_by_retry: 명령 수는 다시 시작해도 더하고, 같은 이유로 세 번 끝내지 못하면 막는다', async () => {
  const q = await open(['src/a.ts']), { m, w } = q, [step] = q.steps;
  try {
    const run = async (more = {}) => { await w.ok(m.run([step!], more)); return (await m.exchange()).mission!; }, calls = (v: any) => v.snapshot.limits.calls;
    const fail = (v: any, reason: string, commands: number) => m.exchange({ missionRef: v.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'PROGRESS', { commands, declined: 0 }), m.event(4, 'FAILED', { code: reason })] });
    const one = await run({ calls: 45 }); assert.equal(calls(one), 45); await fail(one, 'AGENT_FAILED', 20); const two = await run({ calls: 45 }); assert.equal(calls(two), 30); await fail(two, 'AGENT_USAGE_LIMIT_EXCEEDED', 10);
    assert.equal((await m.runs()).ready[0].usedCalls, 30); await fail(await run(), 'AGENT_FAILED', 5); await fail(await run(), 'WRITER_LEASE_ENDED', 0); /* 권한 기한이 끝난 것은 세지 않는다. */ await fail(await run(), 'AGENT_FAILED', 5);
    await code(m.run([step!]), 'MISSION_ATTEMPTS_EXCEEDED');
    // 이해 확인을 다시 통과하면 새로 센다.
    const understandingRef = await m.understood(step!.assignmentRef); await code(m.run([step!]), 'MISSION_UNDERSTANDING_REQUIRED'); step!.understandingRef = understandingRef;
    const again = await run(); assert.equal(calls(again), 50); await m.finish(again, 1, 50); await code(m.run([step!]), 'MISSION_CALLS_EXCEEDED');
  } finally { await q.close(); }
});
test('기다리는 동안 다음 임무의 내용이나 쓰기 권한이 바뀌면 옛 내용으로 이어 가지 않는다', async () => {
  const q = await open(files.slice(0, 2)), { m, w } = q;
  try {
    await w.ok(m.run(q.steps)); const first = (await m.exchange()).mission!; await w.ok(m.revoke()); assert.equal((await m.finish(first)).mission, null); assert.deepEqual((await m.runs()).run.end, { step: 1, reason: 'MISSION_WRITER_REQUIRED' });
    await m.again(files.slice(0, 2)); await w.ok(m.run(q.steps)); const second = (await m.exchange()).mission!; await q.base.edit(q.steps[1]!.assignmentRef); assert.equal((await m.finish(second)).mission, null); assert.deepEqual((await m.runs()).run.end, { step: 1, reason: 'MISSION_ASSIGNMENT_CHANGED' });
  } finally { await q.close(); }
});
