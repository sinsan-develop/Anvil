import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

test('파일 작업을 하는 동안은 로그인이 시간으로 끝나도 임무 기한까지 연장하고, 중지·로그아웃이면 연장하지 않는다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w);
  const session = (set: string) => qa.pool.query(`UPDATE anvil.auth_sessions SET ${set} WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL`, [qa.user, qa.own.clientId]), idle = (n: number) => session(`idle_expires_at=clock_timestamp()+${n}*interval '1 second'`);
  const stages = async () => (await w.poll()).requests.map(r => r.snapshot.payload.stage);
  try {
    const { assignment } = await confirmedAssignment(qa), first = (await idle(240), await m.active(['src/a.ts'])), understandingRef = await m.understood(assignment.ref);
    // 시키기 전에는 로그인 기한에 묶인다.
    await idle(0.001); assert.deepEqual(await stages(), []); await idle(200);
    await w.ok(m.run([{ assignmentRef: assignment.ref, understandingRef }])); const mission = (await m.exchange()).mission!; await m.exchange({ missionRef: mission.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')] });
    await idle(0.001); assert.deepEqual(await stages(), ['EXTEND', 'EXTEND']); const longer = await w.answer(), left = Date.parse(longer.snapshot.expiresAt) - Date.now();
    assert.equal(longer.snapshot.leaseId, first.snapshot.leaseId); assert.ok(left > 400_000 && left <= 600_000, String(left));
    // 화면의 로그인이 살아나는 것은 아니다.
    assert.equal((await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-runs`, headers: qa.headers })).statusCode, 401);
    // 앱 역할이 표시만 켜서는 끝난 로그인을 쓸 수 없다. 임무를 마치면 더는 봐주지 않는다.
    const active = async () => { const db = await qa.pool.connect(); try { await db.query('BEGIN'); const { id } = (await db.query('SELECT id FROM anvil.auth_sessions WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL', [qa.user, qa.own.clientId])).rows[0]; await db.query("SELECT set_config('anvil.work_extension',$1,true)", [id]); return await db.query('SELECT anvil.agent_run_read($1,$2,$3,$4)', [id, qa.user, qa.own.clientId, qa.projectId]).then(() => true, e => { assert.equal(e.message, 'FN01_ACTIVE_SESSION_REQUIRED'); return false; }); } finally { await db.query('ROLLBACK'); db.release(); } };
    assert.equal(await active(), true); await idle(1800); await w.ok(m.stop(mission.ref)); await idle(0.001); assert.equal(await active(), false);
    await m.exchange({ missionRef: mission.ref, events: [m.event(3, 'STOPPED', { processes: 0 })] }); assert.equal(await active(), false);
  } finally { await qa.close(); }
});
test('로그인이 끝난 뒤에는 하던 임무만 마치고 다음 임무로 넘어가지 않는다. 로그아웃하면 하던 임무도 연장하지 않는다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), files = ['src/a.ts', 'src/b.ts'];
  try {
    const base = await confirmedAssignment(qa, files), second = (await base.assign(base.nodeId, files[1]!, '다음')).assignment; await qa.pool.query("UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()+interval '240 seconds' WHERE user_id=$1 AND revoked_at IS NULL", [qa.user]); await m.active(files);
    const steps = []; for (const a of [base.assignment, second]) steps.push({ assignmentRef: a.ref, understandingRef: await m.understood(a.ref) });
    await qa.pool.query("UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()+interval '200 seconds' WHERE user_id=$1 AND revoked_at IS NULL", [qa.user]);
    await w.ok(m.run(steps)); const first = (await m.exchange()).mission!; await qa.pool.query('UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL', [qa.user]);
    assert.equal((await m.finish(first)).mission, null); await w.relogin(); assert.deepEqual((await m.runs()).run.end, { step: 1, reason: 'MISSION_SESSION_ENDED' });
  } finally { await qa.close(); }
});
