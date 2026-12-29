import type { FastifyInstance, FastifyRequest } from 'fastify';

/** 앱은 http로 듣고 https는 설정한 중계 서버가 맡는다고 정한다. trustProxy만 켠 앱은 여기에 들지 않는다. */
export function proxyTerminatesHttps(app: FastifyInstance): void { app.decorate('proxyTerminatesHttps', true); }

/** 접속한 쪽이 https를 썼는가. 앱에 직접 온 TLS이거나, 위처럼 정한 앱에서 중계 서버가 https로 받았다고 알린 요청이다. 중계 서버가 아닌 곳이 붙인 표시는 Fastify가 무시한다. */
export const arrivedOverHttps = (request: FastifyRequest): boolean => (request.raw.socket as { encrypted?: boolean }).encrypted === true
  || ((request.server as { proxyTerminatesHttps?: boolean }).proxyTerminatesHttps === true && request.protocol === 'https');
