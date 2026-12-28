import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openWriterQa } from '../support/writer-journey.ts';

test('등록 절차의 기한이 지나도 등록한 PC로 연장·회수·재예약을 하고, 신뢰를 해제하면 모두 거절한다', async () => {
  const w = await openWriterQa(45_000), { qa } = w;
  const idle = (seconds: number) => qa.pool.query("UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()+$3*interval '1 second' WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL", [qa.user, qa.own.clientId, seconds]);
  try {
    await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref)); await idle(240);
    const active = await w.answer(); assert.equal(active.snapshot.phase, 'ACTIVE');
    // 활성 기한은 등록 기한이 아니라 로그인 기한(240초)까지다.
    assert.ok(Date.parse(active.snapshot.expiresAt) > w.registrationExpiresAt + 60_000);
    await sleep(Math.max(0, w.registrationExpiresAt - Date.now()) + 1_500); await idle(1800);
    const { requests } = await w.poll(); assert.deepEqual(requests.map(r => r.snapshot.payload.stage), ['EXTEND', 'EXTEND']);
    const extended = await w.answer(); assert.equal(extended.snapshot.phase, 'ACTIVE'); assert.ok(Date.parse(extended.snapshot.expiresAt) > Date.parse(active.snapshot.expiresAt) + 60_000);
    await w.ok(w.revoke(extended)); const reclaimed = await w.answer(); assert.equal(reclaimed.snapshot.phase, 'RECLAIMED_AT');
    await w.ok(w.reserve(reclaimed.ref)); const again = await w.poll(); assert.equal(again.head.snapshot.phase, 'RESERVED'); assert.equal(again.requests.length, 2);
    await qa.save('revokeConnector', { connectorRef: w.connectorRef, reason: '신뢰 해제' }, { targetId: w.connectorRef.id, expectedVersion: w.connectorRef.version });
    assert.equal((await w.post('writer-observations', w.observation(again.requests[0]!))).json().code, 'WRITER_REGISTRATION_CONFLICT');
    const stopped = await w.revoke(again.head); assert.notEqual(stopped.statusCode, 200); assert.equal(stopped.json().code, 'WRITER_REGISTRATION_CONFLICT', stopped.body);
  } finally { await qa.close(); }
});
