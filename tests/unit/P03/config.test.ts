import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../../../apps/server/app.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { readConfig } from '../../../apps/server/config.ts';

test('TLS 파일이나 보호된 DB 참조가 없으면 시작하지 않는다', () => {
  assert.throws(() => readConfig({}), /CONFIG_INVALID/);
});

test('서버 주소는 설정으로 바꾸고, 정하지 않으면 개발 주소를 쓴다', () => {
  const valid = { ANVIL_TLS_KEY: 'key.pem', ANVIL_TLS_CERT: 'cert.pem', ANVIL_DB_CONFIG: 'db.json' };
  assert.equal(readConfig(valid).origin, 'https://localhost:3830');
  assert.equal(readConfig({ ...valid, ANVIL_ORIGIN: 'https://anvil.example' }).origin, 'https://anvil.example');
  for (const bad of ['', 'http://anvil.example', 'https://anvil.example/', 'https://u:p@anvil.example', 'https://anvil.example?x']) assert.throws(() => readConfig({ ...valid, ANVIL_ORIGIN: bad }), /CONFIG_INVALID/);
});

test('공통 3830 외 임의 포트와 외부 바인딩을 거절한다', () => {
  const valid = { ANVIL_TLS_KEY: 'key.pem', ANVIL_TLS_CERT: 'cert.pem', ANVIL_DB_CONFIG: 'db.json' };
  assert.throws(() => readConfig({ ...valid, ANVIL_PORT: '3770' }), /CONFIG_INVALID/);
  assert.throws(() => readConfig({ ...valid, ANVIL_HOST: '0.0.0.0' }), /CONFIG_INVALID/);
  assert.equal(readConfig(valid).port, 3830);
  assert.equal(readConfig(valid).host, '127.0.0.1');
});

test('중계 서버를 정했을 때만 이 컴퓨터의 내부망 주소에서 듣는다', () => {
  const valid = { ANVIL_TLS_KEY: 'key.pem', ANVIL_TLS_CERT: 'cert.pem', ANVIL_DB_CONFIG: 'db.json' };
  assert.equal(readConfig(valid).proxy, null);
  const domain = { ...valid, ANVIL_ORIGIN: 'https://anvil.example' };
  assert.equal(readConfig({ ...domain, ANVIL_HOST: '172.18.0.1', ANVIL_PROXY: '172.18.0.0/16' }).host, '172.18.0.1');
  assert.equal(readConfig({ ...domain, ANVIL_PROXY: '127.0.0.1' }).host, '127.0.0.1');
  // 중계 서버는 포트를 뺀 이름만 넘긴다. 포트가 있는 주소로는 모든 요청이 거절된다.
  assert.throws(() => readConfig({ ...valid, ANVIL_ORIGIN: 'https://anvil.example:8443', ANVIL_PROXY: '127.0.0.1' }), /CONFIG_INVALID/);
  assert.throws(() => readConfig({ ...domain, ANVIL_HOST: '172.18.0.1' }), /CONFIG_INVALID/);
  for (const host of ['', '0.0.0.0', '8.8.8.8', '172.32.0.1', 'localhost', '::']) assert.throws(() => readConfig({ ...domain, ANVIL_HOST: host, ANVIL_PROXY: '172.18.0.0/16' }), /CONFIG_INVALID/, host);
  for (const proxy of ['', '0.0.0.0/0', '10.0.0.0/8', '8.8.8.0/24', '172.18.0.0/33', '172.18.0.0/', '172.18.0.0/16/1', 'npm']) assert.throws(() => readConfig({ ...domain, ANVIL_PROXY: proxy }), /CONFIG_INVALID/, proxy);
});

test('로그인 제한은 중계 서버가 알려 준 접속 주소를 쓰고, 다른 곳이 지어낸 주소는 믿지 않는다', async () => {
  const { proxy } = readConfig({ ANVIL_TLS_KEY: 'key.pem', ANVIL_TLS_CERT: 'cert.pem', ANVIL_DB_CONFIG: 'db.json', ANVIL_ORIGIN: 'https://anvil.example', ANVIL_HOST: '172.18.0.1', ANVIL_PROXY: '172.18.0.0/16' });
  const seen: string[] = [], origin = 'https://anvil.example';
  const repository = new AccessRepository({} as any, { installationId: '00000000-0000-4000-8000-000000000001', key: Buffer.alloc(32) });
  repository.login = async (_name, _password, _label, source) => { seen.push(source); throw Error('stop'); };
  const app = buildApp({ trustProxy: proxy! }, undefined, { repository, origin });
  const login = (remoteAddress: string, forwarded: string) => app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress,
    headers: { host: 'anvil.example', origin, 'x-forwarded-for': forwarded }, payload: { loginName: 'owner', password: 'synthetic-password-1', clientLabel: 'test' } });
  try {
    await login('172.18.0.5', '203.0.113.7');
    // 접속자가 직접 넣은 앞쪽 값과, 접속자 주소가 중계 서버 망 안으로 보이는 경우.
    await login('172.18.0.5', '198.51.100.1, 172.18.0.1');
    await login('203.0.113.9', '198.51.100.1');
    // 이 컴퓨터의 다른 프로그램은 듣는 주소 그대로 보인다. 중계 서버가 아니다.
    await login('172.18.0.1', '198.51.100.1');
  } finally { await app.close(); }
  assert.deepEqual(seen, ['203.0.113.7', '172.18.0.1', '203.0.113.9', '172.18.0.1']);
});
