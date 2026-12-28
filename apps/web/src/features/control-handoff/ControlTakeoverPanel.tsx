import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiClient, ApiError } from '../../api/client.ts';
import { Help } from '../../shell/Help.ts';
import { routeHref } from '../../shell/routes.ts';
import type { ControlSession } from './api.ts';
import { readTakeoverStatus, reauthenticateForTakeover, takeOverControl, type TakeoverStatus } from './takeover-api.ts';

const reasons: Record<string, string> = {
  PROJECT_ARCHIVED: '보관된 프로젝트는 이어받을 수 없습니다.',
  PROJECT_WRITE_DENIED: '프로젝트 소유자만 이어받을 수 있습니다.',
  NOT_FOUND: '프로젝트를 찾을 수 없거나 참여하고 있지 않습니다.',
  CONTROL_TAKEOVER_NOT_ALLOWED: '작업 권한이 다른 사용자에게 있거나 회수되어 이 방법으로 옮길 수 없습니다.',
  CONTROL_TAKEOVER_EXECUTION_PRESENT: '쓰기 권한을 주거나 회수하는 중이거나, 상태를 확인할 수 없거나, 실행 기록이 있는 프로젝트는 옮기지 않습니다. PC를 켜 둔 채 잠시 뒤 다시 확인하고, 그래도 같으면 이전 브라우저에서 쓰기 권한을 회수한 뒤 다시 확인하세요.',
  CONTROL_TAKEOVER_SESSION_ACTIVE: '이전 기기에 로그인이 남아 있습니다. 그 로그인을 끝내기로 선택한 뒤 다시 시도하세요.',
  CONTROL_GENERATION_CONFLICT: '그 사이 작업 권한이 바뀌어 옮기지 않았습니다. 아래의 새 상태를 확인하세요.',
  REAUTHENTICATION_REQUIRED: '비밀번호 확인 시간이 지났습니다. 비밀번호를 다시 입력하세요.',
  AUTH_RATE_LIMITED: '비밀번호 확인을 너무 많이 시도했습니다. 잠시 뒤 다시 시도하세요.',
};
interface Props { client: ApiClient; projectId: string; session: ControlSession; onSession: (session: unknown) => void; onAuthenticationLost: () => void }

