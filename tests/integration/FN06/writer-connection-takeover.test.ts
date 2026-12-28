import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAdmin, openWriterQa, registerPc } from '../support/writer-journey.ts';

const code = async (request: Promise<any>) => { const r = await request; assert.notEqual(r.statusCode, 200, r.body); return r.json().code as string; };
const active = async (w: Awaited<ReturnType<typeof openWriterQa>>) => { await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref)); return w.answer(); };
const current = async (w: Awaited<ReturnType<typeof openWriterQa>>) => (await w.qa.read('writer-authorities/current')).head;

test('같은 PC를 다시 등록하면 남은 쓰기 권한을 회수한 뒤 바로 새 경계를 확인하고 이어서 쓴다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    const old = await active(w); await w.disconnect(); assert.equal(await w.refused(), 'WRITER_REGISTRATION_REVOKED');
    // 끝난 등록의 권한도 화면에서는 보인다. 보여야 회수할지 정할 수 있다.
    assert.deepEqual(await current(w), old);
    const next = await registerPc(qa, undefined, w.host); assert.deepEqual(await next.poll().then(v => [v.head, v.requests]), [null, []]);
    assert.equal(await code(next.establish(old.ref, 2)), 'WRITER_CURRENT_CONFLICT'); assert.equal(await code(next.revoke(old)), 'WRITER_REGISTRATION_CONFLICT');
    // 같은 순간에 두 번 눌러도 한 번만 이어받는다.
    const both = await Promise.all([next.revoke(old, next.registration), next.revoke(old, next.registration)]); assert.deepEqual(both.map(r => r.statusCode).sort(), [200, 409], both.map(r => r.body).join());
    const pending = await current(w); assert.equal(pending.snapshot.phase, 'RECLAIM_PENDING'); assert.equal(pending.snapshot.authorityEpoch, 2); assert.deepEqual(pending.snapshot.registrationRef, next.registration);
    const reclaimed = await next.answer(); assert.equal(reclaimed.snapshot.phase, 'RECLAIMED_AT'); assert.equal(reclaimed.snapshot.leaseId, old.snapshot.leaseId);
    // 새 폴더의 경계를 확인하기 전에는 예약할 수 없다. 이전 경계가 만료되기를 기다리지는 않는다.
    assert.notEqual((await next.reserve(reclaimed.ref)).statusCode, 200);
    await next.ok(next.establish(reclaimed.ref, 3)); const empty = await next.answer(); assert.equal(empty.snapshot.phase, 'EMPTY_AT'); assert.equal(empty.snapshot.authorityEpoch, 3);
    await next.ok(next.reserve(empty.ref)); assert.equal((await next.answer()).snapshot.phase, 'ACTIVE');
  } finally { await qa.close(); }
});

test('다른 PC는 이전 PC가 회수한 뒤에만 이어받는다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    const old = await active(w), other = await registerPc(qa);
    assert.equal(await code(other.establish(old.ref, 2)), 'WRITER_PREVIOUS_PC_REQUIRED'); await w.disconnect();
    assert.equal(await code(other.establish(old.ref, 2)), 'WRITER_PREVIOUS_PC_REQUIRED'); assert.equal(await code(other.revoke(old, other.registration)), 'WRITER_PREVIOUS_PC_REQUIRED');
    const again = await registerPc(qa, undefined, w.host); await again.ok(again.revoke(old, again.registration)); const reclaimed = await again.answer();
    // 회수했어도 해제하지 않은 등록에서는 넘겨받지 못한다.
    assert.equal(await code(other.establish(reclaimed.ref, 3)), 'WRITER_REGISTRATION_CONFLICT'); await again.disconnect();
    assert.equal(await code(other.establish(reclaimed.ref, 4)), 'WRITER_AUTHORITY_INVALID');
    await other.ok(other.establish(reclaimed.ref, 3)); const empty = await other.answer(); assert.equal(empty.snapshot.phase, 'EMPTY_AT'); assert.deepEqual(empty.snapshot.registrationRef, other.registration);
  } finally { await qa.close(); }
});

