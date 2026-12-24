import { developmentOrigin, readServerOrigin } from '../../contracts/server-origin.ts';

export interface ServerConfig {
  host: '127.0.0.1';
  port: 3830;
  /** 브라우저와 PC가 쓰는 주소. 로그인 설정의 주소와 같아야 한다. */
  origin: string;
  tlsKey: string;
  tlsCert: string;
  /** 서버 인증서를 발급한 기관. 공인 인증서면 정하지 않는다. */
  tlsCa: string | undefined;
  dbConfig: string;
}

export function readConfig(env: Record<string, string | undefined>): ServerConfig {
  const { ANVIL_TLS_KEY: tlsKey, ANVIL_TLS_CERT: tlsCert, ANVIL_DB_CONFIG: dbConfig } = env;
  if (!tlsKey?.trim() || !tlsCert?.trim() || !dbConfig?.trim()
    || (env.ANVIL_PORT !== undefined && env.ANVIL_PORT !== '3830')
    || (env.ANVIL_HOST !== undefined && env.ANVIL_HOST !== '127.0.0.1')) {
    throw new Error('CONFIG_INVALID: HTTPS·DB 보호 참조·공통 포트를 확인하세요');
  }
  let origin: string;
  try { origin = readServerOrigin(env.ANVIL_ORIGIN ?? developmentOrigin); } catch { throw new Error('CONFIG_INVALID: 서버 주소를 확인하세요'); }
  return { host: '127.0.0.1', port: 3830, origin, tlsKey, tlsCert, tlsCa: env.ANVIL_TLS_CA, dbConfig };
}
