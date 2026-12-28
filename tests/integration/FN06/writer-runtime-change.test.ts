import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WriterConnectorService } from '../../../apps/server/modules/executions/writer-authority-source.ts';
import { openWriterQa, registerPc, runtime } from '../support/writer-journey.ts';

test('서버와 PC의 실행 정보가 함께 바뀌면 옛 경계로는 예약하지 못하고, 해제한 뒤 다시 연결하면 이어서 쓴다', async () => {
  const before = { ...runtime }, requests = WriterConnectorService.prototype.requests; let running!: WriterConnectorService;
  WriterConnectorService.prototype.requests = function (body) { running = this; return requests.call(this, body); };
  const w = await openWriterQa(), { qa } = w;
  try {
    await w.ok(w.establish(null)); const old = await w.answer(); assert.equal(old.snapshot.phase, 'EMPTY_AT');
    // 같은 사용자 요청이 실행 정보를 바꾸기 전에는 준비된다는 것도 따로 확인한다.
    const choices = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/native-boundary-preparation-options`, headers: qa.headers }); assert.equal(choices.statusCode, 200, choices.body);
    // 새 설정으로 앱을 다시 켠 것과 같다. 화면과 PC의 요청이 모두 새 실행 정보로 만든 서비스로 간다.
    WriterConnectorService.prototype.requests = requests; Object.assign(runtime, { helperSourceSha256: 'c'.repeat(64) });
    const next = new WriterConnectorService(running.access, runtime), through = (from: object, to: any) => { for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(from))) if (name !== 'constructor' && typeof to[name] === 'function') Object.defineProperty(from, name, { value: to[name].bind(to) }); };
    through(running, next); through(running.preparations, next.preparations);
    // PC 연결은 이어지지만 실행 준비는 막힌다.
    assert.deepEqual((await w.poll()).head, old);
    const refused = await w.reserve(old.ref); assert.equal(refused.statusCode, 503, refused.body); assert.equal(refused.json().code, 'NATIVE_SOURCE_UNAVAILABLE');
    assert.deepEqual((await w.poll()).head, old);
    await w.disconnect(); const again = await registerPc(qa, undefined, w.host);
    await again.ok(again.establish(old.ref, 2)); const empty = await again.answer(); assert.equal(empty.snapshot.phase, 'EMPTY_AT'); assert.equal(empty.snapshot.authorityEpoch, 2);
    await again.ok(again.reserve(empty.ref)); assert.equal((await again.answer()).snapshot.phase, 'ACTIVE');
  } finally { WriterConnectorService.prototype.requests = requests; Object.assign(runtime, before); await qa.close(); }
});
