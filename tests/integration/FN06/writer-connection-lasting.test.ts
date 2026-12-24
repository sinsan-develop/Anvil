import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { simulateControl, simulateMembershipRevoked } from '../support/disposable-db.ts';

type Journey = Awaited<ReturnType<typeof openWriterQa>>;
const policy = async (w: Journey, change: (rules: any[]) => any[]) => { const { policy } = await w.qa.read('permission-policy'); await w.qa.save('savePermissionPolicy', { rules: change(policy.rules), reason: '규칙 바꿈', reviewRefs: [] }, { targetId: policy.ref.id, expectedVersion: policy.ref.version }); };
const rule = (w: Journey, ruleId: string, operations: string[], disposition: string) => ({ ruleId, subjectRef: { kind: 'HUMAN', userId: w.qa.user }, operations, targetScopes: [{ kind: 'PROJECT', projectId: w.qa.projectId }], disposition, limitPolicyRef: null, expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
const session = (w: Journey, set: string) => w.qa.pool.query(`UPDATE anvil.auth_sessions SET ${set} WHERE user_id=$1 AND revoked_at IS NULL`, [w.qa.user]);

test('로그인이 끝나거나 관련 없는 정책이 바뀌어도 PC 연결은 유지되고, 다시 로그인해 회수와 새 예약을 한다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref)); const active = await w.answer(); assert.equal(active.snapshot.phase, 'ACTIVE');
    await policy(w, rules => [...rules, rule(w, 'OTHER', ['requestApproval'], 'AUTO')]); assert.equal(await w.refused(), null, '관련 없는 정책 변경');
    await session(w, "idle_expires_at=clock_timestamp()-interval '1 second'"); assert.equal(await w.refused(), null, '30분 미사용');
    await w.relogin(); await session(w, "created_at=clock_timestamp()-interval '13 hours',absolute_expires_at=clock_timestamp()-interval '1 second'"); assert.equal(await w.refused(), null, '12시간 경과');
    await w.relogin(); await qa.access.logout(qa.own.token, qa.own.csrfToken); assert.equal(await w.refused(), null, '로그아웃');
    // 로그인이 끝난 활성 권한은 연장하지 않는다. 오류 대신 지금 상태만 돌려준다.
    const read = await w.poll(); assert.deepEqual(read.head, active); assert.deepEqual(read.requests, []);
    await w.relogin(); await w.ok(w.revoke(active)); const reclaimed = await w.answer(); assert.equal(reclaimed.snapshot.phase, 'RECLAIMED_AT');
    await w.ok(w.reserve(reclaimed.ref)); assert.equal((await w.answer()).snapshot.phase, 'ACTIVE');
  } finally { await qa.close(); }
});

test('연장할 차례에 로그인이 끝났거나 권한이 없으면 기록을 만들지 않고 지금 상태만 돌려준다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref)); await session(w, "idle_expires_at=clock_timestamp()+interval '240 seconds'");
    const active = await w.answer(); assert.ok(Date.parse(active.snapshot.expiresAt) - Date.now() < 300_000);
    await qa.access.logout(qa.own.token, qa.own.csrfToken); assert.deepEqual(await w.poll().then(v => [v.head, v.requests]), [active, []]);
    // 다시 로그인해도 예약한 로그인은 끝났으므로 늘리지 않는다.
    await w.relogin(); assert.deepEqual(await w.poll().then(v => [v.head, v.requests]), [active, []]);
  } finally { await qa.close(); }
});

test('해제, 비밀번호 변경, 사용자·기기 정지는 연결을 끝내고, 거절 규칙과 작업 권한 상실은 풀릴 때까지 멈춘다', async () => {
  const w = await openWriterQa(), { qa } = w, admin = await openAdmin();
  const stops = async (name: string, code: string, on: string, off: string) => { await admin.query(on, [name.startsWith('기기') ? qa.own.clientId : qa.user]); assert.equal(await w.refused(), code, name); await admin.query(off, [name.startsWith('기기') ? qa.own.clientId : qa.user]); };
  try {
    await w.ok(w.establish(null)); const { requests } = await w.poll(), report = async () => (await w.post('writer-observations', w.observation(requests[0]!))).json().code;
    await stops('비밀번호 변경', 'WRITER_REGISTRATION_CONFLICT', 'UPDATE anvil.users SET credential_generation=credential_generation+1 WHERE id=$1', 'UPDATE anvil.users SET credential_generation=credential_generation-1 WHERE id=$1');
    await stops('사용자 정지', 'WRITER_REGISTRATION_CONFLICT', "UPDATE anvil.users SET status='REVOKED' WHERE id=$1", "UPDATE anvil.users SET status='ACTIVE' WHERE id=$1");
    await stops('기기 정지', 'WRITER_REGISTRATION_CONFLICT', 'UPDATE anvil.clients SET revoked_at=clock_timestamp() WHERE id=$1', 'UPDATE anvil.clients SET revoked_at=NULL WHERE id=$1');
    const back = await simulateControl(admin, qa.projectId, { revoked: true }); assert.equal(await w.refused(), 'WRITER_REGISTRATION_PAUSED'); assert.equal(await report(), 'WRITER_REGISTRATION_CONFLICT'); await back(); assert.equal(await w.refused(), null);
    await policy(w, rules => [...rules, rule(w, 'NO', ['registerConnector'], 'DENY')]); assert.equal(await w.refused(), 'WRITER_REGISTRATION_PAUSED');
    await policy(w, rules => rules.filter(r => r.ruleId !== 'NO')); assert.equal(await w.refused(), null);
    // 서명이 다르면 멈춘 이유도 알려 주지 않는다.
    await policy(w, rules => rules.map(r => ({ ...r, operations: r.operations.filter((op: string) => op !== 'registerConnector') }))); assert.equal(await w.refused(), 'WRITER_REGISTRATION_PAUSED');
    assert.equal((await w.post('writer-requests', { request: w.readRequest(), signature: 'A'.repeat(86) })).json().code, 'WRITER_REGISTRATION_CONFLICT');
    await policy(w, rules => rules.map(r => ({ ...r, operations: [...r.operations, 'registerConnector'] }))); await w.disconnect(); assert.equal(await w.refused(), 'WRITER_REGISTRATION_REVOKED'); assert.equal(await report(), 'WRITER_REGISTRATION_CONFLICT');
    await simulateMembershipRevoked(admin, qa.projectId, qa.user);
  } finally { await admin.end(); await qa.close(); }
});

test('새 확인 함수는 앱 역할이 실행하고, 쓰기 기록 표와 다른 등록 확인은 그대로 막혀 있다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    const state = async () => (await qa.pool.query('SELECT anvil.writer_registration_state($1) s,anvil.connector_basis_current($1,false) old', [w.registration.id])).rows[0];
    assert.deepEqual(await state(), { s: 'TRUSTED', old: true }); await qa.access.logout(qa.own.token, qa.own.csrfToken); assert.deepEqual(await state(), { s: 'TRUSTED', old: false });
    for (const table of ['project_writer_authority_heads', 'project_writer_authority_events']) await assert.rejects(qa.pool.query('SELECT 1 FROM anvil.' + table), { code: '42501' });
    for (const f of ['writer_access_registration($1)', 'writer_access_state($1)']) await assert.rejects(qa.pool.query('SELECT anvil.' + f, [w.registration.id]), { code: '42501' });
  } finally { await qa.close(); }
});
