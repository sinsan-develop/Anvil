import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../../../apps/web/src/api/errors.ts';
import { openSessionChannel, resolveChangedSession } from '../../../apps/web/src/shell/session-sync.ts';
import { waitLimit } from '../../support/wait-limit.ts';

// 결함 검출 대상: 한 탭의 재인증으로 바뀐 CSRF 값을 다른 탭이 몰라 저장이 CSRF_INVALID로 막히는 경우.
const user = (id: string) => ({ id, displayName: '합성 사용자' });
const before = { user: user('u1'), clientId: 'c1', csrfToken: 'a'.repeat(43) };

test('같은 사용자의 새 세션은 새 CSRF 값으로 바꾼다', async () => {
  const after = { ...before, csrfToken: 'b'.repeat(43) };
  assert.deepEqual(await resolveChangedSession(before, async () => after), { kind: 'ADOPT', session: after });
});
test('바뀐 것이 없으면 화면 상태를 건드리지 않는다', async () => {
  assert.deepEqual(await resolveChangedSession(before, async () => ({ ...before })), { kind: 'KEEP' });
});
test('다른 사용자로 바뀌었거나 로그인이 끝났으면 이 탭의 로그인을 닫는다', async () => {
  assert.deepEqual(await resolveChangedSession(before, async () => ({ ...before, user: user('u2') })), { kind: 'LOST' });
  assert.deepEqual(await resolveChangedSession(before, async () => { throw new ApiError('AUTH_REQUIRED', 401); }), { kind: 'LOST' });
});
test('로그인 화면의 탭은 다른 탭의 로그인을 이어받는다', async () => {
  assert.deepEqual(await resolveChangedSession(null, async () => before), { kind: 'ADOPT', session: before });
});
test('조회가 실패하면 현재 로그인과 입력을 유지한다', async () => {
  assert.deepEqual(await resolveChangedSession(before, async () => { throw new ApiError('CONNECTION_LOST'); }), { kind: 'KEEP' });
});
test('신호는 다른 탭에만 가고 세션 값은 담지 않으며 닫은 뒤에는 받지 않는다', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { BroadcastChannel } });
  const observer = new BroadcastChannel('anvil-session'), seen: unknown[] = [], calls = { first: 0, second: 0 };
  observer.onmessage = event => { seen.push((event as MessageEvent).data); };
  const first = openSessionChannel(() => { calls.first++; }), second = openSessionChannel(() => { calls.second++; });
  const settle = () => new Promise(done => setTimeout(done, 50));
  try {
    first.announce();
    for (const within = waitLimit(); within() && !(seen.length && calls.second);) await new Promise(done => setTimeout(done, 5));
    await settle();
    assert.deepEqual(seen, ['CHANGED']); assert.deepEqual(calls, { first: 0, second: 1 });
    second.close(); first.announce(); await settle();
    assert.deepEqual(calls, { first: 0, second: 1 });
  } finally {
    first.close(); second.close(); observer.close();
    if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('탭 간 통로가 없는 브라우저에서도 화면은 동작한다', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  try { const channel = openSessionChannel(() => assert.fail()); channel.announce(); channel.close(); }
  finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); }
});
