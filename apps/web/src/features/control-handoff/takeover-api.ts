import { ApiClient, ApiError } from '../../api/client.ts';
import type { ControlSession } from './api.ts';

export interface TakeoverStatus {
  projectId: string; observedAt: string; state: 'CURRENT' | 'AVAILABLE' | 'UNAVAILABLE'; reason: string | null;
  control: { generation: number; version: number } | null;
  previousDevice: { label: string; lastSeenAt: string | null; sessionActive: boolean } | null; approvalsToRepeat: number;
}
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const positive = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
const time = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const path = (projectId: string) => `/api/v1/projects/${projectId}/control/takeover`;

export async function readTakeoverStatus(client: ApiClient, projectId: string): Promise<TakeoverStatus> {
  const value = await client.get<unknown>(path(projectId));
  if (!exact(value, ['projectId', 'observedAt', 'state', 'reason', 'control', 'previousDevice', 'approvalsToRepeat']) || value.projectId !== projectId || !time(value.observedAt)
    || !['CURRENT', 'AVAILABLE', 'UNAVAILABLE'].includes(String(value.state)) || (value.state === 'UNAVAILABLE') !== (typeof value.reason === 'string') || value.state !== 'UNAVAILABLE' && value.reason !== null
    || value.control !== null && (!exact(value.control, ['generation', 'version']) || !positive(value.control.generation) || !positive(value.control.version))
    || value.previousDevice !== null && (!exact(value.previousDevice, ['label', 'lastSeenAt', 'sessionActive']) || typeof value.previousDevice.label !== 'string' || value.previousDevice.lastSeenAt !== null && !time(value.previousDevice.lastSeenAt) || typeof value.previousDevice.sessionActive !== 'boolean')
    || value.state === 'AVAILABLE' && (value.control === null || value.previousDevice === null) || !Number.isSafeInteger(value.approvalsToRepeat) || Number(value.approvalsToRepeat) < 0) throw new ApiError('RESPONSE_INVALID');
  return value as unknown as TakeoverStatus;
}

/** 비밀번호를 다시 확인한다. 성공하면 로그인 값이 바뀌므로 이어지는 요청은 돌려준 세션을 써야 한다. */
export async function reauthenticateForTakeover(client: ApiClient, session: ControlSession, password: string): Promise<ControlSession> {
  const value = await client.postAuth<ControlSession & { reauthUntil: string }>('reauthenticate', { password }, session.csrfToken);
  if (value?.user?.id !== session.user.id || value.clientId !== session.clientId || !/^[A-Za-z0-9_-]{43}$/.test(value.csrfToken) || !(Date.parse(value.reauthUntil) > Date.now())) throw new ApiError('RESPONSE_INVALID');
  return value;
}

/** 한 번만 보낸다. 응답을 확인하지 못하면 부르는 쪽이 현재 상태를 조회해 결과를 확인한다. */
export async function takeOverControl(client: ApiClient, session: ControlSession, projectId: string, control: { generation: number; version: number }, endPreviousSession: boolean): Promise<void> {
  const commandId = crypto.randomUUID();
  const body = { schemaVersion: 1, commandId, clientId: session.clientId, expectedGeneration: control.generation, expectedVersion: control.version, endPreviousSession, reason: '소유자가 이 기기에서 이어서 작업하기로 직접 선택' };
  let response: Response;
  try { response = await client.transport.call(globalThis, path(projectId), { method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Anvil-CSRF': session.csrfToken }, body: JSON.stringify(body) }); }
  catch { throw new ApiError('CONNECTION_LOST'); }
  let value: any;
  try { value = await response.json(); } catch { throw new ApiError('RESPONSE_INVALID', response.status); }
  if (!response.ok) throw new ApiError(typeof value?.code === 'string' && /^[A-Z_]{1,64}$/.test(value.code) ? value.code : 'REQUEST_FAILED', response.status);
  const next = value?.data?.nextControl;
  if (value?.status !== 'APPLIED' || value.commandId !== commandId || value.projectId !== projectId || next?.actorId !== session.user.id || next.clientId !== session.clientId || next.generation !== control.generation + 1) throw new ApiError('RESPONSE_INVALID', response.status);
}