test('폴더를 바꾸면 같은 등록으로 바로 다시 확인하고, 확인 전에 끊겨도 다음 연결이 같은 회차에서 잇는다', async () => {
  const w = await openWriterQa(), { qa } = w, moved = [{ ...w.scopes[0]!, targets: [{ relativePath: 'anvil/result.txt', kind: 'FILE', access: 'WRITE', recursive: false }] }];
  try {
    await w.ok(w.establish(null)); const first = await w.answer();
    assert.equal(await code(w.establish(first.ref, 2)), 'WRITER_CURRENT_CONFLICT');
    await w.ok(w.establish(first.ref, 2, moved)); assert.equal((await w.poll()).requests.length, 2); assert.deepEqual(await current(w), first);
    // 새 회차를 시작했으면 이전 경계로는 예약하지 못한다.
    assert.notEqual((await w.reserve(first.ref)).statusCode, 200); await w.disconnect();
    const next = await registerPc(qa, undefined, w.host); assert.deepEqual((await next.poll()).requests, []);
    await next.ok(next.establish(first.ref, 2)); const empty = await next.answer(); assert.equal(empty.snapshot.phase, 'EMPTY_AT'); assert.equal(empty.snapshot.authorityEpoch, 2); assert.deepEqual(empty.snapshot.registrationRef, next.registration);
    await next.ok(next.reserve(empty.ref)); assert.equal((await next.answer()).snapshot.phase, 'ACTIVE');
  } finally { await qa.close(); }
});

test('DB는 회차 건너뛰기, 이전 회차 쓰기, 해제하지 않은 등록에서 넘기기, 다른 PC의 회수를 직접 막는다', async () => {
  const w = await openWriterQa(), { qa } = w, admin = await openAdmin();
  /** 마지막 기록을 바꿔 새 기록으로 넣는다. 넘어가면 다음 검사(순서)에서 멈추므로 이유로 구별한다. */
  const columns = 'project_id,id,version,authority_epoch,sequence,kind,previous_ref,content_hash,payload_json,at,expires_at,lease_id,execution_id,execution_generation,subject_json,registration_ref,host_fingerprint,source_scopes_json,scope_hash,command_ref,authorization_receipt_ref,audit_ref,request_ref,nonce_digest';
  const put = async (change: Record<string, unknown>) => admin.query(`INSERT INTO anvil.project_writer_authority_events(${columns}) SELECT ${columns.split(',').map(c => 'n.' + c).join()} FROM (SELECT jsonb_populate_record(e,$2::jsonb) n FROM anvil.project_writer_authority_events e WHERE project_id=$1 ORDER BY authority_epoch DESC,sequence DESC LIMIT 1) x,LATERAL (SELECT (x.n).*) n`, [qa.projectId, JSON.stringify(change)]).then(() => 'SAVED', (e: Error) => e.message);
  try {
    const old = await active(w), other = await registerPc(qa), epoch = (n: number, r: { registration: unknown }, kind: string, fingerprint?: string) => put({ authority_epoch: n, registration_ref: r.registration, kind, ...(fingerprint ? { host_fingerprint: fingerprint } : {}) });
    const printOf = async (r: { registration: { id: string } }) => (await admin.query('SELECT expected_host_fingerprint f FROM anvil.connector_registrations WHERE id=$1', [r.registration.id])).rows[0].f as string;
    const denied = 'HEAD_HISTORY_CONFLICT'; assert.equal(await epoch(3, w, 'REVOKE_REQUESTED'), denied); assert.equal(await epoch(2, w, 'REVOKE_REQUESTED'), denied);
    await w.disconnect(); const next = await registerPc(qa, undefined, w.host), third = await registerPc(qa, undefined, w.host);
    assert.equal(await epoch(2, other, 'REVOKE_REQUESTED', await printOf(other)), denied, '다른 PC'); assert.equal(await epoch(2, other, 'REVOKE_REQUESTED', await printOf(w)), denied, '속인 지문');
    assert.equal(await epoch(2, next, 'BOUNDARY_OBSERVATION_REQUESTED'), denied, '권한이 남음'); assert.equal(await epoch(2, next, 'ACTIVATED'), denied, '다른 기록'); assert.equal(await epoch(2, next, 'REVOKE_REQUESTED'), 'WRITER_CHAIN_INVALID', '허용된 이어받기는 순서 검사로 넘어간다');
    await next.ok(next.revoke(old, next.registration)); const reclaimed = await next.answer();
    assert.equal(await epoch(1, w, 'REVOKE_REQUESTED'), denied, '이전 회차'); assert.equal(await epoch(3, third, 'BOUNDARY_OBSERVATION_REQUESTED'), denied, '해제하지 않은 등록');
    await assert.rejects(admin.query('UPDATE anvil.project_writer_authority_heads SET authority_epoch=authority_epoch+1,head_generation=head_generation+1 WHERE project_id=$1', [qa.projectId]));
    assert.deepEqual(await current(w), reclaimed);
  } finally { await admin.end(); await qa.close(); }
});
