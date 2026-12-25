import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { proofBytes, publicKeyFingerprint } from '../../../apps/server/modules/connections/registration-proof.ts';
import { registrationRef } from '../../../apps/server/modules/connections/project-registrations.ts';
import { writerRuntimeRef } from '../../../apps/server/modules/executions/writer-authority-source.ts';
import { writerReportBytes, type WriterEvent, type WriterReport } from '../../../contracts/runtime/project-writer-authority-v1.ts';
import { writerFactsHash, writerRequestReadBytes, type WriterRuntimeV1 } from '../../../contracts/runtime/writer-connector-v1.ts';
import { policyEditorOperations } from '../../../apps/web/src/features/connections/policy-editor-profile.ts';
import { openDefinitionQa } from './definition-journey.ts';
import { requireDisposableDb } from './disposable-db.ts';

type Ref = { id: string; version: number; contentHash: string };
export const runtime: WriterRuntimeV1 = { agent: 'CODEX', version: '0.172.0', executableSha256: 'a'.repeat(64), helperSourceSha256: 'b'.repeat(64), isolation: 'WINDOWS_MXC' };
const operations = ['registerConnector', 'revokeConnector', 'confirmConnectorRegistration', 'saveSourceRoot', 'establishProjectWriterBoundary', 'revokeProjectWriterAuthority', 'readProjectWriterAuthority', 'prepareNativeBoundary', 'readNativePreparationAuthority'];
// 화면에서 줄 수 없는 권한을 시험이 직접 넣으면 실제 사용자는 막히는데도 시험은 통과한다. 화면 목록에 있는 것만 쓴다.
const screenOperations = new Set<string>(Object.values(policyEditorOperations).flatMap(rows => rows.map(([op]) => op)));
for (const op of operations) assert.ok(screenOperations.has(op), '화면에서 줄 수 없는 권한: ' + op);
export const openAdmin = async () => { const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 }); await requireDisposableDb(admin); return admin; };

