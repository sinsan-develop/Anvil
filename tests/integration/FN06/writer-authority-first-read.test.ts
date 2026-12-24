import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiClient } from '../../../apps/web/src/api/client.ts';
import { prepareBoundary, readWriterControl } from '../../../apps/web/src/features/connections/writer-control-api.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { openWriterQa, runtime } from '../support/writer-journey.ts';

test('쓰기 기록이 없는 프로젝트를 화면 코드가 읽고, 그 결과로 첫 경계 확인을 요청한다', async () => {
  const w = await openWriterQa(), { qa } = w, session = { user: { id: qa.user }, clientId: qa.own.clientId, csrfToken: qa.own.csrfToken } as any;
  // 화면의 요청을 실제 서버로 보낸다. 응답을 손으로 만들면 서버가 주지 않는 응답을 가정하게 된다.
  const client = new ApiClient(async (url: any, options: any) => { const r = await qa.app.inject({ method: options?.method ?? 'GET', url: String(url), headers: { ...Object.fromEntries(new Headers(options?.headers)), ...qa.headers }, ...(options?.body ? { payload: options.body } : {}) }); return new Response(r.body, { status: r.statusCode, headers: { 'content-type': 'application/json' } }); });
  try {
    const control = await readWriterControl(client, qa.projectId, session) as any;
    assert.equal(control.parts, 'ON'); assert.equal(control.current.head, null); assert.equal(control.current.tip, null); assert.equal(control.current.expired, false);
    const command = await prepareBoundary({ projectId: qa.projectId, session, generation: control.generation, registrationRef: w.registration, rootRef: w.scopes[0]!.sourceRootRef, paths: 'notes/result.txt', current: control.current } as any) as any;
    const sent = await qa.app.inject({ method: 'POST', url: `/api/v1/projects/${qa.projectId}/writer-boundaries/establish`, headers: qa.headers, payload: command.command ?? command });
    assert.equal(sent.statusCode, 200, sent.body); assert.equal((await w.answer()).snapshot.phase, 'EMPTY_AT');
  } finally { await qa.close(); }
});

test('상태 조회 권한이 없으면 기록이 없어도 거절한다', async () => {
  const qa = await openDefinitionQa(['saveSourceRoot'], [], undefined, runtime);
  try { const r = await qa.app.inject({ method: 'GET', url: `/api/v1/projects/${qa.projectId}/writer-authorities/current`, headers: qa.headers }); assert.equal(r.statusCode, 403, r.body); }
  finally { await qa.close(); }
});
