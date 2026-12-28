import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { authorizationCheckFailure } from '../../../apps/server/http/db-failure.ts';
import { buildApp } from '../../../apps/server/app.ts';
import { AuthFailure } from '../../../apps/server/modules/access/repository.ts';

const failure = (code: string, message: string, extra: object = {}) => Object.assign(Error(message), { code, ...extra });
const missing = failure('42501', 'permission denied for table commands', { routine: 'aclcheck_error', where: 'PL/pgSQL function anvil.normal_queue_authorized(uuid,uuid) line 4 at SQL statement' });

test('권한 누락과 없는 함수·표·열만 시스템 권한 오류로 본다', () => {
  assert.deepEqual(authorizationCheckFailure(missing), { check: 'normal_queue_authorized' });
  for (const code of ['42883', '42P01', '42703']) assert.deepEqual(authorizationCheckFailure(failure(code, 'does not exist')), { check: null });
  assert.equal(authorizationCheckFailure(failure('42501', 'APPROVAL_REQUEST_COMMAND_REQUIRED', { routine: 'exec_stmt_raise' })), null);
  for (const other of [failure('23505', 'duplicate key'), failure('P0001', 'REFUSED'), new AuthFailure('APPROVAL_REQUIRED', 412), Error('x'), null, undefined, 'x', { code: '42501' }]) assert.equal(authorizationCheckFailure(other), null);
});

test('앱은 권한 오류를 승인 거절·저장 실패와 다른 코드로 알리고 SQL과 값을 내보내지 않는다', async t => {
  const logs: string[] = []; t.mock.method(console, 'error', (...args: unknown[]) => { logs.push(args.join(' ')); });
  const app = buildApp(); let error: unknown = missing;
  app.get('/qa-failure', async () => { throw error; });
  try {
    const read = async () => { const r = await app.inject('/qa-failure'); return [r.statusCode, r.json()] as const; };
    const [status, body] = await read();
    assert.equal(status, 503); assert.equal(body.code, 'AUTHORIZATION_CHECK_FAILED'); assert.equal(body.retryDisposition, 'reconcile-first'); assert.doesNotMatch(JSON.stringify(body), /commands|permission|normal_queue/);
    assert.equal(logs.length, 1); assert.match(logs[0]!, /ANVIL_AUTHORIZATION_CHECK_FAILED/); assert.match(logs[0]!, /normal_queue_authorized/); assert.ok(logs[0]!.includes(body.requestId)); assert.doesNotMatch(logs[0]!, /permission denied|SQL statement/);
    error = failure('42501', 'APPROVAL_REQUEST_COMMAND_REQUIRED'); assert.deepEqual([(await read())[0], (await read())[1].code], [503, 'STORAGE_FAILED']);
    error = new AuthFailure('APPROVAL_REQUIRED', 412); assert.deepEqual([(await read())[0], (await read())[1].code], [412, 'APPROVAL_REQUIRED']);
    assert.equal(logs.length, 1);
  } finally { await app.close(); }
});

test('도구 경계 준비의 사람 요청도 같은 코드를 보내고 기계 요청의 응답은 그대로다', async t => {
  t.mock.method(console, 'error', () => {});
  const { registerNativePreparationRoutes } = await import('../../../apps/server/modules/executions/native-preparation-routes.ts');
  const app = Fastify(), url = '/api/v1/projects/:projectId/native-boundary-preparations', commandId = '11000000-0000-4000-8000-000000000001';
  registerNativePreparationRoutes(app, { enabled: true });
  let error: unknown = missing; app.addHook('preHandler', async () => { throw error; });
  try {
    const send = async (path: string) => { const r = await app.inject({ method: 'POST', url: path, payload: { commandId } }); return [r.statusCode, r.json()] as const; };
    assert.deepEqual(await send(url.replace(':projectId', commandId)), [503, { code: 'AUTHORIZATION_CHECK_FAILED', requestId: commandId }]);
    assert.equal((await send(`/api/v1/connector/native-preparations/${commandId}/consume`))[1].code === 'AUTHORIZATION_CHECK_FAILED', false);
    error = Error('x'); assert.deepEqual(await send(url.replace(':projectId', commandId)), [503, { code: 'NATIVE_SOURCE_UNAVAILABLE', requestId: commandId }]);
  } finally { await app.close(); }
});
