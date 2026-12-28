import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { canonicalJson, contentHash } from '../../../contracts/canonical.ts';
import { capabilityCodes } from '../../../apps/server/modules/connections/candidate-input.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';

test('등록된 연결 정의와 사람 능력 보고가 저장·재조회되고 실행 권한으로 승격되지 않는다', async () => {
  const qa = await openDefinitionQa(['registerConnection', 'readConnectionDefinition', 'recordCapabilityReport']);
  try {
    const definition = await qa.define(); assert.equal(definition.status, 'CONNECTION_DEFINITION_STORED');
    const claim = { schemaVersion: 2, connectionRef: definition.ref, environmentRef: null, tool: { product: 'p', version: '1', adapterVersion: '1' }, observedAt: null, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), supersedesRef: null, capabilities: capabilityCodes.map(code => ({ code, documentation: null, submittedMeasurementState: 'UNVERIFIED', requestedControlLevel: 'UNVERIFIED', evidenceRefs: [], limitations: '미확인' })), reason: '사람 보고' };
    const report = await qa.save('recordCapabilityReport', claim);
    assert.equal(report.status, 'CAPABILITY_REPORT_RECORDED'); assert.equal(report.effectiveForExecution, false);
    assert.deepEqual((await qa.read(`definition-capability-reports/${report.ref.id}/versions/1`)).ref, report.ref);
    // 도구가 정의와 다르거나 정의의 해시가 다르면 계속 거절한다.
    const count = async () => (await qa.pool.query('SELECT count(*)::int n FROM anvil.definition_capability_reports WHERE project_id=$1', [qa.projectId])).rows[0].n;
    for (const wrong of [{ ...claim, tool: { ...claim.tool, product: 'other' } }, { ...claim, connectionRef: { ...definition.ref, contentHash: 'a'.repeat(64) } }]) assert.notEqual((await qa.send(qa.command('recordCapabilityReport', wrong))).statusCode, 200);
    assert.equal(await count(), 1);
    // 원본 판정 함수와 해시 함수의 실행 권한은 앱 역할에 계속 없다.
    for (const signature of ['anvil.connection_definition_proof(anvil.connection_definition_versions)', 'anvil.fn01_hash(jsonb)', 'anvil.fn14_record_ref(jsonb)', 'anvil.native_preparation_capacity(uuid)']) assert.equal((await qa.pool.query("SELECT has_function_privilege(current_user,$1,'EXECUTE') ok", [signature])).rows[0].ok, false, signature);
    const verified = async (project: string, version: number) => (await qa.pool.query('SELECT anvil.connection_definition_verified($1,$2,$3) ok', [project, definition.ref.id, version])).rows[0].ok;
    assert.equal(await verified(qa.projectId, 1), true); assert.equal(await verified(qa.projectId, 2), false); assert.equal(await verified(randomUUID(), 1), false);
  } finally { await qa.close(); }
});

test('환경 선언과 전체 환경 정의가 저장되고 전체 정의는 일회 승인을 소비한다', async () => {
  const qa = await openDefinitionQa(['saveSourceRoot', 'saveEnvironmentHostDeclaration', 'readEnvironmentHostDeclaration', 'saveCommandProfileMetadata', 'readCommandProfileMetadata', 'readEnvironmentVersion', 'requestApproval', 'decideApproval'], ['saveEnvironment']);
  try {
    const { policyRef } = qa;
    const host = await qa.save('saveEnvironmentHostDeclaration', { definition: { label: '개발 PC', hostKind: 'MACHINE', parentHostRef: null, endpointLabel: null, policyRef }, baseRef: null, reason: '호스트 선언' });
    const hostRef = { kind: 'HOST_DECLARATION', ref: host.ref };
    const root = await qa.save('saveSourceRoot', { declaration: { hostLabel: '개발 PC', displayName: '소스', pathHint: '/srv/source', reason: '위치 선언', connectorId: null }, baseRef: null, reason: '최초 선언' });
    const profile = await qa.save('saveCommandProfileMetadata', { definition: { label: '시험', purpose: '단위시험', hostRef, toolRequirements: [{ product: 'node', versionRequirement: '24' }], program: 'node', argsTemplate: [{ kind: 'LITERAL', value: '--test' }], workingDirectory: { sourceRootRef: root.ref, relativeDirectory: null }, secretSlots: [], policyRef }, baseRef: null, reason: '명령 선언' });
    const payload = { environment: { sourceRoots: [{ sourceRootId: root.ref.id, hostId: host.ref.id, displayLabel: '소스', registeredPathRef: { kind: 'SOURCE_ROOT_DECLARATION', sourceRootRef: root.ref, hostRef }, identityRef: null, permissionScope: { kind: 'REQUESTED_SCOPE', targets: [{ relativePath: 'src/a.ts', kind: 'FILE', access: 'READ', recursive: false }] } }], executionHostRef: hostRef, targetHostRefs: [], commandProfileRefs: [{ kind: 'COMMAND_PROFILE_METADATA', ref: profile.ref }], secretRefs: [], policyRef }, baseRef: null, reason: '환경 정의' };
    const candidate = qa.command('saveEnvironment', payload), denied = await qa.send(candidate);
    assert.equal(denied.statusCode, 422, denied.body); assert.equal(denied.json().code, 'APPROVAL_REFERENCE_INVALID');
    const details = { reason: '환경 정의 확인', risks: { data: '없음', security: '없음', cost: '없음', interruption: '없음', unverified: '실행 미확인' }, rollback: { method: '새 버전 저장', limitations: '이력은 남는다', evidenceRefs: [] }, expiresAt: new Date(Date.now() + 1_800_000).toISOString(), actionScope: { operation: 'saveEnvironment', targetRef: null, expectedVersion: 0, payloadHash: contentHash(canonicalJson(payload)), baselineRefs: [], environmentRef: null, sourceScopes: [], limitsRef: null, requestedSubjectRef: { kind: 'HUMAN', userId: qa.user, clientId: qa.own.clientId }, controlGeneration: 1 }, candidateCommandId: candidate.commandId };
    const { request } = await qa.save('requestApproval', { details, candidatePayload: payload });
    const decision = await qa.save('decideApproval', { requestId: request.id, expectedVersion: 1, scopeDigest: request.scopeDigest, decision: 'APPROVE', reason: '이번만 허용' }, { targetId: request.id, expectedVersion: 1 });
    const saved = await qa.send({ ...candidate, approvalRef: { requestId: request.id, decisionId: decision.decision?.id ?? decision.ref.id, scopeDigest: request.scopeDigest } as any });
    assert.equal(saved.statusCode, 200, saved.body);
    const ref = saved.json().data.ref; assert.deepEqual((await qa.read(`environments/${ref.id}/versions/1`)).ref, ref);
    assert.equal((await qa.pool.query('SELECT status FROM anvil.approval_requests WHERE id=$1', [request.id])).rows[0].status, 'CONSUMED');
  } finally { await qa.close(); }
});
