import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { buildApp } from '../../../apps/server/app.ts';
import { createQaProject, requireDisposableDb, simulateMembershipRevoked } from '../support/disposable-db.ts';

test('프로젝트 목록·직접ID는 현재 참여 범위를 집행하며 microsecond cursor와 재조회에서 손실/노출이 없다', async () => {
  if (!process.env.ANVIL_DB_CONFIG || !process.env.ANVIL_MIGRATOR_CONFIG) throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
  const pool = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG, 'utf8')), 'app'));
  const admin = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG, 'utf8')), 'migrator'));
  await requireDisposableDb(pool, admin);
  const users = [randomUUID(), randomUUID()], projects: string[] = [];
  const key = randomBytes(32), password = randomBytes(32).toString('base64url');
  const access = new AccessRepository(pool, { installationId: randomUUID(), key });
  const app = buildApp({}, undefined, { repository: access, origin: 'https://localhost:3830' });
  const headers = { host: 'localhost:3830' };
  try {
    const phc = await hashPassword(password);
    for (const id of users) {
      await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'프로젝트 조회 QA','ACTIVE')", [id, 'qa-read-' + id]);
      await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [id, phc]);
    }
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/projects', headers })).statusCode, 401);
    const login = await access.login('qa-read-' + users[0], password, 'FN01 read QA', 'qa-read-' + users[0]);
    const other = await access.login('qa-read-' + users[1], password, 'FN01 read QA', 'qa-read-' + users[1]);
    for (const [index, session] of [login, login, other, login].entries()) {
      projects[index] = await createQaProject(access, session, { name: 'QA project ' + index, purpose: '원본 유지', desiredOutcome: '조회 검수' });
      await admin.query('UPDATE anvil.projects SET updated_at=$2,archived_at=$3 WHERE id=$1', [projects[index], '2026-10-16T01:02:03.45678' + index + 'Z', index === 3 ? new Date() : null]);
    }
    const ownHeaders = { ...headers, cookie: '__Host-anvil.sid=' + login.token };
    const first = await app.inject({ method: 'GET', url: '/api/v1/projects?limit=1', headers: ownHeaders });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().items.length, 1); assert.equal(first.json().hasMore, true);
    const cursor = first.json().nextCursor;
    const second = await app.inject({ method: 'GET', url: '/api/v1/projects?limit=1&cursor=' + encodeURIComponent(cursor), headers: ownHeaders });
    assert.equal(second.statusCode, 200);
    assert.equal(second.json().hasMore, false);
    assert.deepEqual(new Set([...first.json().items, ...second.json().items].map((item: { id: string }) => item.id)), new Set(projects.slice(0, 2)));
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/projects?limit=1&cursor=' + encodeURIComponent(cursor), headers: { ...headers, cookie: '__Host-anvil.sid=' + other.token } })).statusCode, 400);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/projects/' + projects[2], headers: ownHeaders })).statusCode, 404);
    const visible = await app.inject({ method: 'GET', url: '/api/v1/projects/' + projects[0], headers: ownHeaders });
    assert.equal(visible.statusCode, 200); assert.equal(visible.json().purpose, '원본 유지');
    const archived = await app.inject({ method: 'GET', url: '/api/v1/projects?archived=true', headers: ownHeaders });
    assert.deepEqual(archived.json().items.map((item: { id: string }) => item.id), [projects[3]]);
    await simulateMembershipRevoked(admin, projects[0]!, users[0]!);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/projects/' + projects[0], headers: ownHeaders })).statusCode, 404);
    await access.logout(login.token, login.csrfToken);
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/projects', headers: ownHeaders })).statusCode, 401);
  } finally {
    // 자료는 일회용 DB와 함께 버린다.
    await app.close(); await pool.end(); await admin.end();
  }
});
