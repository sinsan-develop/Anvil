import type { Request } from '@playwright/test';
/** Agent에게 시킨 일이 없는 프로젝트의 정상 응답. 화면이 여는 즉시 읽는 두 조회만 답하고 나머지는 null이다. */
export function idleAgentWork(request: Request, projectId: string) {
  if (request.method() !== 'GET') return null;
  const url = new URL(request.url()), base = `/api/v1/projects/${projectId}/`, observedAt = '2026-12-25T00:00:00.000Z';
  if (url.pathname === base + 'agent-runs' && !url.search) return { projectId, run: null, ready: [], observedAt };
  const assignmentId = url.searchParams.get('assignmentId');
  return url.pathname === base + 'agent-missions' && assignmentId && [...url.searchParams].length === 1 ? { projectId, assignmentId, busy: false, items: [], observedAt } : null;
}
