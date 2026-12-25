import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missionRef, readMissionSnapshot, understandingChecks, understandingItems } from '../../../contracts/runtime/agent-mission-v1.ts';
import { takeoverRecord } from '../../../apps/server/modules/executions/mission-takeover.ts';
import { missionPrompt, workPrompt } from '../../../apps/server/modules/executions/mission-prompt.ts';

const h = 'a'.repeat(64), at = '2026-12-25T01:00:00.000Z', definition: any = { purpose: 'p', goal: 'g', ownerRole: '단계책임자', inputs: [], outputs: [], included: [], excluded: [], acceptanceCriteria: ['원문 보존'], verificationRequirements: [], integrationResponsibility: 'i', allowedScopes: [{ targets: [{ relativePath: 'src/a.ts', access: 'WRITE' }] }] };
const row = (mode: 'READ' | 'WORK', events: any[], more: object = {}) => ({ snapshot: { mode, requestedAt: at }, expired: false, events, review: null, ...more }) as any;
const evidence = (exitCode: number | null) => ({ kind: 'EVIDENCE', at, payload: { files: [{ path: 'src/a.ts', before: null, after: h }], checks: [{ command: 'npm test', exitCode }] } });

test('저장된 기록만으로 끝난 일, 끝나지 않은 일, 결정과 이유, 마지막 위치를 적는다', () => {
  const text = takeoverRecord([ // 최신이 앞이다
    row('WORK', [{ kind: 'DELIVERED', at, payload: {} }, { kind: 'BASELINE', at, payload: { files: [{ path: 'src/a.ts', hash: h }] } }, { kind: 'FAILED', at, payload: { code: 'RESULT_UNKNOWN' } }]),
    row('WORK', [evidence(0), { kind: 'ANSWERED', at, payload: { text: '바꿨다' } }], { review: { decision: 'REVISE', reason: '이름을 고친다', reviewedAt: at } }),
    row('READ', [{ kind: 'ANSWERED', at, payload: { text: '여섯 항목' } }], { review: { decision: 'ACCEPTED', reason: '', reviewedAt: at } }),
  ], definition);
  for (const part of ['여섯 항목', '이름을 고친다', 'src/a.ts', '종료 코드 0 · npm test', '원문 보존', 'RESULT_UNKNOWN']) assert.ok(text.includes(part), part);
  const gap = text.slice(text.indexOf('회수하지 못한 구간')); assert.ok(gap.includes('RESULT_UNKNOWN')); assert.equal(text.includes('회수하지 못한 구간\n(없음)'), false);
  // 오래된 것부터 적는다.
  assert.ok(text.indexOf('이름을 고친다') < text.lastIndexOf('RESULT_UNKNOWN'));
});
test('답 없이 기한이 지난 임무와, 멈춘 뒤 남은 프로세스는 회수하지 못한 구간으로 적는다', () => {
  const gap = (r: any) => { const t = takeoverRecord([r], definition); return t.slice(t.indexOf('회수하지 못한 구간')); };
  assert.match(gap(row('WORK', [{ kind: 'DELIVERED', at, payload: {} }], { expired: true })), /답을 받지 못했습니다/);
  assert.match(gap(row('WORK', [{ kind: 'STOPPED', at, payload: { processes: null } }])), /남은 프로세스를 확인하지 못했습니다/);
  assert.match(gap(row('WORK', [evidence(0), { kind: 'STOPPED', at, payload: { processes: 0 } }])), /\(없음\)/);
});
test('긴 답은 앞부분만 적고 줄였다고 밝힌다', () => {
  const text = takeoverRecord([row('READ', [{ kind: 'ANSWERED', at, payload: { text: '가'.repeat(20_000) } }], { review: { decision: 'ACCEPTED', reason: '', reviewedAt: at } })], definition);
  assert.ok(text.length < 12_000); assert.match(text, /앞부분만/);
});
test('이어받는 글과 작업 글에 기록을 넣고, 끝난 일을 다시 하지 말라고 적는다', () => {
  const base = { definition, context: null, previous: null };
  assert.equal(missionPrompt(base).includes('# 이전 세션의 기록'), false);
  for (const text of [missionPrompt({ ...base, record: '기록 원문' }), workPrompt({ ...base, understanding: 'u', targets: ['src/a.ts'], checks: ['npm test'], record: '기록 원문' })]) { assert.match(text, /# 이전 세션의 기록\n기록 원문/); assert.match(text, /끝난 일을 다시 하지/); }
});
test('이어받는 임무는 읽기 임무에만 있고 원문 해시에 묶인다', () => {
  const ref = { id: '11111111-1111-4111-8111-111111111111', version: 1, contentHash: h }, read: any = { schemaVersion: 1, purpose: 'AGENT_MISSION', missionId: ref.id, projectId: ref.id, mode: 'READ', assignmentRef: ref, contextBundleRef: null, previousRef: ref, registrationRef: ref, prompt: 'p', requestedAt: at, expiresAt: '2026-12-25T01:30:00.000Z' };
  const v = { ...read, takeover: { targets: ['src/a.ts'], record: 'r' } }; assert.deepEqual(readMissionSnapshot(v), v); assert.deepEqual(readMissionSnapshot(read), read);
  assert.notEqual(missionRef(v).contentHash, missionRef({ ...v, takeover: { ...v.takeover, record: 'x' } }).contentHash);
  for (const takeover of [null, { targets: ['../x'], record: 'r' }, { targets: ['src/a.ts'], record: '' }, { targets: ['src/a.ts'], record: 'r', extra: 1 }]) assert.throws(() => readMissionSnapshot({ ...read, takeover }));
});
test('여섯 항목을 모두 한 번씩 판정하고, 맞음이 아니면 이유가 있어야 한다', () => {
  const all = understandingItems.map(([code]) => ({ code, judgement: 'MATCH', reason: '' })) as any[]; assert.equal(understandingChecks(all), true);
  assert.equal(understandingChecks(all.map((c, n) => n ? c : { ...c, judgement: 'MISMATCH', reason: '다르다' })), true);
  for (const bad of [all.slice(1), [...all.slice(1), all[1]], all.map((c, n) => n ? c : { ...c, judgement: 'MISMATCH' }), all.map((c, n) => n ? c : { ...c, judgement: 'OK' }), null]) assert.equal(understandingChecks(bad), false);
});
