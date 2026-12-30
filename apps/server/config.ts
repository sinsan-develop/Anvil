import { BlockList, isIPv4 } from 'node:net';
import { developmentOrigin, readServerOrigin } from '../../contracts/server-origin.ts';

export interface ServerConfig {
  /** 127.0.0.1, 또는 중계 서버를 정했을 때만 이 컴퓨터의 내부망 주소. */
  host: string;
  port: 3830;
  /** 브라우저와 PC가 쓰는 주소. 로그인 설정의 주소와 같아야 한다. */
  origin: string;
  /** 둘 다 null이면 http로 듣는다. 앞에 둔 중계 서버가 https를 맡을 때만 그렇게 한다. */
  tlsKey: string | null;
  tlsCert: string | null;
  /** 서버 인증서를 발급한 기관. 공인 인증서면 정하지 않는다. */
  tlsCa: string | undefined;
  dbConfig: string;
  /** 앞에 둔 중계 서버(Nginx Proxy Manager 등)인지 확인한다. 바로 앞에서 접속한 상대만 보므로 접속자가 지어낸 주소는 믿지 않는다. */
  proxy: ((address: string, hop: number) => boolean) | null;
}

const privateNetwork = new BlockList();
for (const [address, prefix] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) privateNetwork.addSubnet(address, prefix);

function readProxy(value: string | undefined, host: string): ServerConfig['proxy'] {
  if (value === undefined) return null;
  const [address = '', prefix = '32', ...rest] = value.split('/');
  if (rest.length || !isIPv4(address) || !/^(1[6-9]|2\d|3[0-2])$/.test(prefix) || !(address === '127.0.0.1' || privateNetwork.check(address))) throw new Error('CONFIG_INVALID: 중계 서버 주소를 확인하세요');
  const trusted = new BlockList();
  trusted.addSubnet(address, Number(prefix));
  // 내부망에서 들을 때 같은 주소로 오는 것은 이 컴퓨터의 다른 프로그램이다.
  return (from, hop) => hop === 0 && isIPv4(from) && trusted.check(from) && (from !== host || host === '127.0.0.1');
}

export function readConfig(env: Record<string, string | undefined>): ServerConfig {
  const { ANVIL_TLS_KEY: tlsKey, ANVIL_TLS_CERT: tlsCert, ANVIL_DB_CONFIG: dbConfig, ANVIL_HOST: host = '127.0.0.1' } = env;
  const proxy = readProxy(env.ANVIL_PROXY, host);
  // 하나만 적거나 비워 둔 것은 실수로 보고 http로 바꾸지 않는다.
  const plain = proxy !== null && tlsKey === undefined && tlsCert === undefined;
  if ((!plain && (!tlsKey?.trim() || !tlsCert?.trim())) || !dbConfig?.trim()
    || (env.ANVIL_PORT !== undefined && env.ANVIL_PORT !== '3830')
    || (host !== '127.0.0.1' && !(proxy && isIPv4(host) && privateNetwork.check(host)))) {
    throw new Error('CONFIG_INVALID: HTTPS·DB 보호 참조·공통 포트를 확인하세요');
  }
  let origin: string;
  try { origin = readServerOrigin(env.ANVIL_ORIGIN ?? developmentOrigin); } catch { throw new Error('CONFIG_INVALID: 서버 주소를 확인하세요'); }
  // 중계 서버는 포트를 뺀 이름만 넘긴다. 포트가 있으면 모든 요청이 주소 불일치로 거절된다.
  if (proxy && new URL(origin).port) throw new Error('CONFIG_INVALID: 중계 서버를 쓰는 주소에는 포트를 적지 않습니다');
  return { host, port: 3830, origin, tlsKey: tlsKey ?? null, tlsCert: tlsCert ?? null, tlsCa: env.ANVIL_TLS_CA, dbConfig, proxy };
}
