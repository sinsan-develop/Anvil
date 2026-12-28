import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writerRuntimeRef } from '../../../apps/server/modules/executions/writer-authority-source.ts';
import { openWriterQa, runtime } from '../support/writer-journey.ts';

test('등록한 PC의 서명으로 경계 확인, 예약, 활성, 회수가 이어지고 두 번째 예약은 거절된다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    assert.equal((await w.ok(w.establish(null))).data.status, 'WRITER_AUTHORITY_INTENT_RECORDED');
    const empty = await w.answer(); assert.equal(empty.snapshot.phase, 'EMPTY_AT');
    assert.notEqual((await w.reserve(empty.ref, { ...writerRuntimeRef(runtime), contentHash: 'c'.repeat(64) })).statusCode, 200);
    await w.ok(w.reserve(empty.ref));
    const reserved = (await w.poll()).head; assert.equal(reserved.snapshot.phase, 'RESERVED');
    assert.notEqual((await w.reserve(reserved.ref)).statusCode, 200);
    const active = await w.answer(); assert.equal(active.snapshot.phase, 'ACTIVE');
    const left = Date.parse(active.snapshot.expiresAt) - Date.now(); assert.ok(left > 120_000 && left <= 600_000, String(left));
    assert.notEqual((await w.establish(active.ref)).statusCode, 200);
    await w.ok(w.revoke(active));
    // 아직 끝나지 않은 프로세스가 있으면 회수되지 않고 계속 막혀 있다.
    const [stop] = (await w.poll()).requests, waiting = await w.post('writer-observations', w.observation(stop!, { schemaVersion: 1, runtime, trackedProcesses: 1, writeGate: 'CLOSED' }));
    assert.equal(waiting.statusCode, 412, waiting.body); assert.equal(waiting.json().code, 'WRITER_NOT_CONFIRMED'); assert.equal((await w.poll()).head.snapshot.phase, 'RECLAIM_PENDING');
    const reclaimed = await w.answer(); assert.equal(reclaimed.snapshot.phase, 'RECLAIMED_AT');
    const view = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/writer-authorities/current`, headers: qa.headers });
    assert.equal(view.statusCode, 200, view.body); assert.equal(view.json().head.snapshot.phase, 'RECLAIMED_AT');
    await w.ok(w.reserve(reclaimed.ref));
  } finally { await qa.close(); }
});
