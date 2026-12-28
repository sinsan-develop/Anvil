import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { AccessRepository } from '../../../apps/server/modules/access/repository.ts';
import { hashPassword } from '../../../apps/server/modules/access/service.ts';
import { buildApp } from '../../../apps/server/app.ts';
import { createQaProject, requireDisposableDb } from '../support/disposable-db.ts';

const origin = 'https://localhost:3830', password = randomBytes(32).toString('base64url');
let pool: Pool, access: AccessRepository, app: ReturnType<typeof buildApp>, phc: string;

before(async () => {
  if (!process.env.ANVIL_DB_CONFIG) throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
  pool = new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG, 'utf8')), 'app'));
  await requireDisposableDb(pool);
  access = new AccessRepository(pool, { installationId: randomUUID(), key: randomBytes(32) });
  app = buildApp({}, undefined, { repository: access, origin });
  phc = await hashPassword(password);
});
// 자료는 일회용 DB와 함께 버린다.
after(async () => { await app?.close(); await pool?.end(); });

async function createUser() {
  const id = randomUUID();
  await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'재로그인 합성 QA','ACTIVE')", [id, 'qa-' + id]);
  await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)', [id, phc]);
  return { id, loginName: 'qa-' + id };
}
interface Session { token: string; csrfToken: string; clientId: string }

