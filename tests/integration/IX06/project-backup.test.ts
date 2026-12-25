import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { openAdmin, openWriterQa } from '../support/writer-journey.ts';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { missionOperations, missionQa } from '../support/mission-journey.ts';

test('프로젝트 전체를 백업하고, Agent와 로그인 없이 다른 곳에서 풀어 원문·이력을 그대로 확인한다', { timeout: 180_000 }, async () => {
  const w = await openWriterQa(600_000, [...assignmentOperations, ...missionOperations]), { qa } = w, m = missionQa(w), admin = await openAdmin(), away = await mkdtemp(join(tmpdir(), 'anvil-qa-away-'));
  const url = `/api/v1/projects/${qa.projectId}/full-backups`, post = (body: any, headers: any = qa.headers) => qa.app.inject({ method: 'POST', url, headers: { ...headers, 'idempotency-key': body.commandId }, payload: body }), get = (path = '', headers: any = qa.headers) => qa.app.inject({ method: 'GET', url: url + path, headers });
  try {
    const { assignment } = await confirmedAssignment(qa), a = assignment.ref; await m.active(['src/a.ts']); const u = await m.understood(a); await w.ok(m.work(a, u)); await m.finish((await m.exchange()).mission!);
    const body = qa.command('createProjectBackup', {}), made = await post(body); assert.equal(made.statusCode, 200, made.body);
    const saved = made.json().data; assert.equal(saved.status, 'BACKUP_VERIFIED'); assert.ok(saved.documents > 0 && saved.files > 0 && saved.checkedLinks > 0, made.body);
    // 답을 받지 못해 같은 명령을 다시 보내도 백업은 하나다.
    assert.deepEqual((await post(body)).json(), made.json()); const kept = async () => (await readdir(join(qa.exportRoot, 'full-backups', qa.projectId))).sort(); assert.deepEqual(await kept(), [saved.ref.id + '.zip']);
    const list = (await get()).json(); assert.deepEqual([list.configured, list.items.length, list.items[0].available, list.items[0].ref], [true, 1, true, saved.ref]);

    const file = await get(`/${saved.ref.id}/file`); assert.deepEqual([file.statusCode, file.rawPayload.length], [200, saved.bytes]); const zip = join(away, 'backup.zip'), folder = join(away, 'opened'); await writeFile(zip, file.rawPayload);
    // 백업을 만든 서버·DB와 관계없이 파일만으로 푼다.
    const opened = await promisify(execFile)(process.execPath, ['scripts/open-project-backup.ts', zip, folder], { env: { PATH: process.env.PATH } }); assert.match(opened.stdout, /이상 없음/); assert.match(opened.stdout, new RegExp(saved.ref.contentHash));
    const rows = async (name: string) => (await readFile(join(folder, 'data', name + '.jsonl'), 'utf8')).split('\n').filter(Boolean).map(v => JSON.parse(v));
    for (const name of ['agent_missions', 'agent_mission_events', 'document_versions', 'work_plan_versions', 'assignment_versions', 'commands', 'audit_events']) { const n = (await admin.query(`SELECT count(*)::int n FROM anvil.${name} WHERE project_id=$1`, [qa.projectId])).rows[0].n; assert.ok(n > 0, name); assert.ok((await rows(name)).length > 0 && (await rows(name)).length <= n, name); }
    for (const r of await rows('artifacts')) assert.equal((await readFile(join(folder, 'files', r.id))).length, r.bytes); assert.ok((await readdir(join(folder, '문서'))).length > 0);
    // 인증 정보와 실행 권한은 파일 어디에도 없다.
    const names = await readdir(join(folder, 'data')); for (const name of ['connector_credentials', 'connector_registrations', 'project_writer_authority_heads', 'project_control', 'writer_claims']) assert.ok(!names.includes(name + '.jsonl'), name);
    const everything = (await Promise.all(names.map(n => readFile(join(folder, 'data', n), 'utf8')))).join('\n'); for (const secret of [qa.own.token, qa.own.csrfToken, qa.password, qa.loginName]) assert.ok(!everything.includes(secret)); assert.doesNotMatch(everything, /token_digest|argon2|csrf_digest/);

    // 백업 뒤에 바뀐 것만 차이로 보이고, 검사는 프로젝트를 바꾸지 않는다.
    const same = (await get('/' + saved.ref.id)).json(); assert.deepEqual(same.changes.map((c: any) => c.table).sort(), ['audit_events', 'authorization_receipts', 'commands']); assert.equal(same.documentList.length, saved.documents);

    // 다른 기기·다른 사용자·재확인하지 않은 로그인은 만들지 못한다.
    const other = await qa.access.login(qa.loginName, qa.password, '다른 기기', randomUUID()), headers = { ...qa.headers, cookie: '__Host-anvil.sid=' + other.token, 'x-anvil-csrf': other.csrfToken }, denied = await post(qa.command('createProjectBackup', {}, { clientId: other.clientId }), headers); assert.deepEqual([denied.statusCode, denied.json().code], [403, 'PROJECT_CONTROL_REQUIRED']);
    assert.equal((await qa.app.inject({ method: 'GET', url: url.replace(qa.projectId, randomUUID()), headers: qa.headers })).statusCode, 404); assert.equal((await get('/' + randomUUID())).statusCode, 404); assert.equal((await get('', { host: 'localhost:3830' })).statusCode, 401);
    await admin.query('UPDATE anvil.auth_sessions SET reauth_until=NULL WHERE user_id=$1', [qa.user]); const stale = await post(qa.command('createProjectBackup', {})); assert.deepEqual([stale.statusCode, stale.json().code], [412, 'REAUTHENTICATION_REQUIRED']); assert.deepEqual(await kept(), [saved.ref.id + '.zip']);

    // 보관한 파일이 바뀌거나 사라지면 성공으로 보이지 않는다.
    const stored = join(qa.exportRoot, 'full-backups', qa.projectId, saved.ref.id + '.zip'), bytes = await readFile(stored); bytes[Math.floor(bytes.length / 3)]! ^= 1; await writeFile(stored, bytes); assert.equal((await get('/' + saved.ref.id)).statusCode, 409);
    await rm(stored); assert.deepEqual([(await get()).json().items[0].available, (await get('/' + saved.ref.id)).json().code], [false, 'BACKUP_FILE_MISSING']);
  } finally { await qa.close(); await admin.end(); await rm(away, { recursive: true, force: true }); }
});

test('원본이 저장소에 없으면 백업은 실패하고 파일도 남지 않는다', { timeout: 120_000 }, async () => {
  const w = await openWriterQa(600_000, assignmentOperations), { qa } = w;
  try {
    await confirmedAssignment(qa); const blobs = join(qa.artifactRoot, 'blobs', qa.projectId), [first] = await readdir(blobs); await rm(join(blobs, first!));
    const body = qa.command('createProjectBackup', {}), r = await qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/full-backups`, headers: { ...qa.headers, 'idempotency-key': body.commandId }, payload: body }); assert.deepEqual([r.statusCode, r.json().code], [503, 'BACKUP_ORIGINAL_UNREADABLE']);
    assert.deepEqual(await readdir(join(qa.exportRoot, 'full-backups', qa.projectId)), []); assert.deepEqual((await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/full-backups`, headers: qa.headers })).json().items, []);
  } finally { await qa.close(); }
});
