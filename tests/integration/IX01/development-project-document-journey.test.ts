import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Pool } from 'pg';
import { buildApp } from '../../../apps/server/app.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';

// 결함 검출 대상: 스키마·앱 역할 권한 불일치로 프로젝트 생성이나 문서 저장이 COMMIT에서 실패하는 경우.
// 프로젝트·명령·감사 기록은 불변이라 시험이 지우지 않는다. 자료가 남아도 되는 개발 DB에서만 명시해 실행한다.
test('앱 API만으로 로그인→프로젝트 생성→문서 저장→새 앱에서 재조회가 이어진다', {
  skip: process.env.ANVIL_DEV_JOURNEY !== 'KEEPS_ROWS' ? '남는 자료를 허용한 개발 DB에서만 실행 · NOT_RUN' : false, timeout: 40_000,
}, async () => {
  const config = validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG!, 'utf8')), 'app');
  const root = await mkdtemp(join(tmpdir(), 'anvil-journey-')), origin = 'https://localhost:3830';
  const identity = { installationId: randomUUID(), key: randomBytes(32) };
  const user = randomUUID(), loginName = 'qa-journey-' + user, password = randomBytes(32).toString('base64url');
  const open = () => { const pool = new Pool(config), access = new AccessRepository(pool, identity); return { pool, access, app: buildApp({}, undefined, { repository: access, origin, artifactRoot: root }) }; };
  let current = open();
  try {
    const { pool, access, app } = current;
    await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'개발 여정 시험','ACTIVE')", [user, loginName]);
    await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [user, await hashPassword(password)]);
    const first = await access.login(loginName, password, '여정 시험', loginName);
    const login = await access.reauthenticate(first.token, first.csrfToken, password, loginName);
    const clientId = login.clientId, headers = { host: 'localhost:3830', origin, cookie: '__Host-anvil.sid=' + login.token, 'x-anvil-csrf': login.csrfToken };
    const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, headers, payload });

    const method = (await app.inject({ method: 'GET', url: '/api/v1/methodologies/a6f20000-0000-4000-8000-000000000001/versions/2', headers })).json();
    const draft = await post('/api/v1/project-drafts', { schemaVersion: 1, commandId: randomUUID(), clientId, targetId: null, expectedVersion: 0, name: '여정 시험 ' + user, purpose: '저장과 재조회 확인', desiredOutcome: '문서 원문 보존', sourceMode: 'EMPTY', methodologySelection: { kind: 'CONFIRMED_REFERENCE', versionRef: method.ref }, artifactRefs: [] });
    assert.equal(draft.statusCode, 201, draft.body);
    const create = { schemaVersion: 1, commandId: randomUUID(), clientId, draftId: draft.json().draftId, draftVersion: 1 };
    const created = await post('/api/v1/projects', create);
    assert.equal(created.statusCode, 201, created.body);
    const project = created.json().id as string;
    assert.deepEqual((await post('/api/v1/projects', create)).json(), created.json(), '같은 명령은 같은 프로젝트');

    const bytes = Buffer.from('# 요구사항\n\n저장 후 다시 읽는다.\n', 'utf8');
    const context = { schemaVersion: 1, projectId: project, commandId: randomUUID(), clientId, controlGeneration: 1, operation: 'uploadArtifact', targetId: null, expectedVersion: 0, baselineRefs: [], approvalRef: null, payload: { mediaType: 'text/plain;charset=utf-8', bytes: bytes.length, contentHash: createHash('sha256').update(bytes).digest('hex') } };
    const commands = `/api/v1/projects/${project}/commands`;
    const policy = await post(commands, { ...context, commandId: randomUUID(), operation: 'savePermissionPolicy', payload: { rules: [{ ruleId: 'WRITE_OWN_DOCUMENTS', subjectRef: { kind: 'HUMAN', userId: user }, targetScopes: [{ kind: 'PROJECT', projectId: project }], operations: ['uploadArtifact', 'saveDocumentDraft'], disposition: 'AUTO', limitPolicyRef: null, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }], reason: '문서 작성 허가', reviewRefs: [] } });
    assert.equal(policy.statusCode, 200, policy.body);
    const upload = await app.inject({ method: 'POST', url: `/api/v1/projects/${project}/files`, headers: { ...headers, 'content-type': 'application/octet-stream', 'x-anvil-command': JSON.stringify(context) }, payload: bytes });
    assert.equal(upload.statusCode, 201, upload.body);
    const artifact = upload.json().data.artifactRef;
    const form = (await app.inject({ method: 'GET', url: '/api/v1/forms/a6f30000-0000-4000-8000-000000000001/versions/1', headers })).json();
    const saved = await post(commands, { ...context, commandId: randomUUID(), operation: 'saveDocumentDraft', payload: { title: '여정 시험 요구사항', formRef: form.ref, stageNodeRef: null, content: { body: artifact, attachments: [], sections: [], sourceRefs: [] }, importCandidateRef: null, reason: '새 문서 작성' } });
    assert.equal(saved.statusCode, 200, saved.body);
    const document = saved.json().data.ref;

    await app.close(); await pool.end();
    current = open();
    const get = (url: string) => current.app.inject({ method: 'GET', url, headers });
    const listed = await get('/api/v1/projects');
    assert.equal(listed.statusCode, 200, listed.body); assert.ok(listed.body.includes(project), '목록에서 새 프로젝트를 찾는다');
    const detail = await get(`/api/v1/projects/${project}/documents/${document.id}/versions/1`);
    assert.equal(detail.statusCode, 200, detail.body); assert.equal(detail.json().title, '여정 시험 요구사항');
    const file = await get(`/api/v1/projects/${project}/files/${artifact.artifactId}`);
    assert.equal(file.statusCode, 200); assert.deepEqual(file.rawPayload, bytes);
  } finally {
    await current.app.close().catch(() => undefined); await current.pool.end().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});
