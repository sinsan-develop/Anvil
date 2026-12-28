import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { sourceFileBodyHash, sourceFileExchangeBytes, type SourceFileBody, type SourceFileReply } from '../../../contracts/runtime/source-file-v1.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { openAdmin, openWriterQa, registerPc } from '../support/writer-journey.ts';

const operations = ['requestSourceFile', 'linkDocumentSource', 'proposeDocumentSourceChange'], hash = 'c'.repeat(64);
type Pc = Pick<Awaited<ReturnType<typeof openWriterQa>>, 'registration' | 'signed' | 'post'>;
/** 등록 키로 서명하는 PC와, 화면이 보내는 명령. */
function files(w: Awaited<ReturnType<typeof openWriterQa>>) {
  const { qa } = w;
  const send = (body: SourceFileBody, pc: Pc = w, tamper = body) => { const request = { schemaVersion: 1, purpose: 'SOURCE_FILE_EXCHANGE', installationId: qa.access.installationId, projectId: qa.projectId, registrationRef: pc.registration, bodyHash: sourceFileBodyHash(body), nonce: randomBytes(32).toString('base64url'), issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30_000).toISOString() }; return pc.post('source-files', { request, signature: pc.signed(sourceFileExchangeBytes(request)), body: tamper }); };
  const exchange = async (report: SourceFileBody['report'] = null) => { const r = await send({ report }); assert.equal(r.statusCode, 200, r.body); return (r.json() as SourceFileReply).request; };
  const human = (payload: object) => { const body = qa.command('requestSourceFile', payload as any); return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/source-files`, headers: { ...qa.headers, 'idempotency-key': body.commandId }, payload: body }); };
  const ask = async (paths: string[]) => { const r = await human({ sourceRootId: w.scopes[0]!.sourceRootRef.id, paths }); assert.equal(r.statusCode, 200, r.body); return r.json().data.ref; };
  const read = (path: string, value = hash) => ({ path, result: 'READ' as const, bytes: 3, hash: value }), missing = (path: string) => ({ path, result: 'MISSING' as const, bytes: null, hash: null });
  const state = async (id: string) => { const r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/source-files/${id}`, headers: qa.headers }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  return { send, exchange, human, ask, read, missing, state };
}
const document = async (qa: any) => { await confirmedAssignment(qa); const d = (await qa.pool.query('SELECT document_id,version::int,content_hash FROM anvil.document_versions WHERE project_id=$1 ORDER BY document_id LIMIT 1', [qa.projectId])).rows[0]; return { id: d.document_id, version: d.version, contentHash: d.content_hash }; };

