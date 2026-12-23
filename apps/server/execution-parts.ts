import { readFile } from 'node:fs/promises';

/**
 * 실제 Agent 실행 부품은 보호 설정 파일로만 켠다. 설정이 없으면 언제나 꺼져 있다.
 * 아직 확인된 부품이 없으므로 켜기를 요청하면 일부만 켜진 채 돌지 않도록 시작을 거절한다.
 */
export async function checkExecutionParts(env: NodeJS.ProcessEnv): Promise<'OFF'> {
  const path = env.ANVIL_EXECUTION_CONFIG;
  if (path === undefined) return 'OFF';
  let value: unknown;
  try { value = JSON.parse(await readFile(path, 'utf8')); } catch { throw Error('EXECUTION_CONFIG_INVALID'); }
  if (typeof value !== 'object' || value === null || Object.keys(value).sort().join() !== 'enabled,schemaVersion') throw Error('EXECUTION_CONFIG_INVALID');
  const { schemaVersion, enabled } = value as { schemaVersion: unknown; enabled: unknown };
  if (schemaVersion !== 1 || typeof enabled !== 'boolean') throw Error('EXECUTION_CONFIG_INVALID');
  if (enabled) throw Error('EXECUTION_PARTS_NOT_READY');
  return 'OFF';
}
