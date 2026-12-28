import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkExecutionParts } from '../../../apps/server/execution-parts.ts';

test('실행 부품은 설정이 없거나 꺼져 있으면 켜지지 않고, 실행 정보가 없거나 잘못되면 켜기를 거절한다', async () => {
  const root = await mkdtemp(join(tmpdir(), 'anvil-execution-parts-')), path = join(root, 'execution.json');
  const check = async (text: string) => { await writeFile(path, text); return checkExecutionParts({ ANVIL_EXECUTION_CONFIG: path }); };
  try {
    assert.equal(await checkExecutionParts({}), 'OFF'); assert.equal(await check('{"schemaVersion":1,"enabled":false}'), 'OFF');
    await assert.rejects(check('{"schemaVersion":1,"enabled":true}'), /^Error: EXECUTION_PARTS_NOT_READY$/);
    const runtime = { agent: 'CODEX', version: '0.172.0', executableSha256: 'a'.repeat(64), helperSourceSha256: 'b'.repeat(64), isolation: 'WINDOWS_MXC' }, on = (value: unknown, enabled = true) => check(JSON.stringify({ schemaVersion: 1, enabled, runtime: value }));
    assert.deepEqual(await on(runtime), { runtime }); assert.equal(await on(runtime, false), 'OFF');
    for (const bad of [null, {}, { ...runtime, version: 'latest' }, { ...runtime, isolation: 'NONE' }, { ...runtime, extra: 1 }]) for (const enabled of [true, false]) await assert.rejects(on(bad, enabled), /^Error: EXECUTION_CONFIG_INVALID$/);
    for (const bad of ['', '[]', 'null', '{}', '{"enabled":false}', '{"schemaVersion":2,"enabled":false}', '{"schemaVersion":1,"enabled":"false"}', '{"schemaVersion":1,"enabled":false,"extra":1}']) await assert.rejects(check(bad), /^Error: EXECUTION_CONFIG_INVALID$/, bad);
    await assert.rejects(checkExecutionParts({ ANVIL_EXECUTION_CONFIG: '' }), /EXECUTION_CONFIG_INVALID/);
    await assert.rejects(checkExecutionParts({ ANVIL_EXECUTION_CONFIG: join(root, 'none.json') }), /EXECUTION_CONFIG_INVALID/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('개발 서버는 DB 연결과 앱을 만들기 전에 실행 부품 설정을 확인한다', async () => {
  const source = await readFile('apps/server/main.ts', 'utf8'), at = (text: string) => { const n = source.indexOf(text); assert.ok(n > 0, text); return n; };
  assert.ok(at('await checkExecutionParts(env)') < at('new Pool(')); assert.ok(at('await checkExecutionParts(env)') < at('app = buildApp('));
});
