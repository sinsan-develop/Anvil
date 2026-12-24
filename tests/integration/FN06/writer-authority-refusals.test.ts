import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { WriterEvent } from '../../../contracts/runtime/project-writer-authority-v1.ts';
import { writerRequestReadBytes } from '../../../contracts/runtime/writer-connector-v1.ts';
import { openWriterQa, runtime } from '../support/writer-journey.ts';

test('잘못된 서명, 다른 키, 이미 쓴 요청, 바뀐 실행 파일은 상태를 바꾸지 못한다', async () => {
  const w = await openWriterQa(), { qa } = w, other = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
  try {
    await w.ok(w.establish(null)); const [first, second] = (await w.poll()).requests as [WriterEvent, WriterEvent];
    const refused = async (body: unknown, code: string) => { const r = await w.post('writer-observations', body); assert.notEqual(r.statusCode, 200); assert.equal(r.json().code, code, r.body); assert.equal((await w.poll()).requests.length, 2); };
    await refused(w.observation(first, undefined, {}, other), 'WRITER_PROOF_INVALID');
    await refused({ ...w.observation(first), signature: w.observation(second).signature }, 'WRITER_PROOF_INVALID');
    await refused(w.observation(first, { ...w.factsFor(first), runtime: { ...runtime, executableSha256: 'd'.repeat(64) } }), 'WRITER_RUNTIME_CHANGED');
    await refused(w.observation(first, undefined, { nonceDigest: second.snapshot.nonceDigest! }), 'WRITER_REQUEST_CONFLICT');
    await refused(w.observation(first, undefined, { registrationRef: { ...w.registration, id: randomUUID() } }), 'WRITER_REGISTRATION_CONFLICT');
    const request = w.readRequest(); for (const [body, signature] of [[request, w.signed(writerRequestReadBytes(request), other)], [w.readRequest({ issuedAt: new Date(Date.now() - 50_000).toISOString(), expiresAt: new Date(Date.now() - 1_000).toISOString() }), null]] as const) assert.equal((await w.post('writer-requests', { request: body, signature: signature ?? w.signed(writerRequestReadBytes(body)) })).statusCode, 403);
    const accepted = w.observation(first); assert.equal((await w.post('writer-observations', accepted)).statusCode, 200);
    assert.equal((await w.post('writer-observations', accepted)).json().code, 'WRITER_REQUEST_CONFLICT'); assert.equal((await w.poll()).requests.length, 1);
    // 요청한 로그인이 끝나면 PC 연결은 남지만 그 요청의 보고는 받지 않는다.
    await qa.pool.query('UPDATE anvil.auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND client_id=$2 AND revoked_at IS NULL', [qa.user, qa.own.clientId]);
    assert.equal((await w.post('writer-observations', w.observation(second))).json().code, 'WRITER_AUTH_REQUIRED');
  } finally { await qa.close(); }
});