test('PC가 읽은 파일만 문서에 연결되고, 같은 관측으로 두 번 연결하지 못한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...operations]), { qa } = w, f = files(w), admin = await openAdmin(), root = w.scopes[0]!.sourceRootRef;
  try {
    const documentRef = await document(qa), link = (o: any, change: object = {}) => qa.send(qa.command('linkDocumentSource', { documentRef, sourceRootId: root.id, relativePath: o.relativePath, sourceSnapshotRef: o.observedSnapshotRef, blobHash: o.blobHash, reason: '원 소스 연결', ...change }));
    const options = async (extra: Record<string, string> = {}, mode: Record<string, string> = { mode: 'LINK', rootId: root.id }) => { const q = new URLSearchParams({ view: 'options', version: String(documentRef.version), contentHash: documentRef.contentHash, ...mode, ...extra }), r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/documents/${documentRef.id}/source-links?${q}`, headers: qa.headers }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
    const count = async () => (await admin.query('SELECT count(*)::int AS n FROM anvil.document_source_links WHERE project_id=$1', [qa.projectId])).rows[0].n;
    assert.deepEqual((await options()).items, []);

    const ref = await f.ask(['docs/a.md', 'docs/b.md', 'docs/none.md']); assert.equal((await f.state(ref.id)).files, null);
    const got = (await f.exchange())!; assert.deepEqual(got.ref, ref); assert.equal(got.snapshot.folder, 'D:/qa');
    const report = { requestRef: ref, files: [f.read('docs/a.md'), f.read('docs/b.md', 'd'.repeat(64)), f.missing('docs/none.md')] };
    assert.equal(await f.exchange(report), null); assert.equal(await f.exchange(report), null, '같은 보고를 다시 보내도 된다');
    const changed = await f.send({ report: { ...report, files: [f.read('docs/a.md', 'e'.repeat(64)), ...report.files.slice(1)] } }); assert.equal(changed.json().code, 'SOURCE_FILE_CONFLICT');
    assert.deepEqual((await f.state(ref.id)).files.map((v: any) => v.result), ['READ', 'READ', 'MISSING']);

    const first = await options({ limit: '1' }), second = await options({ limit: '1', cursor: first.nextCursor }); assert.equal(first.hasMore, true); assert.equal(second.hasMore, false);
    const items = [...first.items, ...second.items]; assert.deepEqual(items.map((i: any) => i.relativePath).sort(), ['docs/a.md', 'docs/b.md']); const a = items.find((i: any) => i.relativePath === 'docs/a.md'), b = items.find((i: any) => i.relativePath === 'docs/b.md');
    for (const change of [{ blobHash: 'f'.repeat(64) }, { relativePath: 'docs/b.md' }, { sourceSnapshotRef: { ...a.observedSnapshotRef, contentHash: 'f'.repeat(64) } }, { sourceSnapshotRef: { id: randomUUID(), version: 1, contentHash: hash } }]) assert.notEqual((await link(a, change)).statusCode, 200, JSON.stringify(change));
    assert.equal(await count(), 0);
    const saved = await link(a); assert.equal(saved.statusCode, 200, saved.body); assert.equal(saved.json().data.status, 'DOCUMENT_SOURCE_LINKED'); assert.equal(await count(), 1);
    assert.deepEqual((await options()).items.map((i: any) => i.relativePath), ['docs/b.md'], '쓴 관측은 다시 고를 수 없다'); assert.notEqual((await link(a)).statusCode, 200); assert.equal(await count(), 1);

    const get = (path: string) => qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/documents/${documentRef.id}/source-links${path}?version=${documentRef.version}&contentHash=${documentRef.contentHash}`, headers: qa.headers });
    const list = await get(''); assert.equal(list.statusCode, 200, list.body); assert.deepEqual(list.json().items.map((i: any) => [i.state, i.history[0].snapshot.relativePath]), [['ACTIVE', 'docs/a.md']]);
    const history = await get(`/${saved.json().data.ref.id}/observations`); assert.equal(history.statusCode, 200, history.body); assert.equal(history.json().items.length, 1); const seen = history.json().items[0].ref;
    const one = await get(`/${saved.json().data.ref.id}/observations/${seen.id}/versions/${seen.version}`); assert.equal(one.statusCode, 200, one.body);

    // 다시 로그인해도 PC 연결이 살아 있으면 연결할 수 있다.
    await w.relogin(); const later = await link(b); assert.equal(later.statusCode, 200, later.body); assert.equal(await count(), 2);

    // 파일이 바뀌면 새로 읽은 관측을 고른다.
    const linkRef = later.json().data.ref, next = await f.ask(['docs/b.md']); await f.exchange({ requestRef: next, files: [f.read('docs/b.md', 'e'.repeat(64))] });
    const after = (await options({}, { mode: 'CHANGE', linkId: linkRef.id, linkHash: linkRef.contentHash })).items;
    assert.equal(after[0].blobHash, 'e'.repeat(64)); const keep = await qa.send(qa.command('proposeDocumentSourceChange', { sourceLinkRef: linkRef, observedSnapshotRef: after[0].observedSnapshotRef, choice: 'KEEP_SERVER', reason: '서버 본문 유지' }, { targetId: linkRef.id, expectedVersion: 1 })); assert.equal(keep.statusCode, 200, keep.body);
  } finally { await admin.end(); await qa.close(); }
});

