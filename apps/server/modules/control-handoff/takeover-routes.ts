import type { FastifyInstance, FastifyRequest } from 'fastify';
import { parseWireJson } from '../../../../contracts/canonical.ts';
import { uuidV1 } from '../../../../contracts/runtime/validation-v1.ts';
import { AuthFailure } from '../access/repository.ts';
import type { AccessRoutesOptions } from '../access/routes.ts';
import { ControlTakeovers } from './control-takeover.ts';

type Params = { projectId: string };
function sessionToken(request: FastifyRequest): string {
  const found = (request.headers.cookie ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith('__Host-anvil.sid='));
  return found.length === 1 ? found[0]!.slice('__Host-anvil.sid='.length) : '';
}
function csrfToken(request: FastifyRequest): string {
  const csrf = request.headers['x-anvil-csrf'];
  if (typeof csrf !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(csrf)) throw new AuthFailure('CSRF_INVALID', 403);
  return csrf;
}
function projectId(request: FastifyRequest<{ Params: Params }>): string {
  if (!uuidV1(request.params.projectId) || Object.keys(request.query as object).length) throw new AuthFailure('INPUT_INVALID', 400);
  return request.params.projectId;
}

/** 소유자의 새 기기 이어받기와, 인계 화면에 보일 담당 후보의 이름만 등록한다. 다른 사용자에게 넘기는 정식 인계 주소는 열지 않는다. */
export function registerControlTakeoverRoutes(app: FastifyInstance, options: AccessRoutesOptions): void {
  const allowed = new URL(options.origin), takeovers = new ControlTakeovers(options.repository), path = '/api/v1/projects/:projectId/control/takeover';
  app.register(async control => {
    control.removeContentTypeParser('application/json');
    control.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 16_384 }, (_request, raw, done) => {
      try { done(null, parseWireJson(String(raw))); } catch { done(Object.assign(Error('INPUT_INVALID'), { statusCode: 400 }), undefined); }
    });
    control.addHook('onRequest', async request => {
      if (request.headers.host !== allowed.host) throw new AuthFailure('ORIGIN_INVALID', 403);
      if (request.method !== 'GET' && (request.headers.origin !== options.origin || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? ''))) throw new AuthFailure('ORIGIN_INVALID', 403);
    });
    control.get<{ Params: Params }>(path, request => takeovers.status(sessionToken(request), projectId(request)));
    control.get<{ Params: Params }>('/api/v1/projects/:projectId/control/people', request => takeovers.people(sessionToken(request), projectId(request)));
    control.post<{ Params: Params }>(path, request => takeovers.take(sessionToken(request), csrfToken(request), projectId(request), request.body));
  });
}
