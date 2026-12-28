import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { buildApp } from '../../../apps/server/app.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { ApiClient } from '../../../apps/web/src/api/client.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

const origin = 'https://localhost:3830';

/** 일회용 DB 하나에 앱과 여러 사용자를 연다. 화면의 저장 모듈을 그대로 쓰도록 ApiClient를 앱에 연결한다. */
export async function openStageB() {
  if (!process.env.ANVIL_DB_CONFIG || !process.env.ANVIL_MIGRATOR_CONFIG) throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
  const appConfig = validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG, 'utf8')), 'app');
  const admin = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG, 'utf8')), 'migrator'));
  const artifactRoot = await mkdtemp(join(tmpdir(), 'anvil-ix01-')), identity = { installationId: randomUUID(), key: randomBytes(32) };
  // 실제 앱(main.ts)과 같은 접속 조건이다.
  const start = () => { const pool = new Pool({ ...appConfig, options: '-c jit=off' }), access = new AccessRepository(pool, identity); return { pool, access, app: buildApp({}, undefined, { repository: access, origin, artifactRoot }) }; };
  let current = start();
  const stop = async () => { await current.app.close(); await current.pool.end(); };
  const close = async () => { await stop(); await admin.end(); await rm(artifactRoot, { recursive: true, force: true }); };
  await requireDisposableDb(admin, current.pool);

  async function user(label: string) {
    const id = randomUUID(), login = 'ix01-' + id, password = randomBytes(32).toString('base64url');
    await current.pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,$3,'ACTIVE')", [id, login, label]);
    await current.pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [id, await hashPassword(password)]);
    const first = await current.access.login(login, password, label, login), own = await current.access.reauthenticate(first.token, first.csrfToken, password, login);
    const headers = { host: 'localhost:3830', origin, cookie: '__Host-anvil.sid=' + own.token, 'x-anvil-csrf': own.csrfToken };
    const session = { user: { id }, clientId: own.clientId, csrfToken: own.csrfToken };
    const get = (url: string) => current.app.inject({ method: 'GET', url, headers });
    const post = (url: string, payload: Record<string, unknown>) => current.app.inject({ method: 'POST', url, headers, payload });
    const client = new ApiClient(async (url, init) => {
      const body = init?.body, payload = body instanceof Blob ? Buffer.from(await body.arrayBuffer()) : body instanceof Uint8Array ? Buffer.from(body) : body as string | undefined;
      const r = await current.app.inject({ method: (init?.method ?? 'GET') as 'GET' | 'POST', url: String(url), headers: { ...headers, ...init?.headers as Record<string, string> }, payload });
      return new Response(new Uint8Array(r.rawPayload), { status: r.statusCode, headers: { 'content-type': String(r.headers['content-type'] ?? '') } });
    });
    const createProject = async (name: string, versionRef: unknown) => {
      const draft = await post('/api/v1/project-drafts', { schemaVersion: 1, commandId: randomUUID(), clientId: own.clientId, targetId: null, expectedVersion: 0, name, purpose: 'Stage B 여정', desiredOutcome: '원문과 이유 보존', sourceMode: 'EMPTY', methodologySelection: { kind: 'CONFIRMED_REFERENCE', versionRef }, artifactRefs: [] });
      assert.equal(draft.statusCode, 201, draft.body);
      const created = await post('/api/v1/projects', { schemaVersion: 1, commandId: randomUUID(), clientId: own.clientId, draftId: draft.json().draftId, draftVersion: 1 });
      assert.equal(created.statusCode, 201, created.body);
      return created.json();
    };
    const command = (projectId: string, operation: string, payload: Record<string, unknown>, targetId: string | null = null, expectedVersion = 0) => ({ schemaVersion: 1, projectId, commandId: randomUUID(), clientId: own.clientId, controlGeneration: 1, operation, targetId, expectedVersion, baselineRefs: [], approvalRef: null, payload });
    const send = (body: ReturnType<typeof command>) => post(`/api/v1/projects/${body.projectId}/commands`, body);
    const save = async (body: ReturnType<typeof command>) => { const r = await send(body); assert.equal(r.statusCode, 200, body.operation + ' ' + r.body); return r.json(); };
    const allow = (projectId: string, operations: string[]) => save(command(projectId, 'savePermissionPolicy', { rules: [{ ruleId: 'IX01', subjectRef: { kind: 'HUMAN', userId: id }, targetScopes: [{ kind: 'PROJECT', projectId }], operations, disposition: 'AUTO', limitPolicyRef: null, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }], reason: 'Stage B 여정', reviewRefs: [] }));
    /** 사용자 공통 방법론 명령. */
    const common = (operation: string, targetId: string | null, expectedVersion: number, payload: Record<string, unknown>) => post('/api/v1/user-common/commands', { schemaVersion: 1, commandId: randomUUID(), clientId: own.clientId, operation, targetId, expectedVersion, payload });
    return { id, own, session, headers, get, post, client, createProject, command, send, save, allow, common };
  }
  /** 앱과 DB 연결을 닫고 같은 자료로 다시 연다. 화면이나 서비스 재시작 증거는 아니다. */
  const reopen = async () => { await stop(); current = start(); };
  const app = () => current.app;
  return { admin, user, reopen, app, origin, close };
}
