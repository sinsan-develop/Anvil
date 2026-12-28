import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWriterQa } from '../support/writer-journey.ts';

test('활성 권한은 PC가 물어볼 때 관측 두 개로 연장되고, 더 늘릴 수 없으면 기록을 쌓지 않는다', async () => {
  const w = await openWriterQa(), { qa } = w;
  const idle = (seconds: number) => qa.pool.query("UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()+$3*interval '1 second' WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL", [qa.user, qa.own.clientId, seconds]);
  try {
    await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref));
    // 시계를 돌릴 수 없으므로 로그인 기한을 줄여 남은 기한이 5분보다 짧은 활성 권한을 만든다.
    await idle(240); const active = await w.answer(); assert.equal(active.snapshot.phase, 'ACTIVE'); assert.ok(Date.parse(active.snapshot.expiresAt) - Date.now() <= 240_000);
    assert.deepEqual((await w.poll()).requests, []);
    await idle(1800); const { requests } = await w.poll(); assert.deepEqual(requests.map(r => r.snapshot.payload.stage), ['EXTEND', 'EXTEND']);
    assert.deepEqual((await w.poll()).requests.map(r => r.ref), requests.map(r => r.ref));
    const stopped = await w.post('writer-observations', w.observation(requests[0]!, { ...w.factsFor(requests[0]!), trackedProcesses: 0 }));
    if (requests[0]!.snapshot.payload.purpose === 'WRITER_AUTHORITY') { assert.equal(stopped.statusCode, 412, stopped.body); assert.equal(stopped.json().code, 'WRITER_NOT_CONFIRMED'); }
    const extended = await w.answer(); assert.equal(extended.snapshot.phase, 'ACTIVE'); assert.equal(extended.snapshot.leaseId, active.snapshot.leaseId); assert.equal(extended.snapshot.headGeneration, active.snapshot.headGeneration + 1);
    assert.ok(Date.parse(extended.snapshot.expiresAt) > Date.parse(active.snapshot.expiresAt) + 60_000);
    await w.ok(w.revoke(extended)); assert.equal((await w.answer()).snapshot.phase, 'RECLAIMED_AT');
  } finally { await qa.close(); }
});
