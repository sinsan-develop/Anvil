import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Pool } from 'pg';
import { buildApp } from '../../../apps/server/app.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';

// 결함 검출 대상: 0075 적용 DB에서 공통 도구 원형 저장이 함수 오류나 검사 불일치로 COMMIT되지 않는 경우.
test('앱 API로 공통 도구 원형을 저장·조회하고 그 원형으로 프로젝트를 만든 뒤 회수한다', {
  skip: process.env.ANVIL_DEV_JOURNEY !== 'KEEPS_ROWS' ? '남는 자료를 허용한 개발 DB에서만 실행 · NOT_RUN' : false, timeout: 20_000,
}, async () => {
  const pool = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG!, 'utf8')), 'app'));
  const origin = 'https://localhost:3830', access = new AccessRepository(pool, { installationId: randomUUID(), key: randomBytes(32) });
  const root = await mkdtemp(join(tmpdir(), 'anvil-setup-')), app = buildApp({}, undefined, { repository: access, origin, artifactRoot: root });
  try {
    const user = randomUUID(), loginName = 'qa-setup-' + user, password = randomBytes(32).toString('base64url');
    await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'원형 저장 시험','ACTIVE')", [user, loginName]);
    await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [user, await hashPassword(password)]);
    const login = await access.login(loginName, password, '원형 시험', loginName);
    const headers = { host: 'localhost:3830', origin, cookie: '__Host-anvil.sid=' + login.token, 'x-anvil-csrf': login.csrfToken };
    const command = { schemaVersion: 1, commandId: randomUUID(), clientId: login.clientId, operation: 'saveCommonSetupDefinition', targetId: null, expectedVersion: 0,
      payload: { kind: 'TOOL', definition: { label: '시험 도구', toolProduct: '도구', toolVersion: '1.0', adapterKind: '로컬 CLI', modelOptions: { model: 'auto' } }, reason: '저장 확인' } };
    const saved = await app.inject({ method: 'POST', url: '/api/v1/user-common/commands', headers: { ...headers, 'idempotency-key': command.commandId }, payload: command });
    assert.equal(saved.statusCode, 200, saved.body);
    const listed = await app.inject({ method: 'GET', url: '/api/v1/user-common/setup-definitions?kind=TOOL', headers });
    assert.equal(listed.statusCode, 200, listed.body); assert.ok(listed.body.includes(saved.json().targetId), listed.body);
    const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, headers, payload });
    const method = (await app.inject({ method: 'GET', url: '/api/v1/methodologies/a6f20000-0000-4000-8000-000000000001/versions/2', headers })).json();
    const ref = saved.json().data.ref;
    const draft = await post('/api/v1/project-drafts', { schemaVersion: 1, commandId: randomUUID(), clientId: login.clientId, targetId: null, expectedVersion: 0, name: '여정 시험 ' + user, purpose: '저장과 재조회 확인', desiredOutcome: '문서 원문 보존', sourceMode: 'EMPTY', methodologySelection: { kind: 'CONFIRMED_REFERENCE', versionRef: method.ref }, artifactRefs: [], setupSelection: { coordinatorToolRef: ref, codingToolRef: null, environmentRef: null } });
    assert.equal(draft.statusCode, 201, draft.body);
    const created = await post('/api/v1/projects', { schemaVersion: 1, commandId: randomUUID(), clientId: login.clientId, draftId: draft.json().draftId, draftVersion: 1 });
    assert.equal(created.statusCode, 201, created.body);
    const revoked = await post('/api/v1/user-common/commands', { schemaVersion: 1, commandId: randomUUID(), clientId: login.clientId, operation: 'revokeCommonSetupDefinition', targetId: ref.id, expectedVersion: ref.version, payload: { targetRef: ref, reason: '회수 확인' } });
    assert.equal(revoked.statusCode, 200, revoked.body);
  } finally { await app.close(); await pool.end().catch(() => {}); await rm(root, { recursive: true, force: true }); }
});

// 결함 검출 대상: 저장 한 번이 바뀌지 않은 비용 행까지 다시 써서, 행마다 도는 COMMIT 전체 검사 때문에 원형이 늘수록 저장이 급격히 느려지는 경우.
test('원형을 저장·개정·회수할 때 내용이 바뀐 비용 행만 다시 쓴다', {
  skip: process.env.ANVIL_DEV_JOURNEY !== 'KEEPS_ROWS' ? '남는 자료를 허용한 개발 DB에서만 실행 · NOT_RUN' : false, timeout: 40_000,
}, async () => {
  const pool = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG!, 'utf8')), 'app'));
  const origin = 'https://localhost:3830', access = new AccessRepository(pool, { installationId: randomUUID(), key: randomBytes(32) });
  const app = buildApp({}, undefined, { repository: access, origin });
  try {
    const user = randomUUID(), loginName = 'qa-charge-' + user, password = randomBytes(32).toString('base64url');
    await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'비용 행 시험','ACTIVE')", [user, loginName]);
    await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [user, await hashPassword(password)]);
    const login = await access.login(loginName, password, '비용 행 시험', loginName);
    const headers = { host: 'localhost:3830', origin, cookie: '__Host-anvil.sid=' + login.token, 'x-anvil-csrf': login.csrfToken };
    const send = async (operation: string, targetId: string | null, expectedVersion: number, payload: Record<string, unknown>) => {
      const commandId = randomUUID();
      const response = await app.inject({ method: 'POST', url: '/api/v1/user-common/commands', headers: { ...headers, 'idempotency-key': commandId }, payload: { schemaVersion: 1, commandId, clientId: login.clientId, operation, targetId, expectedVersion, payload } });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().data.ref as { id: string; version: number };
    };
    const save = (label: string, ref?: { id: string; version: number }) => send('saveCommonSetupDefinition', ref?.id ?? null, ref?.version ?? 0,
      { kind: 'TOOL', definition: { label, toolProduct: '도구', toolVersion: '1.0', adapterKind: '로컬 CLI', modelOptions: { model: 'auto' } }, reason: '비용 행 확인' });
    // 행을 다시 쓰면 xmin이 바뀐다. 앱 역할의 행 보호를 그대로 통과해 읽는다.
    const charges = async () => {
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const session = (await db.query('SELECT id FROM anvil.auth_sessions WHERE user_id=$1', [user])).rows[0].id;
        await db.query('SELECT anvil.common_setup_context($1,$2,$3)', [session, user, login.clientId]);
        return new Map((await db.query("SELECT source_kind||':'||row_identity AS charge,xmin::text AS written FROM anvil.common_setup_charges WHERE owner_user_id=$1", [user])).rows.map(row => [row.charge as string, row.written as string]));
      } finally { await db.query('ROLLBACK'); db.release(); }
    };
    const rewritten = (before: Map<string, string>, after: Map<string, string>) => [...before].filter(([charge, written]) => after.get(charge) !== written).map(([charge]) => charge);
    const first = await save('첫 도구'), one = await charges();
    assert.equal(one.size, 5);
    await save('둘째 도구'); const two = await charges();
    assert.equal(two.size, 10); assert.deepEqual(rewritten(one, two), []);
    const revised = await save('첫 도구 개정', first), three = await charges();
    assert.equal(three.size, 14); assert.deepEqual(rewritten(two, three), ['HEAD:' + first.id]);
    await send('revokeCommonSetupDefinition', first.id, revised.version, { targetRef: revised, reason: '회수 확인' }); const four = await charges();
    assert.equal(four.size, 18); assert.deepEqual(rewritten(three, four), ['HEAD:' + first.id]);
  } finally { await app.close(); await pool.end().catch(() => {}); }
});