/** 실제 등록 API로 PC를 등록하고, 등록 키로 서명하는 PC 역할을 한다. */
export async function openWriterQa(registrationMs = 600_000, more: string[] = [], approval: string[] = []) {
  for (const op of more) assert.ok(screenOperations.has(op), '화면에서 줄 수 없는 권한: ' + op);
  const qa = await openDefinitionQa([...operations, ...more], approval, undefined, runtime);
  /** 로그인이 끝난 뒤 같은 브라우저에서 다시 로그인하고 비밀번호를 확인한다. 세션 번호는 새로 생긴다. */
  const relogin = async () => { const cookie = qa.access.deviceCookie(qa.user, qa.own.clientId), made = await qa.access.login(qa.loginName, qa.password, '연결 정의 QA', qa.loginName, cookie); assert.equal(made.clientId, qa.own.clientId); const next = await qa.access.reauthenticate(made.token, made.csrfToken, qa.password, qa.loginName); Object.assign(qa.own, next); Object.assign(qa.headers, { cookie: '__Host-anvil.sid=' + next.token, 'x-anvil-csrf': next.csrfToken }); };
  return { qa, relogin, ...await registerPc(qa, registrationMs) };
}
export type RegisteredPc = Awaited<ReturnType<typeof registerPc>>;
/** 같은 키를 넘기면 같은 PC의 재등록이고, 넘기지 않으면 다른 PC다. */
export async function registerPc(qa: Awaited<ReturnType<typeof openDefinitionQa>>, registrationMs = 600_000, host = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })) {
  const policyRef = (await qa.read('permission-policy')).policy.ref as Ref;
  const spki = host.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), fingerprint = publicKeyFingerprint(spki);
  const signed = (bytes: Buffer, key: KeyObject = host.privateKey) => sign('sha256', bytes, { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const connector = async (url: string, payload: Record<string, unknown>) => { const r = await qa.app.inject({ method: 'POST', url: '/api/v1/connectors/' + url, headers: { host: qa.headers.host, origin: qa.headers.origin }, payload }); assert.equal(r.statusCode, 200, url + ' ' + r.body); return r.json(); };
  const expiresAt = new Date(Date.now() + registrationMs).toISOString();
  const made = await qa.save('registerConnector', { kind: 'HOST_TRUST_REGISTRATION', hostLabel: '시험 PC', expectedHostFingerprint: fingerprint, policyRef, expiresAt, reason: 'PC 연결' }), id = made.registrationRef.id;
  const { challenge } = await connector('enroll', { registrationId: id, oneTimeCode: made.oneTimeCode, observedHostFingerprint: fingerprint, clientNonce: randomBytes(32).toString('base64url'), connectorVersion: 'synthetic-qa-1', publicKeySpki: spki });
  const proved = await connector(`registrations/${id}/proof`, { challengeId: challenge.id, payload: challenge.payload, signature: signed(proofBytes(challenge.payload)) });
  await qa.save('confirmConnectorRegistration', { registrationId: id, observedHostFingerprint: fingerprint, scopeDigest: proved.scopeDigest, decision: 'APPROVE', reason: '지문 확인' }, { targetId: id, expectedVersion: proved.registrationRef.version });
  const payload = { ...challenge.payload, clientNonce: randomBytes(32).toString('base64url'), expiresAt }, fresh = (await connector(`registrations/${id}/exchange`, { kind: 'CHALLENGE', payload, signature: signed(proofBytes(payload)) })).challenge;
  await connector(`registrations/${id}/exchange`, { kind: 'ISSUE', challengeId: fresh.id, payload: fresh.payload, signature: signed(proofBytes(fresh.payload)) });
  const registration = registrationRef((await qa.pool.query('SELECT * FROM anvil.connector_registrations WHERE id=$1', [id])).rows[0]), connectorId = made.connectorRef.id;
  const root = (await qa.save('saveSourceRoot', { declaration: { hostLabel: '시험 PC', displayName: '합성 폴더', pathHint: 'D:/qa', reason: '위치 선언', connectorId }, baseRef: null, reason: '최초 선언' })).ref as Ref;
  const scopes = [{ sourceRootRef: root, mappingRef: null, observationRef: root, baselineRef: root, targets: [{ relativePath: 'notes/result.txt', kind: 'FILE', access: 'WRITE', recursive: false }] }];

  const post = (url: string, body: unknown) => qa.app.inject({ method: 'POST', url: '/api/v1/connector/' + url, headers: { host: qa.headers.host }, payload: body as any });
  const readRequest = (extra = {}) => ({ schemaVersion: 1, purpose: 'WRITER_REQUEST_READ', installationId: qa.access.installationId, projectId: qa.projectId, registrationRef: registration, nonce: randomBytes(32).toString('base64url'), issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30_000).toISOString(), ...extra });
  const poll = async () => { const request = readRequest(), r = await post('writer-requests', { request, signature: signed(writerRequestReadBytes(request)) }); assert.equal(r.statusCode, 200, r.body); return r.json() as { head: any; requests: WriterEvent[] }; };
  const factsFor = (e: WriterEvent) => { const p = e.snapshot.payload, live = p.purpose !== 'WRITER_BOUNDARY' && p.purpose !== 'SOURCE_WRITE_BOUNDARY' && p.stage !== 'RECLAIM'; return { schemaVersion: 1, runtime, trackedProcesses: live ? 1 : 0, writeGate: 'CLOSED' }; };
  const observation = (e: WriterEvent, facts: any = factsFor(e), change: Partial<WriterReport> = {}, key?: KeyObject) => {
    const s = e.snapshot, bootstrap = s.leaseId === null, now = Date.now();
    const report = { schemaVersion: 1, phase: bootstrap ? 'BOUNDARY_BOOTSTRAP' : 'LEASE_CURRENT', purpose: s.payload.purpose, installationId: qa.access.installationId, projectId: s.projectId, authorityEpoch: s.authorityEpoch, leaseId: s.leaseId, executionId: s.executionId, executionGeneration: s.executionGeneration, expectedHeadRef: s.payload.expectedHeadRef, registrationRef: s.registrationRef, observerRef: { id: connectorId, version: 1, contentHash: fingerprint }, requestRef: e.ref, nonceDigest: s.nonceDigest, scopeHash: s.scopeHash, factsHash: writerFactsHash(facts), observedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), ...change } as WriterReport;
    return { report, facts, signature: signed(writerReportBytes(report), key) };
  };
  const answer = async () => { const { requests } = await poll(); assert.equal(requests.length, 2); for (const e of requests) { const r = await post('writer-observations', observation(e)); assert.equal(r.statusCode, 200, r.body); } return (await poll()).head; };
  const human = (path: string, operation: string, payload: Record<string, unknown>, extra = {}) => qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/${path}`, headers: qa.headers, payload: qa.command(operation, payload, extra) });
  const ok = async (request: ReturnType<typeof human>) => { const r = await request; assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const establish = (expectedHeadRef: Ref | null, authorityEpoch = 1, sourceScopes = scopes) => human('writer-boundaries/establish', 'establishProjectWriterBoundary', { authorityEpoch, registrationRef: registration, sourceScopes, expectedHeadRef });
  const reserve = (head: Ref, factory = writerRuntimeRef(runtime), sourceScopes = scopes) => human('native-boundary-preparations', 'prepareNativeBoundary', { registrationRef: registration, nativeFactoryRef: factory, sourceScopes, expectedWriterHeadRef: head, reason: '쓰기 예약' }, { targetId: head.id, expectedVersion: head.version, baselineRefs: [head] });
  const revoke = (head: any, registrationRef?: Ref) => human(`writer-authorities/${head.snapshot.leaseId}/revoke`, 'revokeProjectWriterAuthority', { expectedHeadRef: head.ref, leaseId: head.snapshot.leaseId, ...(registrationRef ? { registrationRef } : {}) });
  const disconnect = () => qa.save('revokeConnector', { connectorRef: made.connectorRef, reason: '신뢰 해제' }, { targetId: made.connectorRef.id, expectedVersion: made.connectorRef.version });
  /** 거절되면 이유를, 받아들이면 null을 돌려준다. */
  const refused = async () => { const request = readRequest(), r = await post('writer-requests', { request, signature: signed(writerRequestReadBytes(request)) }); return r.statusCode === 200 ? null : r.json().code as string; };
  return { host, refused, disconnect, registration, registrationExpiresAt: Date.parse(expiresAt), connectorRef: made.connectorRef as Ref, scopes, post, poll, readRequest, signed, observation, factsFor, answer, establish, reserve, revoke, ok };
}
