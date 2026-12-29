import type { ClientConfig } from 'pg';
/** 이름이 다르면 서로의 설정을 받지 않는다. 개발 도구가 운영 DB를, 운영 서버가 개발 DB를 잡지 못하게 한다. */
export const dbTargets = {
  development: { database: 'anvil_v3_development', application_name: 'anvil-v3-development' },
  production: { database: 'anvil', application_name: 'anvil-v3-production' },
} as const;
/** 운영 앱은 컨테이너에서 돌며 같은 Docker 망의 공용 DB에 이 이름으로 접속한다. */
export const productionDbHost = 'shared-db';
export type DbTarget = keyof typeof dbTargets;
/** 정하지 않으면 개발이다. */
export function readDbTarget(env: Record<string, string | undefined>): DbTarget {
  const value = env.ANVIL_DATABASE_TARGET;
  if (value === undefined || value === 'development') return 'development';
  if (value === 'production') return 'production';
  throw Error('DB_TARGET_INVALID');
}
export function validateDevelopmentDbConfig(value: unknown, role: 'app' | 'migrator'): ClientConfig { return validateDbConfig(value, role, 'development'); }
export function validateDbConfig(value: unknown, role: 'app' | 'migrator', target: DbTarget): ClientConfig {
  const names = dbTargets[target];
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('DB_TARGET_INVALID');
  const input = value as Record<string, unknown>;
  const user = role === 'app' ? 'anvil_v3_app' : 'anvil_v3_migrator';
  const fields = ['host', 'port', 'database', 'user', 'password', 'application_name', 'connectionTimeoutMillis'];
  if (Object.keys(input).some(key => !fields.includes(key))
    || !(input.host === '127.0.0.1' || target === 'production' && role === 'app' && input.host === productionDbHost) || !Number.isInteger(input.port) || (input.port as number) < 1 || (input.port as number) > 65535 || input.database !== names.database
    || input.user !== user
    || typeof input.password !== 'string' || !/^[0-9a-f]{64}$/.test(input.password)
    || input.application_name !== names.application_name || input.connectionTimeoutMillis !== 5000) throw Error('DB_TARGET_INVALID');
  return { host: input.host as string, port: input.port as number, database: names.database, user, password: input.password,
    application_name: names.application_name, connectionTimeoutMillis: input.connectionTimeoutMillis };
}
