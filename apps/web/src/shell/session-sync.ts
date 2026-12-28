import { ApiError } from '../api/errors.ts';

interface SessionIdentity { user: { id: string }; clientId: string; csrfToken: string }
export type SessionResolution<S> = { kind: 'KEEP' } | { kind: 'LOST' } | { kind: 'ADOPT'; session: S };

/**
 * 로그인 쿠키는 탭끼리 공유하지만 CSRF 값은 탭 메모리에 있다. 한 탭의 로그인·재인증이 쿠키를 바꾸면 다른 탭에 알린다.
 * 신호에는 세션 값을 담지 않으며 받은 탭이 서버에서 자기 세션을 다시 읽는다. 보낸 탭은 자기 신호를 받지 않는다.
 */
export function openSessionChannel(onChanged: () => void): { announce(): void; close(): void } {
  if (typeof window.BroadcastChannel !== 'function') return { announce() {}, close() {} };
  const channel = new window.BroadcastChannel('anvil-session');
  channel.onmessage = () => onChanged();
  return { announce() { channel.postMessage('CHANGED'); }, close() { channel.close(); } };
}

export async function resolveChangedSession<S extends SessionIdentity>(current: S | null, read: () => Promise<S>): Promise<SessionResolution<S>> {
  let next: S;
  try { next = await read(); }
  catch (cause: unknown) { return { kind: current && cause instanceof ApiError && cause.status === 401 ? 'LOST' : 'KEEP' }; }
  if (!current) return { kind: 'ADOPT', session: next };
  // 입력 중인 화면을 다른 사용자의 로그인으로 조용히 바꾸지 않는다.
  if (next.user.id !== current.user.id) return { kind: 'LOST' };
  return next.clientId === current.clientId && next.csrfToken === current.csrfToken ? { kind: 'KEEP' } : { kind: 'ADOPT', session: next };
}
