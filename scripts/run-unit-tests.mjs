// 단위시험을 동시에 몇 개만 돌려 서버 부하로 결과가 흔들리지 않게 한다.
// 사용: node scripts/run-unit-tests.mjs <결과폴더> <시험파일…>   (JOBS=동시 실행 수, TMO=조각별 제한 초)
// 아주 느린 파일은 최상위 시험마다 나눠 돌린다. 이름으로 고르지 못한 시험은 '나머지' 조각이 돌리므로 빠지는 시험이 없다.
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const SPLIT = new Set(['tests/unit/FN09/execution-start-origin-routes.test.ts', 'tests/unit/FN08/normal-initial-execution.test.ts', 'tests/unit/FN06/native-preparation-store.test.ts']);
const [out, ...files] = process.argv.slice(2);
if (!out || !files.length) { console.error('사용: node scripts/run-unit-tests.mjs <결과폴더> <시험파일…>'); process.exit(2); }
const jobs = Number(process.env.JOBS) || Math.max(1, Math.floor(availableParallelism() / 2)), limit = (Number(process.env.TMO) || 300) * 1000;
mkdirSync(out, { recursive: true });

const pattern = name => '/^' + name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '$/';
const work = files.flatMap(file => {
  const base = file.replace(/^tests\//, '').replaceAll('/', '_');
  if (!SPLIT.has(file)) return [{ file, id: base, args: [] }];
  const names = [...new Set([...readFileSync(file, 'utf8').matchAll(/^test\((['"`])((?:\\.|(?!\1).)*)\1/gm)].map(match => match[2]).filter(name => !/[\\$]/.test(name)))];
  return [...names.map((name, n) => ({ file, id: `${base}.${n + 1}`, args: ['--test-name-pattern', pattern(name)], must: true })),
    { file, id: base + '.rest', args: names.flatMap(name => ['--test-skip-pattern', pattern(name)]) }];
});

const totals = new Map(files.map(file => [file, { pass: 0, fail: 0, skip: 0, ms: 0, bad: [] }]));
async function run(item) {
  const started = performance.now();
  const { code, text } = await new Promise(resolve => {
    const child = spawn(process.execPath, ['--experimental-test-module-mocks', '--test', '--test-reporter=tap', ...item.args, item.file], { timeout: limit });
    let text = '';
    child.stdout.on('data', data => { text += data; }); child.stderr.on('data', data => { text += data; });
    child.on('close', (code, signal) => resolve({ code: signal ? '시간 초과' : code, text }));
  });
  writeFileSync(`${out}/${item.id}.tap`, text);
  const count = key => Number(text.match(new RegExp(`^# ${key} (\\d+)$`, 'm'))?.[1] ?? 0), total = totals.get(item.file);
  total.pass += count('pass'); total.fail += count('fail') + count('cancelled'); total.skip += count('skipped'); total.ms += performance.now() - started;
  if (code !== 0) total.bad.push(`${item.id}: ${code}`);
  else if (item.must && count('pass') + count('skipped') === 0) total.bad.push(`${item.id}: 고른 시험이 실행되지 않음`);
}
const queue = [...work];
await Promise.all(Array.from({ length: jobs }, async () => { for (let item; (item = queue.shift());) await run(item); }));
let failed = 0;
for (const [file, total] of totals) {
  if (total.bad.length) failed++;
  console.log(`${total.bad.length ? 'FAIL' : 'PASS'} ${file} pass ${total.pass} fail ${total.fail} skip ${total.skip} ${Math.round(total.ms / 1000)}s${total.bad.length ? ' — ' + total.bad.join(', ') : ''}`);
}
console.log(`파일 ${totals.size}개 중 실패 ${failed}개`);
process.exit(failed ? 1 : 0);
