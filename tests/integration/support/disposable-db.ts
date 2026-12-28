import { randomUUID, type UUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { buildApp } from '../../../apps/server/app.ts';
import type { AccessRepository } from '../../../apps/server/modules/access/repository.ts';

const origin = 'https://localhost:3830';

/**
 * scripts/run-integration-tests.sh가 연습 DB에만 붙이는 표시를 확인한다.
 * 완료된 명령과 이력은 제품 규칙상 지울 수 없으므로, 이 시험들은 DB를 통째로 버리는 환경에서만 자료를 만든다.
 */
export async function requireDisposableDb(...pools: Pool[]) {
  for (const pool of pools) {
    const marked = await pool.query("SELECT current_setting('anvil.disposable',true)='1' AS marked").then(result => result.rows[0].marked === true, async error => { await Promise.allSettled(pools.map(item => item.end())); throw error; });
    if (!marked) { await Promise.allSettled(pools.map(item => item.end())); throw Error('DISPOSABLE_DB_REQUIRED_NOT_SKIP'); }
  }
}

/** 실제 초안 저장과 프로젝트 생성 API로 프로젝트를 만든다. 회원·제어권·이력을 직접 넣지 않는다. */
export async function createQaProject(access: AccessRepository, login: { token: string; csrfToken: string; clientId: string }, input: { name: string; purpose: string; desiredOutcome: string }): Promise<UUID> {
  const artifactRoot = await mkdtemp(join(tmpdir(), 'anvil-qa-project-')), app = buildApp({}, undefined, { repository: access, origin, artifactRoot });
  try {
    const headers = { host: 'localhost:3830', origin, cookie: '__Host-anvil.sid=' + login.token, 'x-anvil-csrf': login.csrfToken };
    const post = async (url: string, payload: Record<string, unknown>) => {
      const response = await app.inject({ method: 'POST', url, headers, payload: { schemaVersion: 1, commandId: randomUUID(), clientId: login.clientId, ...payload } });
      if (response.statusCode !== 201) throw Error('QA_PROJECT_NOT_CREATED: ' + response.body);
      return response.json();
    };
    const method = await app.inject({ method: 'GET', url: '/api/v1/methodologies/a6f20000-0000-4000-8000-000000000001/versions/2', headers });
    if (method.statusCode !== 200) throw Error('QA_METHOD_UNAVAILABLE: ' + method.body);
    const draft = await post('/api/v1/project-drafts', { targetId: null, expectedVersion: 0, ...input, sourceMode: 'EMPTY', methodologySelection: { kind: 'CONFIRMED_REFERENCE', versionRef: method.json().ref }, artifactRefs: [] });
    return (await post('/api/v1/projects', { draftId: draft.draftId, draftVersion: draft.version ?? 1 })).id;
  } finally { await app.close(); await rm(artifactRoot, { recursive: true, force: true }); }
}

async function updateWithoutTriggers(admin: Pool, table: 'project_control' | 'project_members', sql: string, args: unknown[]) {
  const db = await admin.connect();
  try {
    await db.query('BEGIN'); await db.query(`ALTER TABLE anvil.${table} DISABLE TRIGGER USER`);
    const updated = await db.query(sql, args);
    await db.query(`ALTER TABLE anvil.${table} ENABLE TRIGGER USER`);
    if (updated.rowCount !== 1) throw Error('QA_STATE_NOT_CHANGED');
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; } finally { db.release(); }
}

/**
 * 제어권이 바뀌거나 회수된 상태를 만들고, 돌려주는 함수로 되돌린다.
 * 제품에서는 인계 수락으로만 바뀌므로 트리거를 잠시 끈다. 인계 절차 자체를 검사하는 데 쓰지 않는다.
 */
export async function simulateControl(admin: Pool, projectId: string, change: { generation: number } | { revoked: true }) {
  const write = (sql: string, args: unknown[]) => updateWithoutTriggers(admin, 'project_control', sql, args);
  const before = (await admin.query('SELECT generation,revoked_at FROM anvil.project_control WHERE project_id=$1', [projectId])).rows[0];
  if ('revoked' in change) await write('UPDATE anvil.project_control SET revoked_at=clock_timestamp() WHERE project_id=$1', [projectId]);
  else await write('UPDATE anvil.project_control SET generation=$2 WHERE project_id=$1', [projectId, change.generation]);
  return () => write('UPDATE anvil.project_control SET generation=$2,revoked_at=$3 WHERE project_id=$1', [projectId, before.generation, before.revoked_at]);
}

/** 참여가 회수된 상태를 만든다. 회수 명령 자체를 검사하는 데 쓰지 않는다. */
export const simulateMembershipRevoked = (admin: Pool, projectId: string, userId: string) => updateWithoutTriggers(admin, 'project_members', 'UPDATE anvil.project_members SET revoked_at=clock_timestamp() WHERE project_id=$1 AND user_id=$2', [projectId, userId]);

/** 같은 명령을 동시에 보내면 하나만 처리된다. 나머지는 같은 결과이거나 정확히 정해진 409여야 한다. 처리된 응답을 돌려준다. */
// 먼저 온 업로드가 파일을 쓰는 중이면 나중 요청은 409가 아니라 503 '결과 확인 필요'를 받는다. 그런 경로만 inProgressCode를 넘긴다.
export function singleFlight<T extends { statusCode: number; body: string; json(): any }>(responses: readonly T[], status: number, busyCode: string, inProgressCode?: string): T {
  const done = responses.filter(item => item.statusCode === status);
  if (!done.length) throw Error('QA_NO_WINNER: ' + responses.map(item => item.body).join(' | '));
  for (const item of responses) if (item.statusCode === status ? item.body !== done[0]!.body : !(item.statusCode === 409 && item.json().code === busyCode || item.statusCode === 503 && inProgressCode !== undefined && item.json().code === inProgressCode)) throw Error('QA_UNEXPECTED_CONCURRENT_RESULT: ' + item.body);
  return done[0]!;
}
