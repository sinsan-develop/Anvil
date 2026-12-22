import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { contentHash } from '../../../contracts/canonical.ts';
import type { FormDefinition } from '../../../apps/server/modules/documents/forms.ts';
import type { AssignmentContentReview } from '../../../apps/server/modules/assignments/assignment-confirmation-input.ts';
import { ApiClient } from '../../../apps/web/src/api/client.ts';
import { continueDocumentSave, newDocument, prepareDocumentSave } from '../../../apps/web/src/features/design-trace/editor-api.ts';
import { readDocument } from '../../../apps/web/src/features/design-trace/api.ts';
import { newDocumentReview, prepareDocumentReview, sendDocumentReview } from '../../../apps/web/src/features/design-trace/review-api.ts';
import { newDocumentConfirmation, prepareDocumentConfirmation, sendDocumentConfirmation } from '../../../apps/web/src/features/design-trace/confirmation-api.ts';
import { readWorkPlan } from '../../../apps/web/src/features/design-trace/work-plan-api.ts';
import { newWorkPlanDecision, prepareWorkPlanDecision, readWorkPlanDecision, sendWorkPlanDecision } from '../../../apps/web/src/features/design-trace/work-plan-decision-api.ts';
import { newAssignmentDraft, prepareAssignmentWrite, sendAssignmentDraft } from '../../../apps/web/src/features/workspace/assignment-api.ts';
import { newAssignmentDecision, prepareAssignmentDecision, sendAssignmentDecision } from '../../../apps/web/src/features/workspace/assignment-confirmation-api.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';

