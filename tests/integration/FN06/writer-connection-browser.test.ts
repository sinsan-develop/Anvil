import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { openAdmin, openWriterQa, registerPc } from '../support/writer-journey.ts';

type Writer = Awaited<ReturnType<typeof openWriterQa>>;
const current = async (w: Writer) => (await w.qa.read('writer-authorities/current')).head;
/** 기기 쿠키 없이 로그인하면 새 브라우저다. */
const newBrowser = async ({ qa }: Writer) => { const made = await qa.access.login(qa.loginName, qa.password, '새 브라우저', 'device-' + randomUUID()); return qa.access.reauthenticate(made.token, made.csrfToken, qa.password, 'device-' + made.clientId); };
const as = ({ qa }: Writer, device: { token: string; csrfToken: string }) => ({ ...qa.headers, cookie: '__Host-anvil.sid=' + device.token, 'x-anvil-csrf': device.csrfToken });
const url = ({ qa }: Writer) => `/api/v1/projects/${qa.projectId}/control/takeover`;
const status = async (w: Writer, device: any) => { const r = await w.qa.app.inject({ method: 'GET', url: url(w), headers: as(w, device) }); assert.equal(r.statusCode, 200, r.body); const { state, reason } = r.json(); return [state, reason]; };
const take = (w: Writer, device: any) => w.qa.app.inject({ method: 'POST', url: url(w), headers: as(w, device), payload: { schemaVersion: 1, commandId: randomUUID(), clientId: device.clientId, expectedGeneration: w.qa.control.generation, expectedVersion: w.qa.control.generation, endPreviousSession: true, reason: '새 브라우저에서 이어서 작업' } });
const present = ['UNAVAILABLE', 'CONTROL_TAKEOVER_EXECUTION_PRESENT'], available = ['AVAILABLE', null];

test('남은 쓰기 권한이 없으면 다른 브라우저가 이어받아 이전 연결을 보고 해제한 뒤 이어서 쓴다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    const next = await newBrowser(w); await w.ok(w.establish(null)); const empty = await w.answer(); assert.deepEqual(await status(w, next), available, '경계만 확인한 상태');
    await w.ok(w.reserve(empty.ref)); assert.deepEqual(await status(w, next), present, '예약'); const live = await w.answer();
    assert.deepEqual(await status(w, next), present, '활성'); const refused = await take(w, next); assert.deepEqual([refused.statusCode, refused.json().code], [409, 'CONTROL_TAKEOVER_EXECUTION_PRESENT']);
    await w.ok(w.revoke(live)); assert.deepEqual(await status(w, next), present, '회수 확인 전'); const reclaimed = await w.answer(); assert.deepEqual(await status(w, next), available, '회수 뒤');
    const moved = await take(w, next); assert.equal(moved.statusCode, 200, moved.body); assert.equal(await w.refused(), 'WRITER_REGISTRATION_PAUSED', '이전 브라우저의 연결은 멈춘다');
    Object.assign(qa.own, next); Object.assign(qa.headers, as(w, next)); qa.control.generation = 2;
    // 이전 브라우저에서 만든 연결도 목록과 상세에 보이고, 새 브라우저에서 해제할 수 있다.
    const { items } = await qa.read('connector-registrations'); assert.deepEqual(items.map((v: any) => v.registrationRef.id), [w.registration.id]);
    const detail = await qa.read('connector-registrations/' + w.registration.id); assert.equal(detail.basis.current, false); assert.equal(detail.confirmation.allowed, false);
    await w.disconnect(); assert.equal(await w.refused(), 'WRITER_REGISTRATION_REVOKED');
    const again = await registerPc(qa, undefined, w.host); assert.deepEqual(await current(w), reclaimed);
    await again.ok(again.establish(reclaimed.ref, 2)); const ready = await again.answer(); assert.equal(ready.snapshot.phase, 'EMPTY_AT'); assert.equal(ready.snapshot.authorityEpoch, 2);
    await again.ok(again.reserve(ready.ref)); assert.equal((await again.answer()).snapshot.phase, 'ACTIVE');
  } finally { await qa.close(); }
});

test('권한을 넘겨주지 않은 브라우저는 다른 브라우저의 연결을 보거나 해제하지 못한다', async () => {
  const w = await openWriterQa(), { qa } = w;
  try {
    const other = await newBrowser(w), r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/connector-registrations`, headers: as(w, other) }); assert.equal(r.statusCode, 404, r.body);
    const command = qa.command('revokeConnector', { connectorRef: w.connectorRef, reason: '신뢰 해제' }, { clientId: other.clientId, targetId: w.connectorRef.id, expectedVersion: w.connectorRef.version });
    const denied = await qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/commands`, headers: { ...as(w, other), 'idempotency-key': command.commandId }, payload: command }); assert.deepEqual([denied.statusCode, denied.json().code], [403, 'PROJECT_CONTROL_REQUIRED']);
    assert.equal(await w.refused(), null);
  } finally { await qa.close(); }
});

test('쓰기 상태가 없는 준비 기록이나 경계가 아닌 쓰기 기록이 있으면 이어받지 못한다', async () => {
  const w = await openWriterQa(), admin = await openAdmin(), ask = async (project: string) => (await admin.query('SELECT anvil.fn15_takeover_execution_present($1) v', [project])).rows[0].v as boolean;
  try {
    assert.equal(await ask(w.qa.projectId), false); await w.ok(w.establish(null)); assert.equal(await ask(w.qa.projectId), false, '확인을 기다리는 경계 요청');
    await w.ok(w.reserve((await w.answer()).ref)); assert.equal(await ask(w.qa.projectId), true);
  } finally { await admin.end(); await w.qa.close(); }
});