/** 쿠키 저장소 하나가 브라우저 하나다. 서버가 준 Set-Cookie만 다음 요청에 보낸다. */
class Browser {
  cookies = new Map<string, string>();
  setCookies: string[] = [];
  copy() { const next = new Browser(); next.cookies = new Map(this.cookies); return next; }
  get cookie() { return [...this.cookies].map(([name, value]) => name + '=' + value).join('; '); }
  deviceNames() { return [...this.cookies.keys()].filter(name => name !== '__Host-anvil.sid'); }
  async send(method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>, csrf?: string) {
    const response = await app.inject({ method, url, headers: { host: 'localhost:3830', origin, ...(this.cookies.size ? { cookie: this.cookie } : {}), ...(csrf ? { 'x-anvil-csrf': csrf } : {}) }, ...(payload ? { payload } : {}) });
    const raw = response.headers['set-cookie'];
    this.setCookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [String(raw)];
    for (const line of this.setCookies) {
      const [pair] = line.split(';'), at = pair!.indexOf('='), name = pair!.slice(0, at);
      if (/Max-Age=0(;|$)/.test(line)) this.cookies.delete(name); else this.cookies.set(name, pair!.slice(at + 1));
    }
    return response;
  }
  async login(loginName: string, secret = password): Promise<Session> {
    const response = await this.send('POST', '/api/v1/auth/login', { loginName, password: secret, clientLabel: '웹 브라우저' });
    assert.equal(response.statusCode, 200, response.body);
    return { token: this.cookies.get('__Host-anvil.sid')!, csrfToken: response.json().csrfToken, clientId: response.json().clientId };
  }
  async logout(session: Session) { assert.equal((await this.send('POST', '/api/v1/auth/logout', {}, session.csrfToken)).statusCode, 204); }
  /** 최근 재인증이 필요한 정책 저장으로 실제 변경 권한을 확인한다. */
  async savePolicy(session: Session, user: string, project: string, expected: { id: string; version: number } | null = null) {
    const reauth = await this.send('POST', '/api/v1/auth/reauthenticate', { password }, session.csrfToken);
    assert.equal(reauth.statusCode, 200, reauth.body); session.csrfToken = reauth.json().csrfToken;
    const rule = { ruleId: 'OWN_DOCUMENTS', subjectRef: { kind: 'HUMAN', userId: user }, operations: ['saveDocumentDraft'], targetScopes: [{ kind: 'PROJECT', projectId: project }], disposition: 'AUTO', limitPolicyRef: null, expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
    return this.command(session, project, { operation: 'savePermissionPolicy', targetId: expected?.id ?? null, expectedVersion: expected?.version ?? 0, payload: { rules: [rule], reason: '합성 자료 정책', reviewRefs: [] } });
  }
  command(session: Session, project: string, body: Record<string, unknown>) {
    return this.send('POST', '/api/v1/projects/' + project + '/commands', { schemaVersion: 1, commandId: randomUUID(), projectId: project, clientId: session.clientId, controlGeneration: 1, baselineRefs: [], approvalRef: null, ...body }, session.csrfToken);
  }
}
const newProject = (session: Session) => createQaProject(access, session, { name: '재로그인 QA', purpose: '작업 권한 유지', desiredOutcome: '저장 성공' });
const activeSessions = async (clientId: string) => (await pool.query('SELECT count(*)::int n FROM anvil.auth_sessions WHERE client_id=$1 AND revoked_at IS NULL', [clientId])).rows[0].n;

test('같은 브라우저에서 로그아웃 뒤 다시 로그인한 소유자는 자기 프로젝트를 저장한다', async () => {
  const user = await createUser(), browser = new Browser(), first = await browser.login(user.loginName), project = await newProject(first);
  await browser.logout(first);
  const second = await browser.login(user.loginName);
  assert.equal(second.clientId, first.clientId);
  const saved = await browser.savePolicy(second, user.id, project);
  assert.equal(saved.statusCode, 200, saved.body);
});

test('미사용 만료와 전체 만료 뒤 재로그인해도 저장할 수 있다', async () => {
  const user = await createUser(), browser = new Browser(), first = await browser.login(user.loginName), project = await newProject(first);
  let ref: { id: string; version: number } | null = null;
  for (const column of ['idle_expires_at', 'absolute_expires_at']) {
    await pool.query(`UPDATE anvil.auth_sessions SET ${column}=now()-interval '1 second' WHERE client_id=$1 AND revoked_at IS NULL`, [first.clientId]);
    assert.equal((await browser.send('GET', '/api/v1/session')).statusCode, 401, column);
    const next = await browser.login(user.loginName), saved = await browser.savePolicy(next, user.id, project, ref);
    assert.equal(next.clientId, first.clientId, column); assert.equal(saved.statusCode, 200, saved.body); ref = saved.json().data.ref;
  }
});

test('재로그인하면 옛 세션의 조회와 저장은 401이다', async () => {
  const user = await createUser(), browser = new Browser(), first = await browser.login(user.loginName), project = await newProject(first), old = browser.copy(), invalidated: string[] = [];
  const firstSession = (await pool.query('SELECT id FROM anvil.auth_sessions WHERE client_id=$1', [first.clientId])).rows[0].id;
  access.installationKeyRegistry = { invalidateSession: (id: string) => { invalidated.push(id); } } as unknown as NonNullable<AccessRepository['installationKeyRegistry']>;
  const second = await browser.login(user.loginName); delete access.installationKeyRegistry;
  assert.deepEqual(invalidated, [firstSession], '세션에 묶인 설치 키도 무효로 한다');
  assert.equal(second.clientId, first.clientId);
  assert.equal((await old.send('GET', '/api/v1/session')).statusCode, 401);
  assert.equal((await old.command(first, project, { operation: 'savePermissionPolicy', targetId: null, expectedVersion: 0, payload: { rules: [], reason: '옛 세션', reviewRefs: [] } })).statusCode, 401);
  assert.equal(await activeSessions(first.clientId), 1);
});

test('다른 브라우저와 신뢰할 수 없는 기기 쿠키는 새 기기가 되고 저장이 거절된다', async () => {
  const user = await createUser(), stranger = await createUser(), browser = new Browser(), first = await browser.login(user.loginName), project = await newProject(first);
  const [name] = browser.deviceNames(); assert(name, '기기 쿠키가 필요하다');
  const value = browser.cookies.get(name)!, otherBrowser = new Browser(); await otherBrowser.login(stranger.loginName);
  const foreign = otherBrowser.cookies.get(otherBrowser.deviceNames()[0]!)!, last = value.at(-2) === '0' ? '1' : '0';
  const cases: Record<string, string[]> = {
    '쿠키 없음': [], '서명 변조': [name + '=' + value.slice(0, -2) + last + value.slice(-1)], '기기 번호 변조': [name + '=' + randomUUID() + value.slice(36)],
    '다른 사용자의 값': [name + '=' + foreign], '형식 오류': [name + '=x'], '같은 이름 두 개': [name + '=' + value, name + '=' + value],
  };
  for (const [label, cookies] of Object.entries(cases)) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { host: 'localhost:3830', origin, ...(cookies.length ? { cookie: cookies.join('; ') } : {}) }, payload: { loginName: user.loginName, password, clientLabel: '웹 브라우저' } });
    assert.equal(response.statusCode, 200, label); assert.notEqual(response.json().clientId, first.clientId, label);
    assert.deepEqual(Object.keys(response.json()).sort(), ['absoluteExpiresAt', 'clientId', 'csrfToken', 'expiresAt', 'reauthUntil', 'user'], label + ': 거절 사실을 응답에 드러내지 않는다');
  }
  assert.equal((await browser.send('GET', '/api/v1/session')).statusCode, 200, '신뢰할 수 없는 쿠키로 원래 기기의 세션을 끝내지 못한다');
  const elsewhere = new Browser(), denied = await elsewhere.savePolicy(await elsewhere.login(user.loginName), user.id, project);
  assert.equal(denied.statusCode, 403); assert.equal(denied.json().code, 'PROJECT_CONTROL_REQUIRED');
});

