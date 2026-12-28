import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { openDefinitionQa } from './definition-journey.ts';

type Qa = Awaited<ReturnType<typeof openDefinitionQa>>;
/** 두 사용자가 작업 권한을 넘기고 받는 화면 요청. 등록·로그인은 실제 경로를 쓴다. */
export function handoffQa(qa: Qa) {
  const base = `/api/v1/projects/${qa.projectId}`;
  /** 같은 비밀번호를 쓰는 QA 사용자와 그 기기. */
  const person = async (label: string) => { const id = randomUUID(); await qa.pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,$3,'ACTIVE')", [id, 'qa-' + id, label]);
    await qa.pool.query('INSERT INTO anvil.password_credentials SELECT $1,argon2_phc,1 FROM anvil.password_credentials WHERE user_id=$2', [id, qa.user]);
    const made = await qa.access.login('qa-' + id, qa.password, label, id), own = await qa.access.reauthenticate(made.token, made.csrfToken, qa.password, id); return { id, own }; };
  const headers = (own: { token: string; csrfToken: string }) => ({ host: 'localhost:3830', origin: 'https://localhost:3830', cookie: '__Host-anvil.sid=' + own.token, 'x-anvil-csrf': own.csrfToken });
  type Person = Awaited<ReturnType<typeof person>>;
  const get = (p: Person, path: string) => qa.app.inject({ method: 'GET', url: base + path, headers: headers(p.own) });
  const post = (p: Person, path: string, payload: object) => qa.app.inject({ method: 'POST', url: base + path, headers: headers(p.own), payload });
  const message = (p: Person, operation: string, payload: object) => ({ schemaVersion: 1, operation, commandId: randomUUID() as string, projectId: qa.projectId, clientId: p.own.clientId, payload });
  const done = (r: Awaited<ReturnType<typeof get>>) => { assert(r.statusCode < 300, r.body); return r.json(); };
  const member = (p: Person, participation: string) => qa.save('saveProjectMembership', { targetUserRef: { kind: 'HUMAN', userId: p.id }, participation, reason: '참여 확인' }, { targetId: null });
  const state = async (p: Person) => done(await get(p, '/control-state')).control;
  const ask = (p: Person, basis: object) => post(p, '/control-requests', message(p, 'requestControl', { targetActorRef: { userId: p.id }, targetClientRef: { userId: p.id, clientId: p.own.clientId }, baseControl: basis, reason: '이어서 담당', expiresAt: new Date(Date.now() + 20 * 60_000).toISOString() }));
  const at = (requestRef: { id: string }) => `/control-requests/${requestRef.id}/versions/1`;
  const summarize = async (p: Person, requestRef: any) => done(await post(p, at(requestRef) + '/protected-handoff-summaries', message(p, 'prepareControlHandoff', { requestRef })));
  const acceptance = (p: Person, requestRef: any, summaryVersion: number, reason = '확인하고 이어받음') => message(p, 'acceptControl', { requestRef, summaryVersion, reason });
  const accept = (p: Person, requestRef: any, body: object) => post(p, at(requestRef) + '/acceptances', body);
  return { person, headers, get, post, done, member, state, ask, summarize, acceptance, accept, owner: { id: qa.user, own: qa.own } as Person };
}
