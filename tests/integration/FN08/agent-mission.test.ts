import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa, understanding } from '../support/mission-journey.ts';

test('임무를 시키고 PC가 답하고 사람이 확인한다. 끊겼다 이어도 순번이 비거나 겹치지 않는다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin();
  try {
    const { assignment } = await confirmedAssignment(qa), early = await m.request(assignment.ref);
    assert.equal(early.statusCode, 409, early.body); assert.equal(early.json().code, 'MISSION_PC_REQUIRED');
    await w.ok(w.establish(null)); await w.answer();
    assert.equal((await m.exchange()).mission, null);
    const wrong = await m.request({ ...assignment.ref, contentHash: '0'.repeat(64) }); assert.notEqual(wrong.statusCode, 200);
    const made = await m.request(assignment.ref); assert.equal(made.statusCode, 200, made.body); const { ref } = made.json().data;
    const again = await m.request(assignment.ref); assert.equal(again.statusCode, 409); assert.equal(again.json().code, 'MISSION_ALREADY_OPEN');

    // PC가 임무를 받아 보관한다.
    const got = (await m.exchange()).mission!; assert.deepEqual(got.ref, ref); assert.equal(got.lastSequence, 0); assert.match(got.snapshot.prompt, /예약 확인/); assert.match(got.snapshot.prompt, /파일을 바꾸지/);
    const events = [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'PROGRESS', { commands: 1, declined: 0 }), m.answered(4)];
    assert.equal((await m.list(assignment.ref.id)).items[0].progress, '요청함');
    const gap = await m.send({ missionRef: ref, events: [events[1]!] }); assert.equal(gap.statusCode, 409); assert.equal(gap.json().code, 'MISSION_EVENT_GAP');
    assert.equal((await m.exchange({ missionRef: ref, events: events.slice(0, 2) })).mission!.lastSequence, 2);
    // 응답을 못 받은 PC는 처음부터 다시 보낸다.
    assert.equal((await m.exchange({ missionRef: ref, events: events.slice(0, 3) })).mission!.lastSequence, 3);
    assert.equal((await m.list(assignment.ref.id)).items[0].progress, '실행 중');
    const changed = await m.send({ missionRef: ref, events: [{ ...events[2]!, eventId: randomUUID() }] }); assert.equal(changed.json().code, 'MISSION_EVENT_CONFLICT');
    const soon = await m.review(ref, 'ACCEPTED'); assert.equal(soon.json().code, 'MISSION_NOT_ANSWERED');
    assert.equal((await m.exchange({ missionRef: ref, events })).mission, null); assert.equal((await m.exchange({ missionRef: ref, events })).mission, null);
    const late = await m.send({ missionRef: ref, events: [m.event(5, 'PROGRESS', { commands: 2, declined: 0 })] }); assert.equal(late.json().code, 'MISSION_EVENT_CONFLICT');
    assert.deepEqual((await admin.query('SELECT sequence FROM anvil.agent_mission_events WHERE mission_id=$1 ORDER BY sequence', [ref.id])).rows.map(r => r.sequence), [1, 2, 3, 4]);

    // 사람이 고쳐 달라고 하면 다음 임무에 이유가 붙는다.
    const [item] = (await m.list(assignment.ref.id)).items; assert.equal(item.progress, '결과 제출됨'); assert.deepEqual(item.understanding, understanding); assert.equal(item.review, null);
    assert.equal((await m.review(ref, 'REVISE')).statusCode, 422); const revised = await m.review(ref, 'REVISE', '설계 결정을 빠뜨렸다'); assert.equal(revised.statusCode, 200, revised.body);
    assert.equal((await m.review(ref, 'ACCEPTED')).json().code, 'MISSION_ALREADY_REVIEWED');
    const second = await m.request(assignment.ref); assert.equal(second.statusCode, 200, second.body); const next = (await m.exchange()).mission!;
    assert.deepEqual(next.snapshot.previousRef, ref); assert.match(next.snapshot.prompt, /설계 결정을 빠뜨렸다/);
    await m.exchange({ missionRef: next.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.answered(3)] });
    const accepted = await m.review(next.ref, 'ACCEPTED'); assert.equal(accepted.statusCode, 200, accepted.body);
    const { items } = await m.list(assignment.ref.id); assert.deepEqual(items.map((v: any) => v.progress), ['검수 완료', '검수 완료']); assert.deepEqual(items.map((v: any) => v.review.decision), ['ACCEPTED', 'REVISE']);
  } finally { await admin.end(); await qa.close(); }
});

test('앱 역할은 임무 표를 직접 다룰 수 없고, 다른 PC·바꾼 내용·허용하지 않은 사람을 거절한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin();
  try {
    const { assignment } = await confirmedAssignment(qa); await w.ok(w.establish(null)); await w.answer();
    const made = await m.request(assignment.ref); assert.equal(made.statusCode, 200, made.body); const { ref } = made.json().data;
    for (const table of ['agent_missions', 'agent_mission_events', 'agent_mission_reviews']) {
      for (const sql of [`SELECT * FROM anvil.${table}`, `DELETE FROM anvil.${table}`, `INSERT INTO anvil.${table} DEFAULT VALUES`]) await assert.rejects(qa.pool.query(sql), { code: '42501' }, sql);
      // 소유자도 남긴 기록을 고치거나 지우지 못한다.
      assert.equal((await admin.query(`DELETE FROM anvil.${table}`)).rowCount, 0); assert.equal((await admin.query(`UPDATE anvil.${table} SET project_id=project_id`)).rowCount, 0);
    }
    assert.equal((await qa.pool.query("SELECT has_function_privilege('anvil_v3_app',oid,'EXECUTE') ok FROM pg_proc WHERE proname='agent_mission_command'")).rows[0].ok, false);
    const event = m.event(1, 'DELIVERED'), body = { missionRef: ref, events: [event] };
    assert.equal((await m.send(body, {}, { missionRef: ref, events: [{ ...event, eventId: randomUUID() }] })).statusCode, 403);
    assert.notEqual((await m.send(body, { registrationRef: { ...w.registration, id: randomUUID() } })).statusCode, 200);
    const expired = { issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() - 1000).toISOString() }; assert.equal((await m.send(body, expired)).statusCode, 403);
    assert.equal((await m.send({ missionRef: { ...ref, id: randomUUID() }, events: [event] })).json().code, 'MISSION_NOT_FOUND');
    const other = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions?assignmentId=${assignment.ref.id}`, headers: { host: qa.headers.host } }); assert.equal(other.statusCode, 401);
    assert.equal((await admin.query('SELECT count(*)::int n FROM anvil.agent_mission_events WHERE mission_id=$1', [ref.id])).rows[0].n, 0);
    // 연결을 끊은 PC는 임무를 받지 못한다.
    await w.disconnect(); assert.equal((await m.send(body)).json().code, 'WRITER_REGISTRATION_REVOKED');
  } finally { await admin.end(); await qa.close(); }
});