test('회수된 기기는 다시 쓰지 않는다', async () => {
  const user = await createUser(), browser = new Browser(), first = await browser.login(user.loginName);
  await pool.query('UPDATE anvil.clients SET revoked_at=now() WHERE id=$1', [first.clientId]);
  assert.notEqual((await browser.login(user.loginName)).clientId, first.clientId);
});

test('기기 쿠키가 있어도 비밀번호가 틀리면 로그인되지 않고 횟수 제한을 적용한다', async () => {
  const user = await createUser(), browser = new Browser(), first = await browser.login(user.loginName);
  assert.equal(browser.deviceNames().length, 1);
  const wrong = () => browser.copy().send('POST', '/api/v1/auth/login', { loginName: user.loginName, password: password + 'x', clientLabel: '웹 브라우저' });
  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await wrong()).statusCode, 401);
  assert.equal((await wrong()).statusCode, 429);
  assert.equal(await activeSessions(first.clientId), 1, '실패한 로그인은 기존 세션을 끝내지 않는다');
  // 같은 주소를 쓰는 뒤 시험이 막히지 않게 한다. 일회용 DB다.
  await pool.query('DELETE FROM anvil.auth_attempt_windows');
});

test('같은 기기 쿠키로 동시에 로그인하면 유효한 세션은 하나만 남는다', async () => {
  const user = await createUser(), browser = new Browser(), first = await browser.login(user.loginName);
  const both = await Promise.all([browser.copy(), browser.copy()].map(item => item.login(user.loginName)));
  assert.deepEqual(both.map(item => item.clientId), [first.clientId, first.clientId]);
  assert.equal(await activeSessions(first.clientId), 1);
});

test('한 브라우저를 두 사용자가 번갈아 써도 각자의 작업 권한이 남는다', async () => {
  const users = [await createUser(), await createUser()], browser = new Browser(), projects: string[] = [], clients: string[] = [];
  for (const user of users) { const session = await browser.login(user.loginName); clients.push(session.clientId); projects.push(await newProject(session)); await browser.logout(session); }
  for (const [index, user] of users.entries()) {
    const session = await browser.login(user.loginName), saved = await browser.savePolicy(session, user.id, projects[index]!);
    assert.equal(session.clientId, clients[index]); assert.equal(saved.statusCode, 200, saved.body); await browser.logout(session);
  }
});

test('기기 쿠키는 세션 쿠키 뒤에 안전한 속성으로 주고 본문과 감사 기록에 남기지 않는다', async () => {
  const user = await createUser(), browser = new Browser(), response = await browser.send('POST', '/api/v1/auth/login', { loginName: user.loginName, password, clientLabel: '웹 브라우저' });
  assert.equal(browser.setCookies.length, 2); assert.match(browser.setCookies[0]!, /^__Host-anvil\.sid=/);
  assert.match(browser.setCookies[1]!, /^__Host-anvil\.device\.[0-9a-f]{16}=[0-9a-f-]{36}\.[0-9a-f]{64}; Secure; HttpOnly; SameSite=Lax; Path=\/; Max-Age=34560000$/);
  const signature = browser.cookies.get(browser.deviceNames()[0]!)!.slice(37);
  assert(!response.body.includes(signature));
  assert(!JSON.stringify((await pool.query('SELECT * FROM anvil.auth_audit_events WHERE subject_ref=$1', [user.id])).rows).includes(signature));
  await browser.logout({ token: '', csrfToken: response.json().csrfToken, clientId: '' });
  assert.equal(browser.deviceNames().length, 1, '로그아웃해도 기기 쿠키는 남는다');
});
