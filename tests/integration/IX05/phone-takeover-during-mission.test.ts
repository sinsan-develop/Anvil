import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

const open = async () => { const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]); return { w, qa: w.qa, m: missionQa(w) }; };
type Opened = Awaited<ReturnType<typeof open>>; type Device = { token: string; csrfToken: string; clientId: string };
/** 같은 사용자의 새 기기다. */
const login = async ({ qa }: Opened, label = '휴대폰'): Promise<Device> => qa.access.login(qa.loginName, qa.password, label, 'phone-' + randomUUID());
const confirmed = async (o: Opened, d: Device): Promise<Device> => o.qa.access.reauthenticate(d.token, d.csrfToken, o.qa.password, 'phone-' + d.clientId);
const headers = ({ qa }: Opened, d: Device) => ({ ...qa.headers, cookie: '__Host-anvil.sid=' + d.token, 'x-anvil-csrf': d.csrfToken });
const url = ({ qa }: Opened) => `/api/v1/projects/${qa.projectId}/control/takeover`;
const take = (o: Opened, d: Device, endPreviousSession = true, generation = o.qa.control.generation) => o.qa.app.inject({ method: 'POST', url: url(o), headers: headers(o, d), payload: { schemaVersion: 1, commandId: randomUUID(), clientId: d.clientId, expectedGeneration: generation, expectedVersion: generation, endPreviousSession, reason: '휴대폰에서 이어서 작업' } });
const code = (r: any) => r.statusCode === 200 ? 'OK' : r.json().code as string;
/** 이제부터 화면 명령을 이 기기로 보낸다. */
const use = ({ qa }: Opened, d: Device) => { Object.assign(qa.own, d); Object.assign(qa.headers, { cookie: '__Host-anvil.sid=' + d.token, 'x-anvil-csrf': d.csrfToken }); qa.control.generation++; };
const moveTo = async (o: Opened, d: Device) => { const r = await take(o, d); assert.equal(r.statusCode, 200, r.body); use(o, d); };
const session = ({ qa }: Opened, seconds: number, client = qa.own.clientId) => qa.pool.query(`UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()+$3*interval '1 second' WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL`, [qa.user, client, seconds]);
/** 연장할 때가 된 쓰기 권한으로 파일 작업을 시작해 도구 승인을 기다리는 데까지 간다. */
async function working(o: Opened) {
  const { qa, w, m } = o, { assignment } = await confirmedAssignment(qa); await session(o, 240); const lease = await m.active(['src/a.ts']), understood = await m.understood(assignment.ref); await session(o, 1800);
  await w.ok(m.work(assignment.ref, understood)); const { ref } = (await m.exchange()).mission!, approvalId = randomUUID();
  await m.exchange({ missionRef: ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.event(3, 'APPROVAL_REQUESTED', { approvalId, type: 'COMMAND', command: 'npm test', files: [] })] });
  return { assignment, understood, lease, ref, approvalId };
}

