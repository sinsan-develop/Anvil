import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDbTarget, validateDbConfig, validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';

test('승인한 endpoint·DB·역할이 아닌 보호 설정은 쓰기 전에 거절한다', () => {
  const valid = { host: '127.0.0.1', port: 5546, database: 'anvil_v3_development', user: 'anvil_v3_app', password: 'a'.repeat(64), application_name: 'anvil-v3-development', connectionTimeoutMillis: 5000 };
  assert.equal(validateDevelopmentDbConfig(valid, 'app').port, 5546);
  assert.equal(validateDevelopmentDbConfig({ ...valid, port: 5432 }, 'app').port, 5432);
  for (const wrong of [null, {}, { ...valid, host: 'remote-server' }, { ...valid, port: undefined },
    { ...valid, port: 0 }, { ...valid, port: 65536 }, { ...valid, port: '5432' }, { ...valid, port: 5432.5 },
    { ...valid, database: 'another' }, { ...valid, user: 'anvil_v3_bootstrap' }, { ...valid, ssl: false }]) {
    assert.throws(() => validateDevelopmentDbConfig(wrong, 'app'), /DB_TARGET_INVALID/);
  }
  assert.throws(() => validateDevelopmentDbConfig(valid, 'migrator'), /DB_TARGET_INVALID/);
});

test('운영 DB는 대상을 운영으로 정했을 때만 받고, 개발과 운영 설정은 서로 바꿔 쓸 수 없다', () => {
  const production = { host: '127.0.0.1', port: 55840, database: 'anvil', user: 'anvil_v3_app', password: 'b'.repeat(64), application_name: 'anvil-v3-production', connectionTimeoutMillis: 5000 };
  const development = { ...production, database: 'anvil_v3_development', application_name: 'anvil-v3-development' };
  assert.equal(validateDbConfig(production, 'app', 'production').database, 'anvil');
  assert.equal(validateDbConfig(development, 'app', 'development').database, 'anvil_v3_development');
  assert.throws(() => validateDbConfig(development, 'app', 'production'), /DB_TARGET_INVALID/);
  assert.throws(() => validateDbConfig(production, 'app', 'development'), /DB_TARGET_INVALID/);
  // 개발 전용 도구는 환경값이 무엇이든 운영 DB를 받지 않는다.
  assert.throws(() => validateDevelopmentDbConfig(production, 'app'), /DB_TARGET_INVALID/);
  for (const wrong of [{ ...production, application_name: 'anvil-v3-development' }, { ...production, host: 'remote-server' }, { ...production, user: 'postgres' }, { ...production, password: 'short' }])
    assert.throws(() => validateDbConfig(wrong, 'app', 'production'), /DB_TARGET_INVALID/);
});

test('운영 앱만 공용 DB 컨테이너 이름으로 접속한다', () => {
  const app = { host: 'shared-db', port: 5432, database: 'anvil', user: 'anvil_v3_app', password: 'c'.repeat(64), application_name: 'anvil-v3-production', connectionTimeoutMillis: 5000 };
  assert.equal(validateDbConfig(app, 'app', 'production').host, 'shared-db');
  assert.throws(() => validateDbConfig({ ...app, user: 'anvil_v3_migrator' }, 'migrator', 'production'), /DB_TARGET_INVALID/);
  assert.throws(() => validateDevelopmentDbConfig({ ...app, database: 'anvil_v3_development', application_name: 'anvil-v3-development' }, 'app'), /DB_TARGET_INVALID/);
  for (const host of ['SHARED-DB', 'shared-db.evil', 'postgres', '']) assert.throws(() => validateDbConfig({ ...app, host }, 'app', 'production'), /DB_TARGET_INVALID/, host);
});

test('대상을 정하지 않으면 개발이고, 모르는 대상은 거절한다', () => {
  assert.equal(readDbTarget({}), 'development');
  assert.equal(readDbTarget({ ANVIL_DATABASE_TARGET: 'production' }), 'production');
  for (const wrong of ['', 'prod', 'PRODUCTION', 'toString', 'development ']) assert.throws(() => readDbTarget({ ANVIL_DATABASE_TARGET: wrong }), /DB_TARGET_INVALID/);
});
