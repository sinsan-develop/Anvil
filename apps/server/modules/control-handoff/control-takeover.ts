import { AuthFailure, type AccessRepository } from '../access/repository.ts';
import { projectMember, recordProjectDenial } from '../access/project-command.ts';
import { canonicalJson } from '../../../../contracts/canonical.ts';
import { recordV1, uuidV1 } from '../../../../contracts/runtime/validation-v1.ts';
import { inspectArtifact } from '../../storage/sensitive-inspection.ts';

export interface ControlTakeoverStatus {
  projectId: string; observedAt: string; state: 'CURRENT' | 'AVAILABLE' | 'UNAVAILABLE'; reason: string | null;
  control: { generation: number; version: number } | null;
  previousDevice: { label: string; lastSeenAt: string | null; sessionActive: boolean } | null; approvalsToRepeat: number;
}
interface TakeoverRequest { schemaVersion: 1; commandId: string; clientId: string; expectedGeneration: number; expectedVersion: number; endPreviousSession: boolean; reason: string }

/** DB 확인 함수가 스스로 거절한 코드만 그대로 알린다. 그 밖의 오류는 저장 장애로 남긴다. */
const refusals: Record<string, number> = {
  INPUT_INVALID: 400, NOT_FOUND: 404, PROJECT_WRITE_DENIED: 403, PROJECT_ARCHIVED: 412, REAUTHENTICATION_REQUIRED: 412, IDEMPOTENCY_CONFLICT: 409,
  CONTROL_TAKEOVER_NOT_ALLOWED: 409, CONTROL_GENERATION_CONFLICT: 409, CONTROL_TAKEOVER_EXECUTION_PRESENT: 409, CONTROL_TAKEOVER_SESSION_ACTIVE: 409,
};
function refused(error: unknown): never {
  const { code, message } = error as { code?: string; message?: string };
  if (code === 'P0001' && message && Object.hasOwn(refusals, message)) throw new AuthFailure(message, refusals[message]);
  if (code === '42501' && message === 'FN01_ACTIVE_SESSION_REQUIRED') throw new AuthFailure('AUTH_REQUIRED');
  throw error;
}
function readRequest(value: unknown): TakeoverRequest {
  const positive = (item: unknown) => Number.isSafeInteger(item) && Number(item) > 0;
  if (!recordV1(value, ['schemaVersion', 'commandId', 'clientId', 'expectedGeneration', 'expectedVersion', 'endPreviousSession', 'reason'])
    || value.schemaVersion !== 1 || !uuidV1(value.commandId) || !uuidV1(value.clientId) || !positive(value.expectedGeneration) || !positive(value.expectedVersion)
    || typeof value.endPreviousSession !== 'boolean' || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 2000
    || value.reason.includes('\0') || !value.reason.isWellFormed() || inspectArtifact(Buffer.from(value.reason, 'utf8')).state === 'SUSPECTED') throw new AuthFailure('INPUT_INVALID', 400);
  return value as unknown as TakeoverRequest;
}

/** 소유자가 자기 프로젝트의 작업 권한을 지금 쓰는 기기로 옮긴다. 조건과 기록은 DB 함수가 한 거래에서 확인하고 저장한다. */
export class ControlTakeovers {
  #access: AccessRepository;
  constructor(access: AccessRepository) { this.#access = access; }
  status(token: string, projectId: string): Promise<ControlTakeoverStatus> {
    return this.#access.authenticated(token, null, async (db, actor) => {
      try { return (await db.query('SELECT anvil.fn15_takeover_status($1,$2,$3,$4) AS value', [actor.authSession!.id, actor.actorId, actor.clientId, projectId])).rows[0].value; } catch (error) { return refused(error); }
    });
  }
  /** 담당이거나 담당이 될 수 있는 참여자에게만 서로의 이름을 알린다. 누가 요청했는지 모르고 넘기지 않게 한다. */
  people(token: string, projectId: string): Promise<{ projectId: string; people: { userId: string; displayName: string; participation: string }[] }> {
    return this.#access.authenticated(token, null, async (db, actor) => {
      if ((await projectMember(db, actor, projectId)).participation === 'VIEWER') throw new AuthFailure('ACCESS_DENIED', 403);
      const rows = (await db.query("SELECT u.id,u.display_name,m.participation FROM anvil.project_members m JOIN anvil.users u ON u.id=m.user_id WHERE m.project_id=$1 AND m.revoked_at IS NULL AND m.participation IN('OWNER','HANDOFF_ELIGIBLE') ORDER BY m.joined_at,u.id LIMIT 200", [projectId])).rows;
      return { projectId, people: rows.map(row => ({ userId: row.id, displayName: row.display_name, participation: row.participation })) };
    });
  }
  async take(token: string, csrf: string, projectId: string, value: unknown): Promise<Record<string, unknown>> {
    const request = readRequest(value);
    const move = () => this.#access.authenticated(token, csrf, async (db, actor) => {
      if (request.clientId !== actor.clientId) throw new AuthFailure('INPUT_INVALID', 400);
      const command = canonicalJson({ ...request, operation: 'takeOverControl', projectId });
      try {
        const { result, endedSessionIds } = (await db.query('SELECT anvil.fn15_takeover_control($1,$2,$3,$4,$5::jsonb) AS value', [actor.authSession!.id, actor.actorId, actor.clientId, projectId, command])).rows[0].value;
        for (const id of endedSessionIds) this.#access.installationKeyRegistry?.invalidateSession(id);
        return result;
      } catch (error) { return refused(error); }
    });
    try {
      // PC가 임무 결과를 보고하는 순간과 겹치면 DB가 한쪽을 취소한다. 취소된 이어받기는 저장된 것이 없으므로 같은 요청을 한 번만 다시 보낸다.
      return await move().catch(error => { if ((error as { code?: string }).code !== '40P01') throw error; return move(); });
    } catch (error) {
      if (error instanceof AuthFailure && error.statusCode !== 400) await recordProjectDenial(this.#access, token, projectId, error);
      throw error;
    }
  }
}