test('Agent가 일하는 중에 휴대폰이 이어받아 승인하고 중지하며, 이전 권한은 연장하지 않는다', { timeout: 120_000 }, async () => {
  const o = await open(), { qa, w, m } = o;
  try {
    const { assignment, understood, lease, ref, approvalId } = await working(o), before = { ...qa.own }, seen = await login(o);
    assert.equal(code(await m.decide(ref, approvalId, 'ACCEPT').then(r => r)), 'OK'); // 이전 기기가 정한 승인은 그 임무에만 쓰인다.
    assert.equal(code(await take(o, seen)), 'REAUTHENTICATION_REQUIRED'); const phone = await confirmed(o, seen);
    assert.equal(code(await take(o, phone, false)), 'CONTROL_TAKEOVER_SESSION_ACTIVE');
    const open = (await w.poll()).requests; assert.deepEqual(open.map(e => e.snapshot.payload.stage), ['EXTEND', 'EXTEND'], '옮기기 전에는 연장한다');
    await moveTo(o, phone);
    // PC는 다시 연결하지 않는다. 이전 로그인이 시킨 연장은 더 보이지 않고, 뒤늦게 답해도 받지 않는다.
    const { head, requests } = await w.poll(); assert.deepEqual(requests, []); assert.equal(head.snapshot.leaseId, lease.snapshot.leaseId); assert.equal(head.snapshot.phase, 'ACTIVE'); assert.equal(head.snapshot.expiresAt, lease.snapshot.expiresAt);
    const late = await w.post('writer-observations', w.observation(open[0]!)); assert.notEqual(late.statusCode, 200); assert.notEqual(late.json().code, 'WRITER_REGISTRATION_CONFLICT', 'PC 연결이 끝난 것으로 보이면 안 된다');
    assert.equal((await qa.app.inject({ method: 'GET', url: url(o), headers: headers(o, before) })).statusCode, 401, '이전 기기의 로그인은 끝났다');
    // 하던 작업은 이어서 보고되고, 휴대폰이 새 승인을 정한다.
    assert.equal((await m.exchange()).mission!.decisions.length, 1); const next = randomUUID();
    await m.exchange({ missionRef: ref, events: [m.event(4, 'APPROVAL_APPLIED', { approvalId, decision: 'ACCEPT' }), m.event(5, 'APPROVAL_REQUESTED', { approvalId: next, type: 'COMMAND', command: 'npm run build', files: [] })] });
    await w.ok(m.decide(ref, next, 'DECLINE')); assert.equal((await m.exchange()).mission!.decisions.length, 2); await m.exchange({ missionRef: ref, events: [m.event(6, 'APPROVAL_APPLIED', { approvalId: next, decision: 'DECLINE' })] });
    // 이전 기기는 다시 로그인해도 보기만 한다.
    const old = await confirmed(o, await login(o, '이전 기기')), stop = qa.command('stopAgentMission', { missionRef: ref }, { clientId: old.clientId });
    assert.equal(code(await qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/agent-missions`, headers: { ...headers(o, old), 'idempotency-key': stop.commandId }, payload: stop })), 'PROJECT_CONTROL_REQUIRED');
    await w.ok(m.stop(ref)); assert.equal((await m.exchange()).mission!.stopRequested, true); assert.equal((await m.exchange({ missionRef: ref, events: [m.event(7, 'STOPPED', { processes: 0 })] })).mission, null);
    // 이전 로그인의 권한으로는 새 작업을 시키지 못한다. 회수를 확인한 뒤 휴대폰의 권한으로 다시 시작한다.
    assert.equal(code(await m.work(assignment.ref, understood)), 'MISSION_SESSION_ENDED');
    await w.ok(m.revoke()); const fresh = await m.again(['src/a.ts']); assert.equal(fresh.snapshot.phase, 'ACTIVE'); assert.notEqual(fresh.snapshot.leaseId, lease.snapshot.leaseId);
    const admin = await openAdmin(); try { const { subject_json: s } = (await admin.query("SELECT subject_json FROM anvil.project_writer_authority_events WHERE project_id=$1 AND kind='RESERVED' AND lease_id=$2", [qa.projectId, fresh.snapshot.leaseId])).rows[0]; assert.deepEqual([s.clientId, s.controlGeneration], [phone.clientId, 2]); } finally { await admin.end(); }
    await w.ok(m.work(assignment.ref, understood)); assert.equal((await m.finish((await m.exchange()).mission!)).mission, null);
    // PC 브라우저로 되돌려도 PC 연결은 이어지고, 휴대폰의 권한은 연장되지 않는다.
    const back = await confirmed(o, await login(o, 'PC 브라우저')); await moveTo(o, back); assert.equal(await w.refused(), null); assert.deepEqual((await w.poll()).requests, []); assert.equal(code(await m.work(assignment.ref, understood)), 'MISSION_SESSION_ENDED');
  } finally { await qa.close(); }
});

test('시간으로 끝난 이전 로그인도 옮긴 뒤에는 연장하지 못하고, 앱이 직접 기록해도 DB가 거절한다', { timeout: 120_000 }, async () => {
  const o = await open(), { qa, w } = o;
  try {
    const { lease } = await working(o), phone = await confirmed(o, await login(o)), former = qa.own.clientId; await session(o, 0);
    const id = (await qa.pool.query('SELECT id FROM anvil.auth_sessions WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL', [qa.user, former])).rows[0].id;
    const { requests } = await w.poll(); assert.equal(requests.length, 2, '옮기기 전에는 하던 작업을 연장한다'); const observed = { ...requests[0], snapshot: { ...requests[0]!.snapshot, kind: 'OS_OBSERVATION_ACCEPTED' } };
    const direct = async () => { const db = await qa.pool.connect(); try { await db.query('BEGIN'); await db.query("SELECT set_config('anvil.work_extension',$1,true)", [id]); return await db.query('SELECT anvil.writer_authority_connector_write($1,$2::jsonb)', [w.registration.id, JSON.stringify({ events: [observed], head: null })]).then(() => null, e => e.message as string); } finally { await db.query('ROLLBACK'); db.release(); } };
    assert.notEqual(await direct(), 'WRITER_AUTH_REQUIRED', '옮기기 전에는 이 이유로 거절하지 않는다');
    const r = await take(o, phone, false); assert.equal(r.statusCode, 200, r.body); use(o, phone);
    const after = await w.poll(); assert.deepEqual(after.requests, []); assert.equal(after.head.snapshot.expiresAt, lease.snapshot.expiresAt); assert.equal(await direct(), 'WRITER_AUTH_REQUIRED');
  } finally { await qa.close(); }
});

test('여러 임무를 이어서 하던 중에 옮기면 하던 임무까지만 하고 다음으로 넘어가지 않는다', { timeout: 120_000 }, async () => {
  const o = await open(), { qa, w, m } = o, files = ['src/a.ts', 'src/b.ts'];
  try {
    const base = await confirmedAssignment(qa, files), second = (await base.assign(base.nodeId, files[1]!, '다음')).assignment; await m.active(files);
    const steps = []; for (const a of [base.assignment, second]) steps.push({ assignmentRef: a.ref, understandingRef: await m.understood(a.ref) });
    await w.ok(m.run(steps)); const first = (await m.exchange()).mission!; await moveTo(o, await confirmed(o, await login(o)));
    assert.equal((await m.finish(first)).mission, null); assert.deepEqual((await m.runs()).run.end, { step: 1, reason: 'MISSION_SESSION_ENDED' });
  } finally { await qa.close(); }
});

test('다른 사용자에게 넘기는 조건은 그대로이고, 예약·회수 중이거나 알 수 없는 상태는 같은 사용자도 옮기지 못한다', { timeout: 120_000 }, async () => {
  const o = await open(), { qa, w, m } = o, admin = await openAdmin(), ask = async (fn: string) => (await admin.query(`SELECT anvil.${fn}($1) v`, [qa.projectId])).rows[0].v as boolean;
  const both = async () => [await ask('fn15_takeover_execution_present'), await ask('fn15_takeover_blocked')];
  try {
    await w.ok(w.establish(null)); const empty = await w.answer(); assert.deepEqual(await both(), [false, false]);
    await w.ok(w.reserve(empty.ref)); assert.deepEqual(await both(), [true, true], '예약'); const live = await w.answer(); assert.deepEqual(await both(), [true, false], '활성은 같은 사용자만 옮긴다');
    await w.ok(w.revoke(live)); assert.deepEqual(await both(), [true, true], '회수 확인 전');
    const moved = await take(o, await confirmed(o, await login(o))); assert.equal(code(moved), 'CONTROL_TAKEOVER_EXECUTION_PRESENT');
    await w.answer(); assert.deepEqual(await both(), [false, false], '회수 뒤');
    // 권한이 남은 채 알 수 없는 상태는 쓰기 기록 표를 잠시 바꿔 만든다.
    await admin.query('ALTER TABLE anvil.project_writer_authority_heads RENAME TO takeover_original');
    try { await admin.query('CREATE TABLE anvil.project_writer_authority_heads AS SELECT project_id,phase,lease_id FROM anvil.takeover_original WHERE false');
      for (const [lease, blocked] of [[randomUUID(), true], [null, false]] as const) { await admin.query('DELETE FROM anvil.project_writer_authority_heads'); await admin.query("INSERT INTO anvil.project_writer_authority_heads VALUES($1,'UNKNOWN',$2)", [qa.projectId, lease]); assert.deepEqual(await both(), [blocked, blocked], 'UNKNOWN ' + lease); }
    } finally { await admin.query('DROP TABLE IF EXISTS anvil.project_writer_authority_heads'); await admin.query('ALTER TABLE anvil.takeover_original RENAME TO project_writer_authority_heads'); }
    await assert.rejects(qa.pool.query('SELECT anvil.fn15_takeover_blocked($1)', [qa.projectId]), /permission denied for function/);
    const shape = (await admin.query(`SELECT p.proname,p.prosecdef FROM pg_proc p WHERE p.pronamespace='anvil'::regnamespace AND p.proname IN('writer_registration_state','fn15_takeover_blocked','fn15_takeover_execution_present') ORDER BY 1`)).rows; assert.deepEqual(shape.map(r => r.prosecdef), [true, true, false]);
    assert.match((await admin.query(`SELECT prosrc FROM pg_proc WHERE oid='anvil.fn15_handoff_idle(uuid,uuid,uuid,uuid,jsonb)'::regprocedure`)).rows[0].prosrc, /fn15_takeover_execution_present\(p\)/);
  } finally { await admin.end(); await qa.close(); }
});

test('PC 보고와 이어받기가 겹쳐도 둘 다 끝나고, 옮긴 뒤에는 연장 기록이 없다', { timeout: 180_000 }, async () => {
  const o = await open(), { qa, w, m } = o, files = ['src/a.ts', 'src/b.ts'];
  try {
    const base = await confirmedAssignment(qa, files), second = (await base.assign(base.nodeId, files[1]!, '다음')).assignment; await session(o, 240); const lease = await m.active(files); // 겹치는 조회가 실제로 연장을 요청한다.
    const steps = []; for (const a of [base.assignment, second]) steps.push({ assignmentRef: a.ref, understandingRef: await m.understood(a.ref) });
    await session(o, 1800); await w.ok(m.run(steps)); const first = (await m.exchange()).mission!, phone = await confirmed(o, await login(o));
    const h = 'a'.repeat(64), last = { missionRef: first.ref, events: [m.event(1, 'DELIVERED'), m.event(2, 'RECEIVED'), m.evidence(3, { files: (first.snapshot as any).targets.map((path: string) => ({ path, before: null, after: h })) }), m.event(4, 'ANSWERED', { text: '끝', commands: 1, declined: 0, fileChanges: 1 })] };
    const [moved, sent, polled] = await Promise.all([take(o, phone), m.send(last), w.refused()]); assert.equal(moved.statusCode, 200, moved.body); use(o, phone); assert.ok([null, 'WRITER_REQUEST_CONFLICT', 'WRITER_AUTH_REQUIRED'].includes(polled), String(polled));
    if (sent.statusCode !== 200) await m.exchange(last); assert.equal(await w.refused(), null); assert.equal((await qa.app.inject({ method: 'GET', url: url(o), headers: qa.headers })).json().state, 'CURRENT');
    const after = await w.poll(); assert.deepEqual(after.requests, []); assert.equal(after.head.snapshot.expiresAt, lease.snapshot.expiresAt);
    const admin = await openAdmin(); try { assert.equal((await admin.query("SELECT count(*)::int n FROM anvil.project_writer_authority_events e JOIN anvil.control_takeovers t ON t.project_id=e.project_id WHERE e.project_id=$1 AND e.at>t.accepted_at", [qa.projectId])).rows[0].n, 0); } finally { await admin.end(); }
  } finally { await qa.close(); }
});
