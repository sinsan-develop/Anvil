import assert from 'node:assert/strict';
import { test } from 'node:test';
import { methodContentReviewCriteria } from '../../../apps/server/modules/methodologies/content-review.ts';
import { canonicalJson } from '../../../contracts/canonical.ts';
import type { MethodologyGraph, MethodologyNode } from '../../../contracts/methodologies.ts';
import { runMethodologyCopyApplicationScenario } from './methodology-copy-application-scenario.ts';
import { openStageB } from './stage-b-context.ts';

const same = (actual: unknown, expected: unknown) => assert.equal(canonicalJson(actual), canonicalJson(expected));
const builtins = ['1', '2', '3'].map(n => `a6f20000-0000-4000-8000-00000000000${n}`);

test('내장 방법론 세 종류는 문서·사용자 승인·보완 경로를 갖추고 프로젝트에 그대로 적용된다', { timeout: 60_000 }, async () => {
  const qa = await openStageB();
  try {
    const user = await qa.user('내장 선택');
    for (const id of builtins) {
      const method = (await user.get(`/api/v1/methodologies/${id}/versions/2`)).json(), graph = method.graph as MethodologyGraph;
      assert.ok(graph.nodes.some(node => node.outputs.some(item => item.required && item.reviewCriteria.length)), method.name + ' 필수 산출 문서');
      assert.ok(graph.nodes.some(node => node.role === 'USER' && node.kind === 'HUMAN'), method.name + ' 사람 판단 단계');
      assert.ok(graph.nodes.some(node => node.approvalBoundary.length), method.name + ' 승인 경계');
      assert.ok(graph.edges.some(edge => edge.kind === 'REWORK' && edge.condition && edge.retryPolicy), method.name + ' 보완 경로');
      const project = await user.createProject('내장 ' + method.name, method.ref);
      const applied = (await user.get(`/api/v1/projects/${project.id}/methodology-application`)).json();
      same(applied.snapshot, { name: method.name, purpose: method.purpose, graph, sourceRef: method.ref });
    }
  } finally { await qa.close(); }
});

test('내장 방법론을 복사·수정해 적용하면 이후 개정이 적용된 프로젝트를 바꾸지 않는다', { timeout: 60_000 }, async () => {
  const qa = await openStageB();
  try {
    const user = await qa.user('복사 수정');
    await runMethodologyCopyApplicationScenario({ app: qa.app(), session: { token: user.own.token, csrfToken: user.own.csrfToken, clientId: user.own.clientId, user: { id: user.id } }, origin: qa.origin, assertCurrent() {} });
  } finally { await qa.close(); }
});

