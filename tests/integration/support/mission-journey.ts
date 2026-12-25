import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { missionBodyHash, missionExchangeBytes, type MissionBody, type MissionEvent, type MissionReply } from '../../../contracts/runtime/agent-mission-v1.ts';
import type { openWriterQa } from './writer-journey.ts';

type Writer = Awaited<ReturnType<typeof openWriterQa>>;
export const missionOperations = ['requestAgentMission', 'reviewAgentMission', 'requestAgentWork', 'stopAgentMission', 'decideAgentMissionApproval'];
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
  const human = (operation: string, payload: Record<string, unknown>, extra = {}) => { const body = qa.command(operation, payload, extra); return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/agent-missions`, headers: { ...qa.headers, 'idempotency-key': body.commandId }, payload: body }); };
  const request = (assignmentRef: any, contextBundleRef: any = null) => human('requestAgentMission', { assignmentRef, contextBundleRef });
  const review = (missionRef: any, decision: string, reason = '') => human('reviewAgentMission', { missionRef, decision, reason });
  const work = (assignmentRef: any, understandingRef: any, checks = ['npm test']) => human('requestAgentWork', { assignmentRef, understandingRef, checks });
  const stop = (missionRef: any) => human('stopAgentMission', { missionRef });
  const decide = (missionRef: any, approvalId: string, decision: string) => human('decideAgentMissionApproval', { missionRef, approvalId, decision });
  /** 이해 확인을 통과시킨다. */
  const understood = async (assignmentRef: any) => { const made = await w.ok(request(assignmentRef)), { ref } = made.data; await exchange({ missionRef: ref, events: [event(1, 'DELIVERED'), event(2, 'RECEIVED'), answered(3)] }); await w.ok(review(ref, 'ACCEPTED')); return ref; };
  /** 정한 파일의 쓰기 권한을 활성까지 만든다. */
  const active = async (paths: string[]) => { const sourceScopes = [{ ...w.scopes[0]!, targets: paths.map(relativePath => ({ relativePath, kind: 'FILE', access: 'WRITE', recursive: false })) }]; await w.ok(w.establish(null, 1, sourceScopes)); const head = await w.answer(); await w.ok(w.reserve(head.ref, undefined, sourceScopes)); return w.answer(); };
  const list = async (assignmentId: string) => { const r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/agent-missions?assignmentId=${assignmentId}`, headers: qa.headers }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  return { send, exchange, event, answered, evidence, human, request, review, work, stop, decide, understood, active, list };
}
