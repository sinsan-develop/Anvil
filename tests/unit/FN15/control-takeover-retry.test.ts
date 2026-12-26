import assert from 'node:assert/strict';
import test from 'node:test';
import { ControlTakeovers } from '../../../apps/server/modules/control-handoff/control-takeover.ts';

const id = '00000000-0000-4000-8000-000000000001', request = { schemaVersion: 1, commandId: id, clientId: id, expectedGeneration: 1, expectedVersion: 1, endPreviousSession: true, reason: '이어서 작업' };
const deadlock = () => Object.assign(Error('deadlock detected'), { code: '40P01' });
/** DB가 차례로 이 오류들을 내고, 다 쓰면 성공한다. */
function takeovers(errors: Error[]) {
  const sent: string[] = [], db = { query: async (_sql: string, args: string[]) => { sent.push(args[4]!); const error = errors.shift(); if (error) throw error; return { rows: [{ value: { result: { status: 'APPLIED' }, endedSessionIds: [] } }] }; } };
  return { sent, value: new ControlTakeovers({ authenticated: (_t: string, _c: string, work: any) => work(db, { actorId: id, clientId: id, authSession: { id } }) } as any) };
}
test('PC 보고와 겹쳐 DB가 이어받기를 취소하면 같은 요청을 한 번만 다시 보낸다', async () => {
  const once = takeovers([deadlock()]); assert.deepEqual(await once.value.take('t', 'c', id, request), { status: 'APPLIED' }); assert.equal(once.sent.length, 2); assert.equal(once.sent[0], once.sent[1]);
  const twice = takeovers([deadlock(), deadlock()]); await assert.rejects(twice.value.take('t', 'c', id, request), /deadlock/); assert.equal(twice.sent.length, 2);
  const other = takeovers([Error('다른 장애')]); await assert.rejects(other.value.take('t', 'c', id, request), /다른 장애/); assert.equal(other.sent.length, 1);
});
