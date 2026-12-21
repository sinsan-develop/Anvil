import test from 'node:test';
import {createRequire} from 'node:module';

/** apps/desktop은 의존성을 따로 설치한다. 설치하지 않은 환경에서는 실행 파일 검사 시험을 이유와 함께 건너뛴다. */
const installed = (() => {
  try { createRequire(new URL('../../apps/desktop/package.json', import.meta.url)).resolve('pe-library'); return true; }
  catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') return false; throw cause; }
})();
export const desktopTest: typeof test = installed ? test
  : ((name: string) => test(name, { skip: 'apps/desktop 의존성 미설치(pe-library 필요)' }, () => {})) as unknown as typeof test;
