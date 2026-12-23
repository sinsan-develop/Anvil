import { readFile } from 'node:fs/promises';
import { readWriterRuntimeV1, type WriterRuntimeV1 } from '../../contracts/runtime/writer-connector-v1.ts';

/**
 * 실제 Agent 실행 부품은 보호 설정 파일로만 켠다. 설정이 없으면 언제나 꺼져 있다.
 * 켜려면 확인을 마친 실행 정보(버전·파일 해시·격리 방식)를 함께 적어야 한다. 없으면 일부만 켜진 채 돌지 않도록 시작을 거절한다.
 * 켜지는 것은 PC 연결과 쓰기 권한 기록까지다. Agent에게 일을 시키는 부품은 아직 없다.
 */
export async function checkExecutionParts(env: NodeJS.ProcessEnv): Promise<'OFF' | { runtime: WriterRuntimeV1 }> {
  const path = env.ANVIL_EXECUTION_CONFIG;
  if (path === undefined) return 'OFF';
  let value: unknown;
  try { value = JSON.parse(await readFile(path, 'utf8')); } catch { throw Error('EXECUTION_CONFIG_INVALID'); }
  if (typeof value !== 'object' || value === null || !['enabled,schemaVersion', 'enabled,runtime,schemaVersion'].includes(Object.keys(value).sort().join())) throw Error('EXECUTION_CONFIG_INVALID');
  const { schemaVersion, enabled, runtime } = value as { schemaVersion: unknown; enabled: unknown; runtime?: unknown };
  if (schemaVersion !== 1 || typeof enabled !== 'boolean') throw Error('EXECUTION_CONFIG_INVALID');
  let checked: WriterRuntimeV1 | undefined;
  if (runtime !== undefined) try { checked = readWriterRuntimeV1(runtime); } catch { throw Error('EXECUTION_CONFIG_INVALID'); }
  if (!enabled) return 'OFF';
  if (!checked) throw Error('EXECUTION_PARTS_NOT_READY');
  return { runtime: checked };
}
