import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError } from '../../../apps/web/src/api/errors.ts';
import { FailureLine } from '../../../apps/web/src/shell/FailureLine.ts';

test('시스템 점검이 필요한 실패는 거절과 다른 문구와 색으로 보여 준다', () => {
  assert.match(new ApiError('AUTHORIZATION_CHECK_FAILED', 503).message, /승인이 거절된 것이 아닙니다/);
  const render = (code: string) => renderToStaticMarkup(createElement(FailureLine, { code }, ' · 원 명령 보존'));
  assert.equal(render('APPROVAL_REQUIRED'), '<p role="alert">APPROVAL_REQUIRED · 원 명령 보존</p>');
  assert.match(render('AUTHORIZATION_CHECK_FAILED'), /^<p role="alert" class="system-check">시스템 점검 필요 · 승인이 거절된 것이 아닙니다\..*\(AUTHORIZATION_CHECK_FAILED\) · 원 명령 보존<\/p>$/);
});
