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
import type { openDefinitionQa } from './definition-journey.ts';

/** confirmedAssignment에 필요한 자동 허용 연산. */
export const assignmentOperations = ['uploadArtifact', 'saveDocumentDraft', 'recordContentReview', 'confirmDocument', 'indexDesignDocument', 'saveWorkPlanDraft', 'confirmWorkPlan', 'prepareAssignment', 'reviewAssignmentContent', 'confirmAssignment'];

/** 설계·계획 문서부터 임무 확정까지 실제 API로 거친다. fromPlan이면 화면처럼 임무에 파일 범위를 넣지 않고 계획의 허용 파일에 맡긴다. */
export async function confirmedAssignment(qa: Awaited<ReturnType<typeof openDefinitionQa>>, files = ['src/a.ts'], fromPlan = false) {
  const { projectId: project, user, own, headers, app, save } = qa, session = { user: { id: user }, clientId: own.clientId, csrfToken: own.csrfToken }, yes = () => true;
  const client = new ApiClient(async (url, init) => {
    const body = init?.body, payload = body instanceof Blob ? Buffer.from(await body.arrayBuffer()) : body instanceof Uint8Array ? Buffer.from(body) : body as string | undefined;
    const r = await app.inject({ method: (init?.method ?? 'GET') as any, url: String(url), headers: { ...headers, ...init?.headers as Record<string, string> }, ...(payload == null ? {} : { payload }) });
    return new Response(r.body, { status: r.statusCode, headers: { 'content-type': String(r.headers['content-type'] ?? '') } });
  });
  const accept = async (ref: { id: string; version: number }) => {
    const review = newDocumentReview(project, (await readDocument(client, project, ref.id, ref.version)).document, user, 1);
    review.items = review.items.map(i => ({ ...i, outcome: 'ACCEPTED', reason: '시험 검수' })); review.outcome = 'ACCEPTED'; review.reason = '시험 검수'; review.pending = prepareDocumentReview(review, session); await sendDocumentReview(client, review, session, yes);
    const confirm = newDocumentConfirmation(project, (await readDocument(client, project, ref.id, ref.version)).document, user, 1);
    confirm.acknowledged = true; confirm.pending = prepareDocumentConfirmation(confirm, session); await sendDocumentConfirmation(client, confirm, session, yes);
  };
  const confirmed = async (formId: string, title: string, lead: string) => {
    const form = (await app.inject({ method: 'GET', url: `/api/v1/forms/${formId}/versions/1`, headers })).json(), draft = newDocument(project, form, user, 1), text = [lead];
    for (const item of (form.definition as FormDefinition).items) {
      draft.content.sections.push({ itemId: item.itemId, anchor: 'line:' + (text.length + 1) }); text.push('## ' + item.title);
      if (item.valueType === 'TEXT') text.push('시험 내용과 검수 조건이다.');
      else text.push('| ' + item.fields.map(f => f.fieldId).join(' | ') + ' |', '| ' + item.fields.map(() => '---').join(' | ') + ' |', '| ' + item.fields.map((_, n) => '값' + n).join(' | ') + ' |');
    }
    Object.assign(draft, { title, body: text.join('\n'), reason: '시험 선행', dirty: true });
    const ref = await continueDocumentSave(client, await prepareDocumentSave(draft, session), session, () => {}, yes);
    await accept(ref); return ref;
  };
  const designRef = await confirmed('a6f30000-0000-4000-8000-000000000002', '시험 설계', '# D11 책임 준비'), planDoc = await confirmed('a6f30000-0000-4000-8000-000000000004', '시험 계획', '# FN01 예약 준비');
  const index = await save('indexDesignDocument', { documentRef: designRef, items: [{ localCode: 'D11', title: '책임 준비', anchor: 'line:1' }], screens: [], reason: '설계 연결' }, { targetId: designRef.id, expectedVersion: 1 });
  const task = { taskCode: 'FN01', type: 'FUNCTION', title: '예약 준비', purpose: '예약 확인', designRefs: [{ kind: 'DESIGN_ITEM', id: index.designItems[0].id, versionRef: designRef, localCode: 'D11', anchor: 'line:1' }], screenRefs: [], ownerRole: '단계책임자', inputs: ['확정 설계'], outputs: ['준비 기록'], included: ['예약'], excluded: ['실행'], allowedFileRefs: files, startPrerequisites: [], acceptancePrerequisites: [], steps: ['검토'], testCases: ['NORMAL', 'IMPORTANT_FAILURE', 'DIRECT_IMPACT'].map((kind, n) => ({ id: 'T' + n, kind, steps: ['확인'], expected: '실행 아님', environment: 'WSL' })), acceptanceCriteria: ['원문 보존'], evidenceRequirements: ['불변 ref'], rollback: '새 버전', recoveryNotes: '현재 사실 기록' };
  const confirmPlan = async (plan: Awaited<ReturnType<typeof readWorkPlan>>) => {
  const pr = newWorkPlanDecision(project, await readWorkPlanDecision(client, project, plan), session, 1, 'REVIEW'); pr.items = pr.items.map(i => ({ ...i, outcome: 'ACCEPTED', reason: '시험 검수' })); pr.outcome = 'ACCEPTED'; pr.reason = '시험 검수'; pr.pending = prepareWorkPlanDecision(pr, session); await sendWorkPlanDecision(client, pr, session, yes);
  const pc = newWorkPlanDecision(project, await readWorkPlanDecision(client, project, plan), session, 1, 'CONFIRM'); pc.acknowledged = true; pc.pending = prepareWorkPlanDecision(pc, session); await sendWorkPlanDecision(client, pc, session, yes);
  };
  const plan = await readWorkPlan(client, project, (await save('saveWorkPlanDraft', { documentRef: planDoc, designRef, screenReviewRefs: [], tasks: [task], reason: '계획' })).ref); await confirmPlan(plan);
  /** 설계를 고치는 제안부터 새 설계·새 계획의 확정까지 거친다. 적용은 하지 않는다. */
  let now = { designRef, planRef: plan.ref };
  const changeDesign = async () => {
    const before = now.designRef, d = (await readDocument(client, project, before.id, before.version)).document, content = { ...d.content, attachments: before.version % 2 ? [(await readDocument(client, project, planDoc.id, planDoc.version)).document.content.body] : [] };
    const { proposal } = await save('proposeDocumentChange', { baseRef: before, proposedContent: content, reason: '설계 변경', sourceRefs: [] }, { targetId: before.id, expectedVersion: before.version });
    const { change, impact } = await save('proposeDesignChange', { beforeRef: before, afterProposalRef: proposal.id, reason: '설계 변경', sourceRefs: [] });
    const ref = (await save('saveDocumentDraft', { title: d.title, formRef: d.formRef, stageNodeRef: d.stageNodeRef, content, importCandidateRef: null, proposalRef: proposal.id, reason: '제안 반영' }, { targetId: before.id, expectedVersion: before.version })).ref; await accept(ref);
    const next = await save('indexDesignDocument', { documentRef: ref, items: [{ localCode: 'D11', title: '책임 준비', anchor: 'line:1' }], screens: [], reason: '설계 연결' }, { targetId: ref.id, expectedVersion: ref.version });
    const nextPlan = await readWorkPlan(client, project, (await save('saveWorkPlanDraft', { documentRef: planDoc, designRef: ref, screenReviewRefs: [], tasks: [{ ...task, designRefs: [{ ...task.designRefs[0], id: next.designItems[0].id, versionRef: ref }] }], reason: '새 설계 연결' }, { targetId: now.planRef.id, expectedVersion: now.planRef.version })).ref); await confirmPlan(nextPlan);
    now = { designRef: ref, planRef: nextPlan.ref }; return { change, impact, beforeRef: before, designRef: ref, planRef: nextPlan.ref };
  };
  const applied = (await qa.pool.query('SELECT id,application_version,snapshot_json,snapshot_hash FROM anvil.project_methodologies WHERE project_id=$1', [project])).rows[0];
  const applicationRef = { id: applied.id, version: Number(applied.application_version), contentHash: applied.snapshot_hash }, nodeId = applied.snapshot_json.graph.nodes.find((n: any) => n.role === 'STAGE_OWNER').nodeId;
  const edits = new Map<string, () => Promise<void>>(), edit = (ref: { id: string }) => edits.get(ref.id)!();
  /** 같은 계획의 업무로 임무를 하나 더 확정한다. */
  const assign = async (nodeId: string, path: string, goal?: string, parentAssignmentRef: { id: string; version: number; contentHash: string } | null = null) => {
  const buffer = newAssignmentDraft(project, session, 1, plan, 'FN01', applicationRef, nodeId), ref = () => ({ id: randomUUID(), version: 1, contentHash: 'a'.repeat(64) });
  buffer.input.reason = '임무'; if (goal) buffer.input.definition.goal = goal; buffer.input.definition.integrationResponsibility = '책임자 통합'; buffer.input.definition.requiredCapabilities = ['FILE_WRITE'];
  buffer.input.definition.parentAssignmentRef = parentAssignmentRef;
  if (!fromPlan) buffer.input.definition.allowedScopes = [{ sourceRootRef: ref(), mappingRef: null, observationRef: ref(), baselineRef: ref(), targets: [{ relativePath: path, kind: 'FILE', access: 'WRITE', recursive: false }] }];
  const draft = await sendAssignmentDraft(client, prepareAssignmentWrite(buffer, session), designRef, session.csrfToken);
  const ar = newAssignmentDecision(draft, session, 1, 'REVIEW', []), input = ar.input as AssignmentContentReview; input.items = input.items.map(i => ({ ...i, outcome: 'ACCEPTED', reason: '검수' })); input.outcome = 'ACCEPTED'; input.reason = '실행 아님'; ar.acknowledged = true;
  const reviewed = await sendAssignmentDecision(client, prepareAssignmentDecision(ar, session), draft, session);
  const ac = newAssignmentDecision(draft, session, 1, 'CONFIRM', [reviewed.ref]); ac.input.reason = '확정'; ac.acknowledged = true;
  const assignment = await sendAssignmentDecision(client, prepareAssignmentDecision(ac, session), draft, session);
  /** 확정한 뒤 임무 내용을 새 초안으로 고친다. */
  edits.set(assignment.ref.id, async () => { buffer.ref = buffer.input.baseRef = draft.ref; buffer.result = null; buffer.pending = null; buffer.input.definition.goal += ' 변경'; await sendAssignmentDraft(client, prepareAssignmentWrite(buffer, session), designRef, session.csrfToken); });
  return { assignment, definition: buffer.input.definition };
  };
  return { changeDesign, ...await assign(nodeId, files[0]!), applicationRef, nodeId, assign, edit, nodes: applied.snapshot_json.graph.nodes as { nodeId: string; role: string; kind: string; mode: string; approvalBoundary: string[] }[] };
}
