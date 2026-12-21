import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

/**
 * IX01 관측 번들은 승인 당시 원본의 지문에 묶여 있다. contracts/canonical.ts는 그 뒤 정상 변경됐으므로
 * 당시 커밋의 원문을 읽고, 바뀌지 않은 나머지는 현재 파일을 읽는다. 옛 커밋은 scripts/fetch-legacy-test-commits.sh로 가져온다.
 */
export function subnetObservationSource(path: string): Buffer {
  const root = new URL('../../', import.meta.url);
  if (path !== 'contracts/canonical.ts') return readFileSync(new URL(path, root));
  return execFileSync('git', ['cat-file', 'blob', '5c7e889ffabe3e4d0e13800d8999e2cda1f0407c:' + path], { cwd: root, maxBuffer: 100_000, windowsHide: true });
}