test('등록된 연결 정의로 책임 세션을 예약하고 같은 세션을 이어 쓰며 실행하지 않는다', async () => {
  const qa = await openDefinitionQa(['uploadArtifact', 'saveDocumentDraft', 'recordContentReview', 'confirmDocument', 'indexDesignDocument', 'saveWorkPlanDraft', 'confirmWorkPlan', 'prepareAssignment', 'reviewAssignmentContent', 'confirmAssignment', 'defineProjectRole', 'bindResponsibleSession', 'registerConnection', 'readConnectionDefinition']);
  try {
    const { projectId: project, user, own, headers, app, save } = qa, session = { user: { id: user }, clientId: own.clientId, csrfToken: own.csrfToken }, yes = () => true;
    const client = new ApiClient(async (url, init) => {
      const body = init?.body, payload = body instanceof Blob ? Buffer.from(await body.arrayBuffer()) : body instanceof Uint8Array ? Buffer.from(body) : body as string | undefined;
      const r = await app.inject({ method: (init?.method ?? 'GET') as any, url: String(url), headers: { ...headers, ...init?.headers as Record<string, string> }, ...(payload == null ? {} : { payload }) });
      return new Response(r.body, { status: r.statusCode, headers: { 'content-type': String(r.headers['content-type'] ?? '') } });
    });
    const confirmed = async (formId: string, title: string, lead: string) => {
      const form = (await app.inject({ method: 'GET', url: `/api/v1/forms/${formId}/versions/1`, headers })).json(), draft = newDocument(project, form, user, 1), text = [lead];
      for (const item of (form.definition as FormDefinition).items) {
        draft.content.sections.push({ itemId: item.itemId, anchor: 'line:' + (text.length + 1) }); text.push('## ' + item.title);
        if (item.valueType === 'TEXT') text.push('시험 내용과 검수 조건이다.');
        else text.push('| ' + item.fields.map(f => f.fieldId).join(' | ') + ' |', '| ' + item.fields.map(() => '---').join(' | ') + ' |', '| ' + item.fields.map((_, n) => '값' + n).join(' | ') + ' |');
      }
      Object.assign(draft, { title, body: text.join('\n'), reason: '시험 선행', dirty: true });
      const ref = await continueDocumentSave(client, await prepareDocumentSave(draft, session), session, () => {}, yes);
      const review = newDocumentReview(project, (await readDocument(client, project, ref.id, ref.version)).document, user, 1);
      review.items = review.items.map(i => ({ ...i, outcome: 'ACCEPTED', reason: '시험 검수' })); review.outcome = 'ACCEPTED'; review.reason = '시험 검수'; review.pending = prepareDocumentReview(review, session); await sendDocumentReview(client, review, session, yes);
      const confirm = newDocumentConfirmation(project, (await readDocument(client, project, ref.id, ref.version)).document, user, 1);
      confirm.acknowledged = true; confirm.pending = prepareDocumentConfirmation(confirm, session); await sendDocumentConfirmation(client, confirm, session, yes); return ref;
    };
    const designRef = await confirmed('a6f30000-0000-4000-8000-000000000002', '시험 설계', '# D11 책임 준비'), planDoc = await confirmed('a6f30000-0000-4000-8000-000000000004', '시험 계획', '# FN01 예약 준비');
    const index = await save('indexDesignDocument', { documentRef: designRef, items: [{ localCode: 'D11', title: '책임 준비', anchor: 'line:1' }], screens: [], reason: '설계 연결' }, { targetId: designRef.id, expectedVersion: 1 });
    const task = { taskCode: 'FN01', type: 'FUNCTION', title: '예약 준비', purpose: '예약 확인', designRefs: [{ kind: 'DESIGN_ITEM', id: index.designItems[0].id, versionRef: designRef, localCode: 'D11', anchor: 'line:1' }], screenRefs: [], ownerRole: '단계책임자', inputs: ['확정 설계'], outputs: ['준비 기록'], included: ['예약'], excluded: ['실행'], allowedFileRefs: ['src/a.ts'], startPrerequisites: [], acceptancePrerequisites: [], steps: ['검토'], testCases: ['NORMAL', 'IMPORTANT_FAILURE', 'DIRECT_IMPACT'].map((kind, n) => ({ id: 'T' + n, kind, steps: ['확인'], expected: '실행 아님', environment: 'WSL' })), acceptanceCriteria: ['원문 보존'], evidenceRequirements: ['불변 ref'], rollback: '새 버전', recoveryNotes: '현재 사실 기록' };
    const plan = await readWorkPlan(client, project, (await save('saveWorkPlanDraft', { documentRef: planDoc, designRef, screenReviewRefs: [], tasks: [task], reason: '계획' })).ref);
    const pr = newWorkPlanDecision(project, await readWorkPlanDecision(client, project, plan), session, 1, 'REVIEW'); pr.items = pr.items.map(i => ({ ...i, outcome: 'ACCEPTED', reason: '시험 검수' })); pr.outcome = 'ACCEPTED'; pr.reason = '시험 검수'; pr.pending = prepareWorkPlanDecision(pr, session); await sendWorkPlanDecision(client, pr, session, yes);
    const pc = newWorkPlanDecision(project, await readWorkPlanDecision(client, project, plan), session, 1, 'CONFIRM'); pc.acknowledged = true; pc.pending = prepareWorkPlanDecision(pc, session); await sendWorkPlanDecision(client, pc, session, yes);
    const applied = (await qa.pool.query('SELECT id,application_version,snapshot_json,snapshot_hash FROM anvil.project_methodologies WHERE project_id=$1', [project])).rows[0];
    const applicationRef = { id: applied.id, version: Number(applied.application_version), contentHash: applied.snapshot_hash }, nodeId = applied.snapshot_json.graph.nodes.find((n: any) => n.role === 'STAGE_OWNER').nodeId;
    const buffer = newAssignmentDraft(project, session, 1, plan, 'FN01', applicationRef, nodeId), ref = () => ({ id: randomUUID(), version: 1, contentHash: 'a'.repeat(64) });
    buffer.input.reason = '임무'; buffer.input.definition.integrationResponsibility = '책임자 통합'; buffer.input.definition.requiredCapabilities = ['FILE_WRITE'];
    buffer.input.definition.allowedScopes = [{ sourceRootRef: ref(), mappingRef: null, observationRef: ref(), baselineRef: ref(), targets: [{ relativePath: 'src/a.ts', kind: 'FILE', access: 'WRITE', recursive: false }] }];
    const draft = await sendAssignmentDraft(client, prepareAssignmentWrite(buffer, session), designRef, session.csrfToken);
    const ar = newAssignmentDecision(draft, session, 1, 'REVIEW', []), input = ar.input as AssignmentContentReview; input.items = input.items.map(i => ({ ...i, outcome: 'ACCEPTED', reason: '검수' })); input.outcome = 'ACCEPTED'; input.reason = '실행 아님'; ar.acknowledged = true;
    const reviewed = await sendAssignmentDecision(client, prepareAssignmentDecision(ar, session), draft, session);
    const ac = newAssignmentDecision(draft, session, 1, 'CONFIRM', [reviewed.ref]); ac.input.reason = '확정'; ac.acknowledged = true;
    const assignment = await sendAssignmentDecision(client, prepareAssignmentDecision(ac, session), draft, session);
    const coordinator = await save('defineProjectRole', { kind: 'COORDINATOR', stageRef: null, parentRoleRef: null, reason: '총괄' }), role = await save('defineProjectRole', { kind: 'STAGE_OWNER', stageRef: { applicationRef, nodeId }, parentRoleRef: coordinator.ref, reason: '단계책임' });
    const connection = await qa.define(), reservation = { connectionKind: 'REGISTERED_DEFINITION', assignmentRef: assignment.ref, roleRef: role.ref, connectionRef: connection.ref, existingSessionBindingRef: null, reason: '예약' };
    const binding = await save('bindResponsibleSession', reservation);
    assert.equal(binding.snapshot.connectionReadiness, 'REGISTERED_DEFINITION_ONLY'); assert.equal(binding.snapshot.executionAuthorized, false); assert.equal(binding.snapshot.dispatchPerformed, false);
    const next = await save('bindResponsibleSession', { ...reservation, existingSessionBindingRef: binding.ref }, { targetId: binding.ref.id, expectedVersion: 1 });
    assert.equal(next.ref.version, 2); assert.deepEqual(next.snapshot.sessionRef, binding.snapshot.sessionRef);
    assert.deepEqual((await qa.read(`role-bindings/${next.ref.id}/versions/2`)).snapshot, next.snapshot);
  } finally { await qa.close(); }
});
