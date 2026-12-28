const missingObject = new Set(['42883', '42P01', '42703']);
const refusal = /^[A-Z][A-Z0-9_]+$/;

/**
 * 승인 거절이 아니라 시스템 권한·구성 문제로 검사하지 못한 DB 오류인지 가린다.
 * 제품의 의도한 거절도 42501을 쓰지만 문구가 언제나 대문자 이름이다. 실제 권한 누락은 PostgreSQL의 문장으로 온다.
 */
export function authorizationCheckFailure(error: unknown): { check: string | null } | null {
  if (!(error instanceof Error)) return null;
  const { code, where } = error as { code?: unknown; where?: unknown };
  if (typeof code !== 'string' || !(missingObject.has(code) || code === '42501' && !refusal.test(error.message))) return null;
  return { check: typeof where === 'string' ? /function (?:anvil\.)?([a-z0-9_]+)\(/.exec(where)?.[1] ?? null : null };
}

/** SQL·값·사용자 정보 없이 요청 번호와 검사 이름만 남긴다. */
export function reportAuthorizationCheckFailure(requestId: string, failure: { check: string | null }) {
  console.error('ANVIL_AUTHORIZATION_CHECK_FAILED ' + JSON.stringify({ requestId, check: failure.check }));
}
