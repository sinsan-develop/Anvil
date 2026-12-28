import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

test('서버가 꺼졌다 켜져도 임무는 한 번만 남고, 답을 못 받은 PC와 사람의 재전송은 같은 결과를 받는다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin();
  const count = async (table: string) => Number((await admin.query(`SELECT count(*) n FROM anvil.${table} WHERE project_id=$1`, [qa.projectId])).rows[0].n);
  try {
    const { assignment } = await confirmedAssignment(qa); await w.ok(w.establish(null)); await w.answer();
    // 사람이 시킨 뒤 답을 받기 전에 서버가 꺼졌다. 같은 명령을 다시 보내면 새 임무가 생기지 않는다.
    const body = qa.command('requestAgentMission', { assignmentRef: assignment.ref, contextBundleRef: null }), send = () => qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/agent-missions`, headers: { ...qa.headers, 'idempotency-key': body.commandId }, payload: body });
    const first = await send(); assert.equal(first.statusCode, 200, first.body); const before = qa.app; await qa.restart(); assert.notEqual(qa.app, before);
    const same = await send(); assert.equal(same.statusCode, 200, same.body); assert.deepEqual(same.json().data.ref, first.json().data.ref); assert.equal(await count('agent_missions'), 1); const { ref } = first.json().data;

    // PC가 보낸 진행 기록의 답을 잃었다. 다시 켜진 서버에 같은 기록을 또 보내도 겹치지 않고 이어진다.
    const events = [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'PROGRESS', { commands: 1, declined: 0 }), m.answered(4)];
    assert.equal((await m.exchange()).mission!.lastSequence, 0); await m.exchange({ missionRef: ref, events: events.slice(0, 3) }); await qa.restart();
    assert.equal((await m.exchange({ missionRef: null, events: [] })).mission!.lastSequence, 3); assert.equal((await m.exchange({ missionRef: ref, events: events.slice(0, 3) })).mission!.lastSequence, 3);
    assert.equal((await m.list(assignment.ref.id)).items[0].progress, '실행 중'); assert.equal((await m.exchange({ missionRef: ref, events })).mission, null); assert.equal(await count('agent_mission_events'), 4);
    await w.ok(m.review(ref, 'ACCEPTED'));

    // 파일 작업 중 PC가 끊겨 기한이 지났다. 서버는 끝난 척하지 않고, 이미 받은 작업의 끝만 PC에 묻는다. 새 작업을 스스로 만들지 않는다.
    await m.active(['src/a.ts'], (await w.poll()).head); const work = await m.work(assignment.ref, ref); assert.equal(work.statusCode, 200, work.body); const job = work.json().data.ref;
    await m.exchange({ missionRef: job, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED')] });
    await admin.query('BEGIN'); await admin.query('ALTER TABLE anvil.agent_missions NO FORCE ROW LEVEL SECURITY'); await admin.query('ALTER TABLE anvil.agent_missions DISABLE TRIGGER USER');
    assert.equal((await admin.query("UPDATE anvil.agent_missions SET expires_at=requested_at+interval '1 millisecond' WHERE id=$1", [job.id])).rowCount, 1); await admin.query('ALTER TABLE anvil.agent_missions ENABLE TRIGGER USER'); await admin.query('ALTER TABLE anvil.agent_missions FORCE ROW LEVEL SECURITY'); await admin.query('COMMIT'); await qa.restart();
    assert.equal((await m.list(assignment.ref.id)).items[0].progress, '결과 확인 안 됨'); const left = (await m.exchange()).mission!; assert.deepEqual([left.ref, left.lastSequence], [job, 2]);
    assert.equal((await m.exchange({ missionRef: job, events: [m.event(3, 'FAILED', { code: 'AGENT_FAILED' })] })).mission, null); assert.equal((await m.list(assignment.ref.id)).items[0].progress, '끝내지 못함'); assert.equal(await count('agent_missions'), 2);
    // 사람이 다시 시키면 끊긴 작업에 이어서 새 임무가 된다.
    const next = await m.work(assignment.ref, ref); assert.equal(next.statusCode, 200, next.body); assert.deepEqual((await m.exchange()).mission!.snapshot.previousRef, job); assert.equal(await count('agent_missions'), 3);
  } finally { await admin.end(); await qa.close(); }
});
