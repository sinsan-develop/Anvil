import { createElement as h, type ReactNode } from 'react';
import { ApiError } from '../api/errors.ts';

/** 실패 코드를 보여 준다. 시스템 권한 오류는 승인 거절로 읽히지 않도록 문구와 색을 구분한다. */
export function FailureLine({ code, children }: { code: string; children?: ReactNode }) {
  if (code !== 'AUTHORIZATION_CHECK_FAILED') return h('p', { role: 'alert' }, code, children);
  return h('p', { role: 'alert', className: 'system-check' }, `시스템 점검 필요 · ${new ApiError(code).message} (${code})`, children);
}
