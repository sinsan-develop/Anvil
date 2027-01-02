import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { missionBodyHash, missionExchangeBytes, type MissionBody, type MissionEvent, type MissionReply } from '../../../contracts/runtime/agent-mission-v1.ts';
import type { openWriterQa } from './writer-journey.ts';

type Writer = Awaited<ReturnType<typeof openWriterQa>>;
export const missionOperations = ['requestAgentMission', 'reviewAgentMission', 'requestAgentWork', 'stopAgentMission', 'decideAgentMissionApproval', 'startAgentRun'];
export const understanding = { purpose: '예약을 확인한다', baseline: '확정 설계', decisions: '없음', currentPosition: '시작 전', gaps: '없음', nextAction: '설계를 읽는다' };
/** 등록 키로 서명하는 PC의 임무 왕복과, 화면이 보내는 두 명령. */
export function missionQa(w: Writer) {
  const { qa } = w;
  const send = async (body: MissionBody, change: Record<string, unknown> = {}, tamper = body) => {
    const request = { schemaVersion: 1, purpose: 'MISSION_EXCHANGE', installationId: qa.access.installationId, projectId: qa.projectId, registrationRef: w.registration, bodyHash: missionBodyHash(body), nonce: randomBytes(32).toString('base64url'), issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30_000).toISOString(), ...change };
    return w.post('missions', { request, signature: w.signed(missionExchangeBytes(request)), body: tamper });
  };
  const exchange = async (body: MissionBody = { missionRef: null, events: [] }) => { const r = await send(body); assert.equal(r.statusCode, 200, r.body); return r.json() as MissionReply; };
  const event = (sequence: number, kind: MissionEvent['kind'], payload: object = {}) => ({ sequence, eventId: randomUUID(), kind, at: new Date().toISOString(), payload }) as MissionEvent;
  const answered = (sequence: number) => event(sequence, 'ANSWERED', { text: JSON.stringify(understanding), commands: 1, declined: 0, fileChanges: 0 });
  const evidence = (sequence: number, change: Record<string, unknown> = {}, exitCode: number | null = 0) => { const at = new Date().toISOString(), h = 'a'.repeat(64); return event(sequence, 'EVIDENCE', { files: [{ path: 'src/a.ts', before: null, after: h }], checks: [{ command: 'npm test', startedAt: at, finishedAt: at, exitCode, output: 'ok', outputHash: h }], commit: null, agent: { version: '0.172.0', model: 'm' }, ...change }); };
  const changes = (sequence: number, files: object[] = [{ path: 'src/a.ts', change: 'ADDED', diff: '@@ -0,0 +1,1 @@\n+새 줄', omitted: null }]) => event(sequence, 'CHANGES', { files });
  const human = (operation: string, payload: Record<string, unknown>, extra = {}) => { const body = qa.command(operation, payload, extra); return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/agent-missions`, headers: { ...qa.headers, 'idempotency-key': body.commandId }, payload: body }); };
  const request = (assignmentRef: any, contextBundleRef: any = null) => human('requestAgentMission', { assignmentRef, contextBundleRef });
  const review = (missionRef: any, decision: string, reason = '') => human('reviewAgentMission', { missionRef, decision, reason });
  const work = (assignmentRef: any, understandingRef: any, checks = ['npm test']) => human('requestAgentWork', { assignmentRef, understandingRef, checks });
  /** 이어서 할 임무들을 한 번에 시작한다. */
  const run = (steps: { assignmentRef: any; understandingRef: any; checks?: string[] }[], more: object = {}) => human('startAgentRun', { steps: steps.map(s => ({ checks: ['npm test'], ...s })), minutes: 30, calls: 50, auto: false, ...more });
  const runs = async () => { const r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-runs`, headers: qa.headers }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  /** 받은 파일 작업을 증거까지 붙여 끝낸다. */
  const finish = async (mission: any, exitCode: number | null = 0, commands = 1) => { const { snapshot, ref } = mission, h = 'a'.repeat(64); return exchange({ missionRef: ref, events: [event(1, 'DELIVERED'), event(2, 'RECEIVED'), evidence(3, { files: snapshot.targets.map((path: string) => ({ path, before: null, after: h })) }, exitCode), event(4, 'ANSWERED', { text: '끝', commands, declined: 0, fileChanges: 1 })] }); };
  const stop = (missionRef: any) => human('stopAgentMission', { missionRef });
  const decide = (missionRef: any, approvalId: string, decision: string) => human('decideAgentMissionApproval', { missionRef, approvalId, decision });
  /** 이해 확인을 통과시킨다. */
  const understood = async (assignmentRef: any) => { const made = await w.ok(request(assignmentRef)), { ref } = made.data; await exchange({ missionRef: ref, events: [event(1, 'DELIVERED'), event(2, 'RECEIVED'), answered(3)] }); await w.ok(review(ref, 'ACCEPTED')); return ref; };
  /** 정한 파일의 쓰기 권한을 활성까지 만든다. */
  let last: string[] = [];
  const active = async (paths: string[], before: any = null) => { const same = before && last.join() === paths.join(); last = paths; const sourceScopes = [{ ...w.scopes[0]!, targets: paths.map(relativePath => ({ relativePath, kind: 'FILE', access: 'WRITE', recursive: false })) }]; /* 같은 파일이면 방금 회수한 상태에서 바로 예약한다. */ if (!same) await w.ok(w.establish(before?.ref ?? null, (before?.snapshot.authorityEpoch ?? 0) + 1, sourceScopes)); const head = same ? before : await w.answer(); await w.ok(w.reserve(head.ref, undefined, sourceScopes)); return w.answer(); };
  /** 쓰기 권한 회수를 요청한다. */
  const revoke = async () => w.revoke((await w.poll()).head);
  /** 회수를 요청한 뒤 PC가 확인하고, 다른 파일로 다시 받는다. */
  const again = async (paths: string[]) => active(paths, await w.answer());
  const list = async (assignmentId: string) => { const r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions?assignmentId=${assignmentId}`, headers: qa.headers }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const read = (missionId: string, projectId = qa.projectId) => qa.app.inject({ method: 'GET', url: `/api/v1/projects/${projectId}/agent-missions/changes?missionId=${missionId}`, headers: qa.headers });
  /** 끝난 파일 작업의 검수 초안 */
  const draft = (assignmentRef: any, subjectRef: any) => human('requestAgentMission', { assignmentRef, subjectRef });
  const get = async (path: string) => { const r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions/${path}`, headers: qa.headers }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const drafts = (assignmentId: string) => get(`drafts?assignmentId=${assignmentId}`), recent = () => get('recent');
  return { draft, drafts, recent, send, exchange, event, answered, evidence, changes, read, human, request, review, work, run, runs, finish, stop, decide, understood, active, revoke, again, list };
}
