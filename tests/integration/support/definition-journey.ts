import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { buildApp } from '../../../apps/server/app.ts';
import type { DocumentSourceObservationPort } from '../../../apps/server/modules/documents/document-source-observation.ts';
import { WriterConnectorService } from '../../../apps/server/modules/executions/writer-authority-source.ts';
import type { WriterRuntimeV1 } from '../../../contracts/runtime/writer-connector-v1.ts';
import { createControlHandoffPgSource } from '../../../apps/server/modules/control-handoff/control-handoff-pg.ts';
import { createControlHandoffEvidenceSource } from '../../../apps/server/modules/control-handoff/control-handoff-evidence-source.ts';
import { createQaProject, requireDisposableDb } from './disposable-db.ts';

// 앱 역할로 실제 트리거를 거쳐 저장한다. 메모리 DB 시험으로는 함수 실행 권한 누락과 SQL 이름 충돌이 드러나지 않는다.
export async function openDefinitionQa(auto: string[], approval: string[] = [], observation?: DocumentSourceObservationPort, writerRuntime?: WriterRuntimeV1) {
  if (!process.env.ANVIL_DB_CONFIG) throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
  const pool = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG, 'utf8')), 'app'));
  await requireDisposableDb(pool);
  const origin = 'https://localhost:3830', artifactRoot = await mkdtemp(join(tmpdir(), 'anvil-qa-definition-')), exportRoot = await mkdtemp(join(tmpdir(), 'anvil-qa-exports-'));
  const access = new AccessRepository(pool, { installationId: randomUUID(), key: randomBytes(32) }), writer = writerRuntime ? { enabled: true as const, connector: new WriterConnectorService(access, writerRuntime) } : undefined;
  const start = () => buildApp({}, undefined, { repository: access, origin, artifactRoot, exportRoot }, undefined, { enabled: true, origin, source: createControlHandoffPgSource({ pool, access, enabled: true, protectedEvidence: createControlHandoffEvidenceSource({ ledger: true }) }) }, writer, undefined, null, observation); let app = start();
  const close = async () => { await app.close(); await pool.end(); await rm(artifactRoot, { recursive: true, force: true }); await rm(exportRoot, { recursive: true, force: true }); };
  try {
    const user = randomUUID(), name = 'qa-definition-' + user, password = randomBytes(32).toString('base64url');
    await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'연결 정의 QA','ACTIVE')", [user, name]);
    await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [user, await hashPassword(password)]);
    let own = await access.login(name, password, '연결 정의 QA', name);
    const projectId = await createQaProject(access, own, { name: '연결 정의 QA', purpose: '실제 저장', desiredOutcome: '기록 보존' });
    own = await access.reauthenticate(own.token, own.csrfToken, password, name);
    const headers = { host: 'localhost:3830', origin, cookie: '__Host-anvil.sid=' + own.token, 'x-anvil-csrf': own.csrfToken };
    /** 다른 브라우저가 작업 권한을 이어받으면 시험이 이 값을 올린다. */
    const control = { generation: 1 };
    const command = (operation: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ schemaVersion: 1, projectId, commandId: randomUUID(), clientId: own.clientId, controlGeneration: control.generation, operation, targetId: null, expectedVersion: 0, baselineRefs: [], approvalRef: null, payload, ...extra });
    const send = (body: ReturnType<typeof command>) => app.inject({ method: 'POST', url: `/api/v1/projects/${projectId}/commands`, headers: { ...headers, 'idempotency-key': body.commandId }, payload: body });
    const save = async (operation: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => { const r = await send(command(operation, payload, extra)); assert.equal(r.statusCode, 200, operation + ' ' + r.body); return r.json().data; };
    const read = async (path: string) => { const r = await app.inject({ method: 'GET', url: `/api/v1/projects/${projectId}/${path}`, headers }); assert.equal(r.statusCode, 200, path + ' ' + r.body); return r.json(); };
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString(), rule = (ruleId: string, operations: string[], disposition: string) => ({ ruleId, subjectRef: { kind: 'HUMAN', userId: user }, operations, targetScopes: [{ kind: 'PROJECT', projectId }], disposition, limitPolicyRef: null, expiresAt });
    const policyRef = (await save('savePermissionPolicy', { rules: [rule('AUTO', auto, 'AUTO'), ...(approval.length ? [rule('APPROVAL', approval, 'REQUIRE_APPROVAL')] : [])], reason: '저장 확인', reviewRefs: [] })).ref;
    const define = () => save('registerConnection', { definition: { label: '도구', toolProduct: 'p', toolVersion: '1', adapterKind: 'cli', connectorId: null, accountRef: null, modelOptions: {}, environmentRef: null, policyRef, capabilityReportRef: null }, reason: '정의' });
    const qa = { pool, access, app, artifactRoot, exportRoot, headers, user, loginName: name, password, own, control, projectId, command, send, save, read, policyRef, define, close };
    /** 서버 앱이 꺼졌다 다시 켜진다. 저장된 것만 남는다. */
    return Object.assign(qa, { restart: async () => { await app.close(); app = qa.app = start(); } });
  } catch (error) { await close(); throw error; }
}
