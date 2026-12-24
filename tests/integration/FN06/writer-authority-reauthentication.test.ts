import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWriterQa } from '../support/writer-journey.ts';

test('등록 뒤 재인증해도 같은 PC로 연장·회수가 되고, 옛 로그인 값과 로그아웃한 등록은 거절된다', async () => {
  const w = await openWriterQa(), { qa } = w, old = { ...qa.headers }, address = `/api/v1/projects/${qa.projectId}`;
  const sessions = async () => (await qa.pool.query('SELECT id,revoked_at FROM anvil.auth_sessions WHERE user_id=$1 ORDER BY created_at', [qa.user])).rows;
  try {
    await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref));
    // 활성 기한이 로그인 기한(240초)에서 잘리게 해, 재인증 뒤 바로 연장 차례가 오게 한다.
    await qa.pool.query("UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()+interval '240 seconds' WHERE user_id=$1 AND revoked_at IS NULL", [qa.user]);
    const active = await w.answer(), before = await sessions(); assert.equal(active.snapshot.phase, 'ACTIVE');
    // 5분이 지난 것과 같은 상태에서는 회수에 재인증이 필요하다.
    await qa.pool.query('UPDATE anvil.auth_sessions SET reauth_until=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL', [qa.user]);
    assert.equal((await w.revoke(active)).json().code, 'REAUTHENTICATION_REQUIRED');
    const next = await qa.access.reauthenticate(qa.own.token, qa.own.csrfToken, qa.password, qa.loginName);
    assert.deepEqual(await sessions(), before);
    Object.assign(qa.headers, { cookie: '__Host-anvil.sid=' + next.token, 'x-anvil-csrf': next.csrfToken });
    for (const [headers, status] of [[old, 401], [{ ...old, cookie: qa.headers.cookie }, 403]] as const) assert.equal((await qa.app.inject({ method: 'POST', url: address + '/commands', headers, payload: qa.command('savePermissionPolicy', {}) })).statusCode, status);
    const { requests } = await w.poll(); assert.deepEqual(requests.map(r => r.snapshot.payload.stage), ['EXTEND', 'EXTEND']);
    const extended = await w.answer(); assert.equal(extended.snapshot.phase, 'ACTIVE');
    await w.ok(w.revoke(extended)); assert.equal((await w.answer()).snapshot.phase, 'RECLAIMED_AT');
    await qa.access.logout(next.token, next.csrfToken); const request = w.readRequest(), { writerRequestReadBytes } = await import('../../../contracts/runtime/writer-connector-v1.ts');
    assert.equal((await w.post('writer-requests', { request, signature: w.signed(writerRequestReadBytes(request)) })).json().code, 'WRITER_REGISTRATION_CONFLICT');
  } finally { await qa.close(); }
});
