import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { handoffQa } from '../support/handoff-journey.ts';
import { connectPc, disconnectPc, projectState } from '../../../apps/web/src/features/connections/pc-connect.ts';
import { askHandoff, handoffProblems, offerHandoff, readHandoff, takeHandoff } from '../../../apps/web/src/features/control-handoff/user-handoff-api.ts';
import { pc, poll, screen, sleep } from '../support/pc-journey.ts';
import { openWriterQa } from '../support/writer-journey.ts';

test('두 사용자가 함께 조회하고 요청·요약·수락을 거쳐 한 사람만 지휘하며 옛 권한은 회수된다', async () => {
  const qa = await openDefinitionQa(['saveProjectMembership']), h = handoffQa(qa), { owner, get, state, done } = h, denied = [403, 404];
  /** 화면을 거치지 않은 직접 저장. */
  const direct = (p: typeof owner, generation: number) => { const value = qa.command('saveProjectMembership', { targetUserRef: { kind: 'HUMAN', userId: randomUUID() }, participation: 'VIEWER', reason: '직접 호출' }, { clientId: p.own.clientId, controlGeneration: generation }); return qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/commands`, headers: { ...h.headers(p.own), 'idempotency-key': value.commandId }, payload: value }); };
  try {
    const next = await h.person('다음 담당'), viewer = await h.person('조회자'), outsider = await h.person('외부인');
    await h.member(next, 'HANDOFF_ELIGIBLE'); await h.member(viewer, 'VIEWER');
    // 참여자는 함께 조회하고, 참여하지 않은 사용자는 프로젝트가 있는지도 알 수 없다.
    for (const p of [owner, next, viewer]) assert.equal((await get(p, '')).statusCode, 200);
    assert.equal((await get(outsider, '')).statusCode, 404); assert(denied.includes((await get(outsider, '/control-state')).statusCode));
    // 조회자와 다음 담당은 화면을 거치지 않고 직접 호출해도 지휘할 수 없다.
    for (const p of [next, viewer, outsider]) assert(denied.includes((await direct(p, 1)).statusCode));
    const { basis, state: seen } = await state(next); assert.equal(seen, 'OTHER_CLIENT'); assert(denied.includes((await h.ask(viewer, basis)).statusCode));
    // 요청만으로는 권한이 옮겨지지 않고, 요약 전에는 수락할 수 없다.
    const { requestRef } = done(await h.ask(next, basis)); assert.equal((await state(owner)).state, 'HELD'); assert.equal((await h.accept(next, requestRef, h.acceptance(next, requestRef, 1))).statusCode, 404);
    const summary = await h.summarize(owner, requestRef); assert.equal(summary.snapshot.transferState, 'READY', JSON.stringify(summary.snapshot.gaps));
    for (const p of [viewer, outsider]) assert(denied.includes((await h.accept(p, requestRef, h.acceptance(p, requestRef, 1))).statusCode));
    // 같은 요청을 동시에 두 번 수락해도 권한은 한 번만 옮겨진다.
    const accepts = [0, 1].map(() => h.acceptance(next, requestRef, summary.ref.version)), raced = await Promise.all(accepts.map(v => h.accept(next, requestRef, v)));
    assert.deepEqual(raced.map(r => r.statusCode).sort(), [raced.find(r => r.statusCode < 300)?.statusCode, 409], raced.map(r => r.body).join());
    const index = raced.findIndex(r => r.statusCode < 300), won = raced[index]!.json(); assert.equal(won.nextControl.actorId, next.id); assert.equal(won.nextControl.generation, 2);
    // 같은 수락 명령을 다시 보내면 처음 결과를 돌려준다.
    assert.deepEqual(done(await h.accept(next, requestRef, accepts[index]!)), won);
    assert.equal((await state(next)).state, 'HELD'); assert.equal((await state(owner)).state, 'OTHER_CLIENT');
    // 이전 담당은 옛 세대로도 새 세대로도 저장할 수 없고 조회는 계속된다.
    for (const generation of [1, 2]) assert.equal((await direct(owner, generation)).statusCode, 403);
    assert.equal((await get(owner, '')).statusCode, 200);
    assert.deepEqual((await qa.pool.query('SELECT actor_id,client_id,generation::int FROM anvil.project_control WHERE project_id=$1', [qa.projectId])).rows, [{ actor_id: next.id, client_id: next.own.clientId, generation: 2 }]);
  } finally { await qa.close(); }
});

test('PC의 쓰기 권한이 남아 있으면 넘기지 못하고, 회수한 뒤에는 소유자로 지정된 새 담당이 자기 PC를 연결해 이어 간다', { timeout: 200_000 }, async () => {
  const w = await openWriterQa(undefined, ['saveProjectMembership']), { qa } = w, h = handoffQa(qa), { owner } = h;
  try {
    const next = await h.person('다음 담당'); await h.member(next, 'OWNER');
    await w.ok(w.establish(null)); await w.ok(w.reserve((await w.answer()).ref)); const active = await w.answer(); assert.equal(active.snapshot.phase, 'ACTIVE');
    const { requestRef } = h.done(await h.ask(next, (await h.state(next)).basis)), blocked = await h.summarize(owner, requestRef);
    assert.equal(blocked.snapshot.transferState, 'UNKNOWN'); assert(blocked.snapshot.gaps.includes('WRITER_AUTHORITY_ACTIVE'), JSON.stringify(blocked.snapshot.gaps));
    const early = await h.accept(next, requestRef, h.acceptance(next, requestRef, blocked.ref.version)); assert.equal(early.statusCode, 412, early.body); assert.equal((await h.state(owner)).state, 'HELD');
    await w.ok(w.revoke(active)); const reclaimed = await w.answer(); assert.equal(reclaimed.snapshot.phase, 'RECLAIMED_AT');
    // 막혔을 때의 요약으로는 회수한 뒤에도 수락할 수 없다. 새 요약이 필요하다.
    assert.equal((await h.accept(next, requestRef, h.acceptance(next, requestRef, blocked.ref.version))).statusCode, 412);
    // PC 연결은 등록한 사람만 해제할 수 있다. 남겨 둔 채 넘기면 새 담당이 PC를 연결할 수 없으므로 먼저 해제해야 한다.
    const connected = await h.summarize(owner, requestRef); assert.equal(connected.snapshot.transferState, 'UNKNOWN'); assert(connected.snapshot.gaps.includes('PC_CONNECTED'), JSON.stringify(connected.snapshot.gaps));
    await disconnectPc({ ...screen(qa), projectId: qa.projectId, registrationId: w.registration.id });
    const summary = await h.summarize(owner, requestRef); assert.equal(summary.snapshot.transferState, 'READY', JSON.stringify(summary.snapshot.gaps)); h.done(await h.accept(next, requestRef, h.acceptance(next, requestRef, summary.ref.version)));
    const late = await w.establish(reclaimed.ref, 2); assert.equal(late.statusCode, 403, late.body);
    // 새 담당은 화면의 PC 연결 한 번으로 자기 권한 규칙과 자기 PC 등록을 만들고 이어 간다.
    Object.assign(qa, { user: next.id }); Object.assign(qa.own, next.own); Object.assign(qa.headers, h.headers(next.own)); qa.control.generation = 2;
    const p = pc(qa), stop = new AbortController(), request = await p.link(qa.projectId), watching = p.connect().then((v: any) => poll(v.agent, stop.signal)); watching.catch(() => {});
    try {
      assert.deepEqual(await projectState({ ...screen(qa), projectId: qa.projectId, request }), { problem: null, replaces: null });
      const view = await connectPc({ ...screen(qa), projectId: qa.projectId, request, onStep: () => {}, sleep }), head = (await qa.read('writer-authorities/current')).head.snapshot;
      assert.equal(head.phase, 'EMPTY_AT'); assert.equal(head.registrationRef.id, view.registrationRef.id); assert(head.authorityEpoch > reclaimed.snapshot.authorityEpoch);
    } finally { stop.abort(); await watching.catch(() => {}); }
  } finally { await qa.close(); }
});

test('화면에서는 요청·넘기기·이어받기를 한 번씩 누르면 끝나고, 조회자에게는 이름도 보이지 않는다', async () => {
  const qa = await openDefinitionQa(['saveProjectMembership']), h = handoffQa(qa);
  /** 그 사람의 브라우저가 보내는 요청. */
  const view = (p: typeof h.owner) => { const s = screen({ ...qa, user: p.id, headers: { ...qa.headers, ...h.headers(p.own) } } as any, [], p.own); return { client: s.client, session: { ...s.session, user: { id: p.id, displayName: 'x' } }, projectId: qa.projectId }; };
  try {
    const next = await h.person('다음 담당'), viewer = await h.person('조회자'); await h.member(next, 'HANDOFF_ELIGIBLE'); await h.member(viewer, 'VIEWER');
    const mine = view(h.owner), theirs = view(next), read = (v: typeof mine) => readHandoff(v.client, v.session, v.projectId);
    assert.equal((await h.get(viewer, '/control/people')).statusCode, 403); assert.equal((await read(view(viewer))).role, 'NONE');
    let holder = await read(mine), waiting = await read(theirs); assert.deepEqual([holder.role, holder.request, waiting.role, waiting.request], ['HOLDER', null, 'NEXT', null]);
    await askHandoff(theirs.client, theirs.session, qa.projectId, '휴가 동안 이어서 담당'); holder = await read(mine);
    assert.equal(holder.request!.snapshot.reason, '휴가 동안 이어서 담당'); assert.equal(holder.people.find(p => p.userId === holder.request!.snapshot.requestedBy.actorId)!.displayName, '다음 담당'); assert.equal((await read(theirs)).summary, null);
    assert.deepEqual(handoffProblems(await offerHandoff(mine.client, mine.session, qa.projectId, holder.request!.requestRef)), []);
    waiting = await read(theirs); assert.equal(waiting.summary!.snapshot.transferState, 'READY'); await takeHandoff(theirs.client, theirs.session, qa.projectId, waiting.summary!);
    assert.deepEqual([(await read(theirs)).role, (await read(mine)).role], ['HOLDER', 'NEXT']);
  } finally { await qa.close(); }
});