/** 소유자가 다른 기기에 남은 자기 작업 권한을 이 기기로 옮긴다. 확인 단추를 누르기 전에는 아무 요청도 보내지 않는다. */
export function ControlTakeoverPanel({ client, projectId, session, onSession, onAuthenticationLost }: Props) {
  const [status, setStatus] = useState<TakeoverStatus | null>(null), [busy, setBusy] = useState(false), [failure, setFailure] = useState<string | null>(null);
  const [password, setPassword] = useState(''), [endPrevious, setEndPrevious] = useState(false), [moved, setMoved] = useState(false);
  const mounted = useRef(false), running = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function load(): Promise<TakeoverStatus | null> {
    try { const value = await readTakeoverStatus(client, projectId); if (mounted.current) setStatus(value); return value; }
    catch (cause) {
      if (!mounted.current) return null;
      const error = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
      setStatus(null); setFailure(reasons[error.code] ?? '이어받기 상태를 확인하지 못했습니다. 권한이 옮겨졌는지도 알 수 없으니 잠시 뒤 다시 확인하세요.');
      if (error.status === 401) onAuthenticationLost();
      return null;
    }
  }
  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true); setFailure(null);
    try { await work(); } finally { running.current = false; if (mounted.current) setBusy(false); }
  }
  const check = () => run(async () => { setMoved(false); setEndPrevious(false); await load(); });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const shown = status, secret = password;
    if (!ready || !shown?.control) return;
    const control = shown.control;
    void run(async () => {
      setPassword('');
      let current: ControlSession;
      try { current = await reauthenticateForTakeover(client, session, secret); }
      catch (cause) {
        const error = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
        if (mounted.current) setFailure(error.status === 401 ? '비밀번호가 맞지 않습니다. 작업 권한은 옮기지 않았습니다.' : reasons[error.code] ?? '비밀번호를 확인하지 못했습니다. 작업 권한은 옮기지 않았습니다.');
        return;
      }
      onSession(current);
      let refused: ApiError | null = null;
      try { await takeOverControl(client, current, projectId, control, endPrevious); }
      catch (cause) { refused = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID'); }
      if (!mounted.current) return;
      if (refused?.status === 401) { onAuthenticationLost(); return; }
      setEndPrevious(false);
      // 응답이 없거나 알 수 없어도 다시 보내지 않는다. 지금 상태가 이 기기이면 옮겨진 것이다.
      const after = await load();
      if (!mounted.current || !after) return;
      if (after.state === 'CURRENT') setMoved(true);
      else setFailure(refused ? reasons[refused.code] ?? '작업 권한을 옮기지 못했습니다. 아래의 현재 상태를 확인하세요.' : '작업 권한이 그 사이 다시 바뀌었습니다. 아래의 현재 상태를 확인하세요.');
    });
  };
  const device = status?.previousDevice, available = status?.state === 'AVAILABLE';
  const ready = available && !busy && password.length > 0 && (!device?.sessionActive || endPrevious);
  return <section className="status-card auth-form" aria-label="이 기기에서 이어서 작업">
    <div className="title-row"><h3>이 기기에서 이어서 작업</h3><Help><span>다른 기기에서 하던 내 프로젝트를 이 기기로 옮깁니다. 저장된 문서와 이력은 바뀌지 않습니다.</span><span>옮기면 이전 기기에서는 저장할 수 없습니다. 이전 기기에서 저장하지 않은 내용은 옮겨지지 않습니다.</span></Help></div>
    <button type="button" disabled={busy} onClick={() => { void check(); }}>이어받기 상태 확인</button>
    {busy ? <p role="status">확인 중입니다.</p> : null}
    {failure ? <p role="alert">{failure}</p> : null}
    {moved ? <p role="status">이제 이 기기에서 저장할 수 있습니다. <a href={routeHref('workspace', projectId)}>프로젝트 작업으로 가기</a></p> : null}
    {status && !moved && status.state === 'CURRENT' ? <p role="status">작업 권한이 이미 이 기기에 있습니다.</p> : null}
    {status?.state === 'UNAVAILABLE' ? <p>{reasons[status.reason!] ?? '지금은 이어받을 수 없습니다.'}</p> : null}
    {available && device ? <>
      <dl><dt>지금 권한이 있는 기기</dt><dd>{device.label}</dd><dt>마지막 사용</dt><dd>{device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString('ko-KR') : '기록 없음'}</dd><dt>그 기기의 로그인</dt><dd>{device.sessionActive ? '남아 있음' : '없음'}</dd><dt>다시 요청할 승인</dt><dd>{status!.approvalsToRepeat}건</dd></dl>
      <form onSubmit={submit}>
        <p>PC 연결은 그대로 이어집니다. 지금 하는 임무도 이어지지만, 파일 작업은 권한이 연장되지 않아 10분 안에 멈출 수 있고 이어서 하기로 한 다음 임무는 시작하지 않습니다. 옮긴 뒤 이 기기에서 중지하거나 다시 시작할 수 있습니다.</p>
        {device.sessionActive ? <label className="check-label"><input type="checkbox" name="end-previous-session" checked={endPrevious} disabled={busy} onChange={event => setEndPrevious(event.target.checked)} />그 기기의 로그인을 끝냅니다. 저장하지 않은 내용은 사라질 수 있습니다</label> : null}
        <label>비밀번호 확인<input type="password" value={password} disabled={busy} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required /></label>
        <button disabled={!ready}>이 기기에서 이어서 작업</button>
      </form>
    </> : null}
  </section>;
}

/** 작업 권한이 없어 거절된 곳에서만 이어받기 화면으로 가는 링크를 보여 준다. */
export function ControlTakeoverLink({ code, projectId }: { code: string | undefined; projectId: string }) {
  return code === 'PROJECT_CONTROL_REQUIRED' ? <> <a href={routeHref('control', projectId)}>이 기기에서 이어서 작업</a></> : null;
}
