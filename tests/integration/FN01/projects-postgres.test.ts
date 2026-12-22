import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { createQaProject, requireDisposableDb } from '../support/disposable-db.ts';

test('FN01 원본은 실제 DB에 저장되며 client/초안/프로젝트 제어가 다른 사용자와 섞이지 않는다', async () => {
  if (!process.env.ANVIL_DB_CONFIG) throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
  const pool = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG, 'utf8')), 'app'));
  await requireDisposableDb(pool);
  const owner = randomUUID(), other = randomUUID(), access = new AccessRepository(pool, { installationId: randomUUID(), key: randomBytes(32) });
  const rejects = (sql: string, args: unknown[], expected: { code: string; message?: string }) => assert.rejects(pool.query(sql, args), (error: unknown) => {
    const actual = error as { code?: string; message?: string };
    return actual.code === expected.code && (expected.message === undefined || actual.message === expected.message);
  });
  try {
    const identity = (await pool.query('SELECT current_database() AS database,current_user AS username,inet_server_port() AS port')).rows[0];
    assert.deepEqual(identity, { database: 'anvil_v3_development', username: 'anvil_v3_app', port: 5432 });
    const password = randomBytes(32).toString('base64url'), phc = await hashPassword(password);
    for (const id of [owner, other]) {
      await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'FN01 합성 QA','ACTIVE')", [id, 'qa-' + id]);
      await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [id, phc]);
    }
    const login = await access.login('qa-' + owner, password, 'FN01-QA', 'qa-' + owner);
    const project = await createQaProject(access, login, { name: 'FN01 합성 QA', purpose: '사용자 원본 보존', desiredOutcome: '재조회 확인' });
    const saved = (await pool.query('SELECT name,purpose,desired_outcome FROM anvil.projects WHERE id=$1', [project])).rows[0];
    assert.deepEqual(saved, { name: 'FN01 합성 QA', purpose: '사용자 원본 보존', desired_outcome: '재조회 확인' });
    assert.deepEqual((await pool.query('SELECT user_id,participation FROM anvil.project_members WHERE project_id=$1', [project])).rows, [{ user_id: owner, participation: 'OWNER' }]);
    assert.deepEqual((await pool.query('SELECT actor_id,client_id FROM anvil.project_control WHERE project_id=$1', [project])).rows, [{ actor_id: owner, client_id: login.clientId }]);
    await rejects('INSERT INTO anvil.project_drafts(id,owner_user_id,client_id,step,input_json) VALUES($1,$2,$3,1,$4)', [randomUUID(), other, login.clientId, '{}'], { code: '23503' });
    await rejects("INSERT INTO anvil.projects(id,name,purpose,desired_outcome) VALUES($1,'valid',' ','valid')", [randomUUID()], { code: '23514' });
    await rejects("INSERT INTO anvil.project_members(project_id,user_id,participation) VALUES($1,$2,'OWNER')", [project, other], { code: '42501', message: 'MEMBERSHIP_CURRENT_COMMAND_REQUIRED' });
  } finally { await pool.end(); }
});