test('기한이 지났거나 다른 PC·다른 프로젝트의 관측은 받지 않고, 앱 역할은 표와 연결을 직접 쓸 수 없다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...operations]), { qa } = w, f = files(w), admin = await openAdmin(), root = w.scopes[0]!.sourceRootRef;
  try {
    const documentRef = await document(qa), link = (ref: any, relativePath = 'a.md') => qa.send(qa.command('linkDocumentSource', { documentRef, sourceRootId: root.id, relativePath, sourceSnapshotRef: ref, blobHash: hash, reason: '원 소스 연결' }));
    for (const paths of [[], ['../a.md'], ['a.md', 'A.md'], ['C:/a.md'], Array.from({ length: 21 }, (_, n) => n + '.md')]) assert.equal((await f.human({ sourceRootId: root.id, paths })).statusCode, 422, JSON.stringify(paths));
    assert.equal((await f.human({ sourceRootId: randomUUID(), paths: ['a.md'] })).statusCode, 404);

    const ref = await f.ask(['a.md']), report = { requestRef: ref, files: [f.read('a.md')] };
    const swapped = await f.send({ report }, w, { report: { ...report, files: [f.read('a.md', 'e'.repeat(64))] } }); assert.equal(swapped.json().code, 'WRITER_PROOF_INVALID');
    const other = await registerPc(qa), stranger = await f.send({ report }, other); assert.equal(stranger.json().code, 'SOURCE_FILE_CONFLICT'); assert.equal(((await f.send({ report: null }, other)).json() as SourceFileReply).request, null, '다른 PC에는 요청을 보여 주지 않는다');
    assert.equal((await f.send({ report: { ...report, files: [f.read('b.md')] } })).json().code, 'SOURCE_FILE_CONFLICT'); await f.exchange(report);
    const observed = (await f.state(ref.id)).files[0].ref;

    // 다른 프로젝트에서는 같은 관측을 쓸 수 없다.
    const w2 = await openWriterQa(600_000, [...assignmentOperations, ...operations]); try { const d2 = await document(w2.qa), r = await w2.qa.send(w2.qa.command('linkDocumentSource', { documentRef: d2, sourceRootId: w2.scopes[0]!.sourceRootRef.id, relativePath: 'a.md', sourceSnapshotRef: observed, blobHash: hash, reason: '다른 프로젝트' })); assert.notEqual(r.statusCode, 200); } finally { await w2.qa.close(); }
    // 앱 역할로 표를 직접 다루거나, 관측 없이 연결 행을 넣을 수 없다.
    for (const sql of ['SELECT * FROM anvil.source_file_requests', 'SELECT * FROM anvil.source_file_observations', 'SELECT * FROM anvil.source_file_uses', "SELECT anvil.source_file_usable(NULL,NULL,NULL)"]) await assert.rejects(qa.pool.query(sql), { code: '42501' });
    await assert.rejects(qa.pool.query("INSERT INTO anvil.document_source_links(project_id,id,document_id,version,source_root_id,relative_path,source_snapshot_ref,blob_hash,link_version,state,current_event_id,linked_at,updated_at) VALUES($1,$2,$3,$4,$5,'a.md',$6,$7,1,'ACTIVE',$2,now(),now())", [qa.projectId, randomUUID(), documentRef.id, documentRef.version, root.id, JSON.stringify(observed), hash]), /SOURCE_FILE_OBSERVATION_REQUIRED/);
    // 관측의 10분이 지나면 쓸 수 없다.
    await admin.query('BEGIN'); await admin.query('ALTER TABLE anvil.source_file_observations NO FORCE ROW LEVEL SECURITY'); await admin.query("UPDATE anvil.source_file_observations SET expires_at=clock_timestamp()-interval '1 second' WHERE project_id=$1", [qa.projectId]); await admin.query('ALTER TABLE anvil.source_file_observations FORCE ROW LEVEL SECURITY'); await admin.query('COMMIT');
    const late = await link(observed); assert.notEqual(late.statusCode, 200);
    // 답하지 않은 요청도 2분이 지나면 받지 않는다.
    const slow = await f.ask(['a.md']); await admin.query('BEGIN'); await admin.query('ALTER TABLE anvil.source_file_requests NO FORCE ROW LEVEL SECURITY'); await admin.query("UPDATE anvil.source_file_requests SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [slow.id]); await admin.query('ALTER TABLE anvil.source_file_requests FORCE ROW LEVEL SECURITY'); await admin.query('COMMIT');
    assert.equal(await f.exchange(), null); assert.equal((await f.send({ report: { requestRef: slow, files: [f.read('a.md')] } })).json().code, 'SOURCE_FILE_EXPIRED'); assert.equal((await f.state(slow.id)).expired, true);
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM anvil.document_source_links WHERE project_id=$1', [qa.projectId])).rows[0].n, 0);
  } finally { await admin.end(); await qa.close(); }
});

test('같은 사용자가 다른 기기에서 이어받으면 PC를 다시 연결하지 않고 새로 읽은 파일을 연결한다', async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...operations]), { qa } = w, f = files(w), root = w.scopes[0]!.sourceRootRef;
  try {
    const documentRef = await document(qa), link = (ref: any, relativePath: string) => qa.send(qa.command('linkDocumentSource', { documentRef, sourceRootId: root.id, relativePath, sourceSnapshotRef: ref, blobHash: hash, reason: '원 소스 연결' }));
    const read = async (path: string) => { const ref = await f.ask([path]); await f.exchange({ requestRef: ref, files: [f.read(path)] }); return (await f.state(ref.id)).files[0].ref; };
    const before = await read('a.md'), url = `/api/v1/projects/${qa.projectId}/control/takeover`, seen = await qa.access.login(qa.loginName, qa.password, '휴대폰', 'phone-' + randomUUID()), phone = await qa.access.reauthenticate(seen.token, seen.csrfToken, qa.password, 'phone-' + seen.clientId), { generation } = qa.control;
    const moved = await qa.app.inject({ method: 'POST', url, headers: { ...qa.headers, cookie: '__Host-anvil.sid=' + phone.token, 'x-anvil-csrf': phone.csrfToken }, payload: { schemaVersion: 1, commandId: randomUUID(), clientId: phone.clientId, expectedGeneration: generation, expectedVersion: generation, endPreviousSession: true, reason: '휴대폰에서 이어서 작업' } }); assert.equal(moved.statusCode, 200, moved.body);
    Object.assign(qa.own, phone); Object.assign(qa.headers, { cookie: '__Host-anvil.sid=' + phone.token, 'x-anvil-csrf': phone.csrfToken }); qa.control.generation++;
    assert.notEqual((await link(before, 'a.md')).statusCode, 200, '이전 기기가 읽은 것은 쓰지 않는다');
    const saved = await link(await read('b.md'), 'b.md'); assert.equal(saved.statusCode, 200, saved.body); assert.equal(saved.json().data.status, 'DOCUMENT_SOURCE_LINKED');
  } finally { await qa.close(); }
});