test('사람 판단·분기·합류·재작업을 직접 정의해 확정·적용하고 앱을 다시 열어도 같다', { timeout: 60_000 }, async () => {
  const qa = await openStageB();
  try {
    const user = await qa.user('직접 정의');
    const form = (await user.get('/api/v1/forms/a6f30000-0000-4000-8000-000000000001/versions/1')).json().ref;
    const node = (nodeId: string, kind: MethodologyNode['kind'], extra: Partial<MethodologyNode> = {}): MethodologyNode => ({
      nodeId, name: '단계 ' + nodeId, purpose: '직접 정의한 단계', kind, position: { x: 0, y: 0 }, role: kind === 'JOIN' ? 'STAGE_OWNER' : 'USER', inputs: [], outputs: [],
      taskScope: { included: ['검토'], excluded: ['배포'] }, completionCriteria: ['사람이 확인'], approvalBoundary: [], mode: 'CASE_BY_CASE', limitPolicyRef: null, recordRequirements: ['결정 이유'], ...extra,
    });
    const chosen = (value: string) => ({ fieldRef: { nodeId: 'PICK', field: 'USER_DECISION' as const }, operator: 'EQ' as const, value });
    const edge = (edgeId: string, fromNodeId: string, toNodeId: string, kind: MethodologyGraph['edges'][number]['kind'], condition: MethodologyGraph['edges'][number]['condition'] = null) => ({ edgeId, fromNodeId, toNodeId, kind, condition, reason: edgeId + ' 이유' });
    const graph: MethodologyGraph = {
      nodes: [
        node('REQ', 'HUMAN', { outputs: [{ itemId: 'REQ.OUT', formRef: form, required: true, reviewCriteria: ['범위 확인'] }] }), node('PICK', 'DECISION'),
        node('SCREEN', 'HUMAN'), node('DATA', 'HUMAN'), node('MERGE', 'JOIN', { joinRule: { mode: 'ALL' } }), node('ACCEPT', 'HUMAN', { approvalBoundary: ['사용자 인수'] }),
      ],
      edges: [
        edge('start', 'REQ', 'PICK', 'SEQUENCE'), edge('to-screen', 'PICK', 'SCREEN', 'BRANCH', chosen('SCREEN')), edge('to-data', 'PICK', 'DATA', 'BRANCH', chosen('DATA')),
        edge('screen-in', 'SCREEN', 'MERGE', 'JOIN'), edge('data-in', 'DATA', 'MERGE', 'JOIN'), edge('finish', 'MERGE', 'ACCEPT', 'SEQUENCE'),
        { ...edge('again', 'ACCEPT', 'REQ', 'REWORK', { fieldRef: { nodeId: 'ACCEPT', field: 'REVIEW_OUTCOME' }, operator: 'EQ', value: 'REWORK' }), retryPolicy: { maxAttempts: 3, onExhausted: 'USER_DECISION', counting: 'SAME_FAILURE_FINGERPRINT' } },
      ], entryNodeId: 'REQ', terminalNodeIds: ['ACCEPT'],
    };
    const save = async (name: string, value: MethodologyGraph) => {
      const r = await user.common('saveMethodologyDraft', null, 0, { name, purpose: '직접 정의', scope: 'USER_COMMON', graph: value, reason: '새로 정의' });
      assert.equal(r.statusCode, 200, r.body); return r.json().data.ref;
    };
    const review = (ref: { id: string; version: number }) => user.common('recordContentReview', ref.id, ref.version, { targetKind: 'METHODOLOGY', targetRef: ref, criteriaVersion: 1, outcome: 'ACCEPTED', reason: '직접 확인', items: methodContentReviewCriteria.items.map(({ criterionId }) => ({ criterionId, outcome: 'ACCEPTED', evidenceRefs: [], reason: '확인' })) });

    // 합류할 선행이 하나뿐인 초안은 보관하되 확정할 수 없다.
    const broken = structuredClone(graph); broken.edges = broken.edges.filter(item => item.edgeId !== 'data-in');
    const draft = await save('합류 선행 부족', broken), draftView = (await user.get(`/api/v1/methodologies/${draft.id}/versions/1`)).json();
    assert.equal(draftView.validation.validForConfirmation, false);
    assert.ok(draftView.validation.issues.some((item: { code: string }) => item.code === 'JOIN_PREDECESSORS_REQUIRED'));
    const draftReview = await review(draft);
    const refused = await user.common('confirmMethodology', draft.id, 1, { versionRef: draft, reviewRefs: draftReview.statusCode === 200 ? [draftReview.json().data.reviewRef] : [] });
    assert.equal(refused.statusCode, 422, refused.body);
    assert.equal((await user.get(`/api/v1/methodologies/${draft.id}/versions/1`)).json().confirmation, null);

    const ref = await save('직접 정의한 방법론', graph), reviewed = await review(ref);
    assert.equal(reviewed.statusCode, 200, reviewed.body);
    const confirmed = await user.common('confirmMethodology', ref.id, 1, { versionRef: ref, reviewRefs: [reviewed.json().data.reviewRef] });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    const project = await user.createProject('직접 정의 적용', ref);
    await qa.reopen();
    same((await user.get(`/api/v1/projects/${project.id}/methodology-application`)).json().snapshot, { name: '직접 정의한 방법론', purpose: '직접 정의', graph, sourceRef: ref });
    const view = (await user.get(`/api/v1/methodologies/${ref.id}/versions/1`)).json();
    same(view.graph, graph); assert.equal(view.confirmation.decision, 'CONFIRMED');
  } finally { await qa.close(); }
});
