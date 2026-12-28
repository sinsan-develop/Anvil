import { Help } from '../../shell/Help.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiClient, ApiError } from '../../api/client.ts';
import { getPinnedForm, listForms, type FormSummary, type FormVersion } from '../methodologies/forms-api.ts';
import { verifyFormVersionIntegrity } from '../methodologies/form-version-read.ts';
import type { DocumentBuffer, DocumentSession } from './editor-api.ts';
import { listDocumentMaterials, prepareStoredImport, readImportUsageDocument, storedImportSelections, readStoredImport, type ImportUsageSelection, type ImportSummary, type MaterialPage, type ProposalSummary, type StoredImportView } from './materials-api.ts';
import { prepareStoredProposalDiffTrace, readSelectedProposalDocument, readStoredProposal, resumeStoredProposal, selectedProposalVersion, type ProposalComparison } from './proposal-api.ts';
import { documentVersionHref } from '../../shell/routes.ts';

function requiredSectionCoverage(view: ProposalComparison, form: FormVersion) {
  if (!['AF02', 'AF04'].includes(form.definition.formCode)) throw new ApiError('PROPOSAL_FORM_UNSUPPORTED', 422);
  const lines = view.proposedBody.split(/\r\n|\n|\r/);
  const sections = view.proposal.proposedContent.sections;
  if (!Array.isArray(sections) || sections.length > 200) throw new ApiError('PROPOSAL_SECTIONS_INVALID', 422);
  const itemIds = new Set(form.definition.items.map(item => item.itemId));
  const seenItems = new Set<string>(), seenStarts = new Set<number>();
  const located = sections.map(({ itemId, anchor }) => {
    const start = Number(anchor?.slice(5)) - 1;
    if (!/^line:[1-9][0-9]{0,7}$/.test(anchor) || start >= lines.length ||
        !itemIds.has(itemId) || seenItems.has(itemId) || seenStarts.has(start)) throw new ApiError('PROPOSAL_SECTIONS_INVALID', 422);
    seenItems.add(itemId); seenStarts.add(start);
    return { itemId, start };
  }).sort((a, b) => a.start - b.start);
  const covered = new Set(located.filter(({ start }, index) =>
    lines.slice(start, located[index + 1]?.start ?? lines.length).some(line => line.trim() !== '')
  ).map(item => item.itemId));
  const required = form.definition.items.filter(item => item.required);
  return { formRef: form.ref, formCode: form.definition.formCode, total: required.length,
    missing: required.filter(item => !covered.has(item.itemId)).map(({ itemId, title }) => ({ itemId, title })) };
}

export function MaterialLibrary({ client, projectId, session, canPrepare, onPrepared, onBusy, onAuthenticationLost }: { client: ApiClient; projectId: string; session: DocumentSession; canPrepare: boolean; onPrepared: (buffer: DocumentBuffer) => void; onBusy: (busy: boolean) => void; onAuthenticationLost: () => void }) {
  const [imports, setImports] = useState<MaterialPage<ImportSummary> | null>(null), [proposals, setProposals] = useState<MaterialPage<ProposalSummary> | null>(null);
  const [importStatus, setImportStatus] = useState(''), [proposalStatus, setProposalStatus] = useState(''), [importCursor, setImportCursor] = useState<string | null>(null), [proposalCursor, setProposalCursor] = useState<string | null>(null), [reload, setReload] = useState(0);
  const [importLoading, setImportLoading] = useState(true), [proposalLoading, setProposalLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState<ApiError | null>(null);
  const [importView, setImportView] = useState<StoredImportView | null>(null), [proposalView, setProposalView] = useState<ProposalComparison | null>(null), [acknowledged, setAcknowledged] = useState(false);
  const [forms, setForms] = useState<FormSummary[]>([]), [selectedForm, setSelectedForm] = useState('');
  type Scope = { client: ApiClient; transport: ApiClient['transport']; projectId: string; userId: string; clientId: string; csrf:string };
  const scopeRef = useRef<Scope>({ client, transport: client.transport, projectId, userId: session.user.id, clientId: session.clientId,csrf:session.csrfToken });
  if (scopeRef.current.client !== client || scopeRef.current.transport !== client.transport || scopeRef.current.projectId !== projectId || scopeRef.current.userId !== session.user.id || scopeRef.current.clientId !== session.clientId || scopeRef.current.csrf !== session.csrfToken) scopeRef.current = { client, transport: client.transport, projectId, userId: session.user.id, clientId: session.clientId,csrf:session.csrfToken };
  const scope = scopeRef.current;
  const [importScope, setImportScope] = useState<Scope | null>(null);
  const shownImport = importScope === scope ? importView : null;
  const importSignature = shownImport ? JSON.stringify(shownImport.candidate) : '';
  const [proposalScope, setProposalScope] = useState<Scope | null>(null);
  const shownProposal = proposalScope === scope ? proposalView : null;
  const signature = shownProposal ? JSON.stringify({ proposal: shownProposal.proposal, base: { id: shownProposal.base.document.id, version: shownProposal.base.document.version, contentHash: shownProposal.base.document.contentHash, title: shownProposal.base.document.title, formRef: shownProposal.base.document.formRef, stageNodeRef: shownProposal.base.document.stageNodeRef } }) : '';
  const latest = useRef({ scope, view: shownProposal, signature, importView: shownImport, importSignature }); latest.current = { scope, view: shownProposal, signature, importView: shownImport, importSignature };
  const selectionGeneration = useRef(0), resultGeneration = useRef(0);
  const resultRoute = globalThis.location?.hash;
  type ResultBinding = { scope: Scope; view: ProposalComparison; signature: string; current: () => boolean; value: Awaited<ReturnType<typeof readSelectedProposalDocument>> | null; loading: boolean; error: ApiError | null };
  const [result, setResult] = useState<ResultBinding | null>(null);
  const visibleResult = result?.scope === scope && result.view === shownProposal && result.signature === signature && result.current() ? result : null;
  const coverageGeneration = useRef(0), coverageFlight = useRef<(() => boolean) | null>(null);
  const coverageRoute = globalThis.location?.hash;
  type CoverageBinding = {
    scope: Scope; view: ProposalComparison; route: string | undefined;
    loading: boolean; value: ReturnType<typeof requiredSectionCoverage> | null; error: ApiError | null;
  };
  const [coverage, setCoverage] = useState<CoverageBinding | null>(null);
  const visibleCoverage = coverage?.scope === scope && coverage.view === shownProposal && coverage.route === coverageRoute ? coverage : null;
  useLayoutEffect(() => () => { coverageGeneration.current++; resultGeneration.current++; }, []);
  const usageGeneration = useRef(0);
  type UsageBinding = { scope: Scope; view: StoredImportView; signature: string; selection: ImportUsageSelection; value: Awaited<ReturnType<typeof readImportUsageDocument>> | null; loading: boolean; error: ApiError | null };
  const [usage, setUsage] = useState<UsageBinding | null>(null);
  const visibleUsage = usage?.scope === scope && usage.view === shownImport && usage.signature === importSignature ? usage : null;
  const selectedVersion = shownProposal ? selectedProposalVersion(shownProposal) : null;
  const mounted = useRef(true), running = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // 후보와 제안은 같은 보호 접근을 관측하되 각 목록의 페이지 요청은 따로 관리한다.
  const accessGeneration = useRef(0), deniedScope = useRef<Scope | null>(null);
  function observeAccess() {
    const generation = accessGeneration.current;
    return () => mounted.current && scopeRef.current === scope && scope.client.transport === scope.transport
      && deniedScope.current !== scope && generation === accessGeneration.current;
  }
  function failed(cause: unknown) {
    if (!mounted.current) return;
    const e = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
    setError(e);
    if (![401,403,404].includes(e.status)) return;
    accessGeneration.current++; deniedScope.current = scope;
    setImportView(null); setProposalView(null); setResult(null); setUsage(null); setCoverage(null);
    setImports(null); setProposals(null); setImportLoading(false); setProposalLoading(false);
    if (e.status === 401) onAuthenticationLost();
  }
  function detailAccessLost(error: ApiError) {
    // 문서 조회의 NOT_FOUND는 프로젝트 접근 상실과 대상 부재를 구분하지 않는다.
    const missingAccess = error.status === 404 && (error.code === 'NOT_FOUND' || error.code === 'PROJECT_NOT_FOUND');
    if (error.status !== 401 && !missingAccess) return false;
    failed(error);
    return true;
  }
  useEffect(() => {
    const accessCurrent = observeAccess();
    if (!accessCurrent()) return;
    let current = true; setImportLoading(true);
    listDocumentMaterials(client,projectId,'imports',importCursor,importStatus).then(value => { if (current && accessCurrent()) setImports(old => importCursor && old ? { ...value, items: [...new Map([...old.items,...value.items].map(v => [v.id,v])).values()] } : value); }).catch(e => { if (current && accessCurrent()) failed(e); }).finally(() => { if (current && accessCurrent()) setImportLoading(false); });
    return () => { current = false; };
  }, [scope,importCursor,importStatus,reload]);
  useEffect(() => {
    const accessCurrent = observeAccess();
    if (!accessCurrent()) return;
    let current = true; setProposalLoading(true);
    listDocumentMaterials(client,projectId,'proposals',proposalCursor,proposalStatus).then(value => { if (current && accessCurrent()) setProposals(old => proposalCursor && old ? { ...value, items: [...new Map([...old.items,...value.items].map(v => [v.id,v])).values()] } : value); }).catch(e => { if (current && accessCurrent()) failed(e); }).finally(() => { if (current && accessCurrent()) setProposalLoading(false); });
    return () => { current = false; };
  }, [scope,proposalCursor,proposalStatus,reload]);
  async function open(kind: 'IMPORT' | 'PROPOSAL', id: string) {
    const accessCurrent = observeAccess();
    if (running.current || !accessCurrent()) return;
    const generation = ++selectionGeneration.current, openedScope = scope;
    const active = () => accessCurrent() && selectionGeneration.current === generation;
    resultGeneration.current++; coverageGeneration.current++; setCoverage(null); setResult(null); setProposalScope(null); usageGeneration.current++; setUsage(null); setImportScope(null);
    running.current = true; setBusy(true); setError(null); setAcknowledged(false); setImportView(null); setProposalView(null); setForms([]); setSelectedForm('');
    try {
      if (kind === 'IMPORT') { const view = await readStoredImport(client,projectId,id,{active}); if (!active()) return; const options = view.candidate.intendedFormRef === null && view.candidate.status === 'READY' ? (await listForms(client)).items : []; if (active()) { setImportView(view); setImportScope(openedScope); setForms(options); } }
      else { const view = await readStoredProposal(client,projectId,id); if (active()) { setProposalView(view); setProposalScope(openedScope); } }
    } catch (e) { if (active()) failed(e); } finally { if (selectionGeneration.current === generation) { running.current = false; if (mounted.current) setBusy(false); } }
  }
  async function readCoverage() {
    const view = shownProposal;
    if (!view || view.proposal.status !== 'PENDING' || view.proposal.selections.length || running.current || coverageFlight.current?.()) return;
    const binding = { scope, view, route: coverageRoute };
    const accessCurrent = observeAccess();
    const selection = selectionGeneration.current, request = ++coverageGeneration.current;
    const active = () => accessCurrent() && request === coverageGeneration.current &&
      selection === selectionGeneration.current && binding.route === globalThis.location?.hash &&
      latest.current.view === view && latest.current.signature === signature;
    if (!active()) return;
    coverageFlight.current = active;
    setCoverage({ ...binding, loading: true, value: null, error: null });
    try {
      const form = await getPinnedForm(client, view.base.document.formRef);
      if (!active()) return;
      await verifyFormVersionIntegrity(form);
      if (active()) setCoverage({ ...binding, loading: false, value: requiredSectionCoverage(view, form), error: null });
    } catch (cause) {
      if (!active()) return;
      const error = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
      if (error.status === 401) { failed(error); return; }
      setCoverage({ ...binding, loading: false, value: null, error });
    } finally {
      if (coverageFlight.current === active) coverageFlight.current = null;
    }
  }
  async function readSelected() {
    const view = shownProposal;
    if (!view || !selectedVersion || running.current || visibleResult?.loading) return;
    const generation = ++resultGeneration.current;
    const selection = selectionGeneration.current;
    const accessCurrent = observeAccess();
    const active = () => accessCurrent() && selectionGeneration.current === selection && resultGeneration.current === generation && resultRoute === globalThis.location?.hash && latest.current.view === view && latest.current.signature === signature;
    if (!active()) return;
    const binding = { scope, view, signature, current: active };
    setResult({ ...binding, value: null, loading: true, error: null });
    try {
      const value = await readSelectedProposalDocument(client, projectId, view, active);
      if (active()) setResult({ ...binding, value, loading: false, error: null });
    } catch (cause) {
      if (!active()) return;
      const error = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
      if (detailAccessLost(error)) return;
      setResult({ ...binding, value: null, loading: false, error });
    }
  }
  function selectedNavigation(event: { preventDefault(): void }) {
    if (running.current || !visibleResult?.value || visibleResult.value.document.confirmed !== false || !visibleResult.current()) event.preventDefault();
  }
  async function readUsage(selection: ImportUsageSelection) {
    const view = shownImport;
    if (!view) return;
    const binding = { scope, view, signature: importSignature, selection }, generation = ++usageGeneration.current;
    const accessCurrent = observeAccess();
    if (!accessCurrent()) return;
    const active = () => accessCurrent() && usageGeneration.current === generation && latest.current.importView === binding.view && latest.current.importSignature === binding.signature;
    setUsage({ ...binding, value: null, loading: true, error: null });
    try {
      const value = await readImportUsageDocument(client, projectId, view, selection, active);
      if (active()) setUsage({ ...binding, value, loading: false, error: null });
    } catch (cause) {
      if (!active()) return;
      const error = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
      if (detailAccessLost(error)) return;
      setUsage({ ...binding, value: null, loading: false, error });
    }
  }
  async function prepare(kind: 'IMPORT' | 'PROPOSAL' | 'PROPOSAL_TRACE') {
    const accessCurrent = observeAccess();
    if (!canPrepare || kind!=='PROPOSAL_TRACE'&&!acknowledged || running.current || !accessCurrent()) return;
    running.current = true; setBusy(true); onBusy(true); setError(null);
    try {
      let value: DocumentBuffer;
      if(kind==='PROPOSAL_TRACE'&&shownProposal)value=await prepareStoredProposalDiffTrace(client,projectId,shownProposal,session,accessCurrent);
      else if (kind === 'IMPORT' && shownImport) value = await prepareStoredImport(client,projectId,shownImport,session,forms.find(f => f.ref.id === selectedForm)?.ref ?? null);
      else if (kind === 'PROPOSAL' && shownProposal && !shownProposal.proposal.selections.length) value = await resumeStoredProposal(client,projectId,shownProposal.proposal.id,session);
      else throw new ApiError('MATERIAL_SELECTION_REQUIRED');
      if (accessCurrent()) onPrepared(value);
    } catch (e) { if (accessCurrent()) failed(e); } finally { running.current = false; onBusy(false); if (mounted.current) setBusy(false); }
  }
  return <section className="status-card" aria-label="보관한 후보·제안"><div className="title-row"><h2>보관한 후보·제안</h2><Help><span>목록은 저장 당시 상태입니다.</span><span>원문을 열 때 파일을 다시 확인하며, 보기만 해서는 문서를 변경하지 않습니다.</span></Help></div>
    <button disabled={busy || importLoading || proposalLoading} onClick={() => { deniedScope.current = null; setError(null); setImportCursor(null); setProposalCursor(null); setReload(n => n + 1); }}>보관 자료 새로고침</button>
    {error ? <p role="alert">{error.message} · {error.code}</p> : null}
    <label htmlFor="stored-import-status">보관 후보 상태</label><select id="stored-import-status" disabled={busy || deniedScope.current === scope} value={importStatus} onChange={e => { setImports(null); setImportCursor(null); setImportStatus(e.target.value); }}><option value="">모두</option><option value="READY">본문 확인 가능</option><option value="UNSUPPORTED">형식 미지원</option><option value="FAILED">본문 확인 실패</option></select>
    {importLoading ? <p role="status">후보 조회 중</p> : null}<ul>{imports?.items.map(v => <li key={v.id}><button disabled={busy} aria-label={`가져오기 후보 ${v.id} 열기`} onClick={() => { void open('IMPORT',v.id); }}>가져온 원본 · {v.status} · {new Date(v.createdAt).toLocaleString('ko-KR')}</button></li>)}</ul>{imports && !importLoading && !imports.items.length ? <p>보관한 후보가 없습니다.</p> : null}{imports?.hasMore ? <button disabled={busy || importLoading} onClick={() => setImportCursor(imports.nextCursor)}>다음 후보 더 보기</button> : null}
    <label htmlFor="stored-proposal-status">보관 제안 상태</label><select id="stored-proposal-status" disabled={busy || deniedScope.current === scope} value={proposalStatus} onChange={e => { setProposals(null); setProposalCursor(null); setProposalStatus(e.target.value); }}><option value="">모두</option><option value="PENDING">미반영</option><option value="SELECTED">반영됨</option></select>
    {proposalLoading ? <p role="status">제안 조회 중</p> : null}<ul>{proposals?.items.map(v => <li key={v.id}><button disabled={busy} aria-label={`보관 제안 ${v.id} 열기`} onClick={() => { void open('PROPOSAL',v.id); }}>{v.title} · 기준 {v.baseRef.version} · {v.status === 'SELECTED' ? '반영됨' : '미반영'}</button></li>)}</ul>{proposals && !proposalLoading && !proposals.items.length ? <p>보관한 제안이 없습니다.</p> : null}{proposals?.hasMore ? <button disabled={busy || proposalLoading} onClick={() => setProposalCursor(proposals.nextCursor)}>다음 제안 더 보기</button> : null}
    {!canPrepare ? <p>기존 편집·검토·확정 작업을 먼저 닫으면 이 자료로 새 작업을 준비할 수 있습니다. 조회는 계속 가능합니다.</p> : null}
    {shownImport ? <section aria-label="보관 후보 원문 확인"><h3>가져오기 후보 {shownImport.candidate.status}</h3><p>원본 SHA256 {shownImport.candidate.originalRef.contentHash}</p><a href={`/api/v1/projects/${projectId}/files/${shownImport.candidate.originalRef.artifactId}`} download>보관한 원본 다운로드</a>{shownImport.candidate.issues.map((i,n) => <p key={n}>{i.code} · {i.message}</p>)}
      <h4>사용 이력</h4><ul>{storedImportSelections(shownImport).map(s => <li key={`${s.documentId}:${s.version}`}><p>문서 {s.documentId} · 버전 {s.version} · 저장자 {s.selectedBy} · {new Date(s.at).toLocaleString('ko-KR')}</p><button aria-label={`사용 문서 ${s.documentId} 버전 ${s.version} 원문 보기`} disabled={visibleUsage?.loading === true && visibleUsage.selection.documentId === s.documentId && visibleUsage.selection.version === s.version} onClick={() => { void readUsage(s); }}>사용 문서 원문 보기</button></li>)}</ul>
      {!storedImportSelections(shownImport).length ? <p>확인 가능한 사용 이력이 없습니다.</p> : null}
      {visibleUsage?.loading ? <p role="status">사용 문서 원문 조회 중</p> : null}
      {visibleUsage?.error ? <p role="alert">{visibleUsage.error.message} · {visibleUsage.error.code}</p> : null}
      {visibleUsage?.value ? <section aria-label="가져오기 사용 문서 원문"><h4>사용 문서 · 버전 {visibleUsage.value.document.version}</h4><p>읽기 전용 · 문서 {visibleUsage.value.document.id} · SHA256 {visibleUsage.value.document.contentHash}</p><pre className="document-original" aria-label="가져오기 사용 문서 원문">{visibleUsage.value.body}</pre></section> : null}
      {shownImport.body !== null ? <><pre className="document-original" aria-label="보관 후보 원문">{shownImport.body}</pre>{!shownImport.candidate.intendedFormRef ? <><label htmlFor="stored-import-form">보관 후보 적용 양식</label><select id="stored-import-form" disabled={busy} value={selectedForm} onChange={e => setSelectedForm(e.target.value)}><option value="">양식 선택</option>{forms.map(f => <option value={f.ref.id} key={f.ref.id}>{f.name} · v{f.ref.version}</option>)}</select></> : <p>가져올 때 지정한 양식 v{shownImport.candidate.intendedFormRef.version}을 유지합니다.</p>}<label><input type="checkbox" disabled={busy || !canPrepare} checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />보관 원문을 확인했고 새 문서 초안으로 준비하겠습니다</label><button disabled={busy || !canPrepare || !acknowledged || !shownImport.candidate.intendedFormRef && !selectedForm} onClick={() => { void prepare('IMPORT'); }}>보관 후보로 새 문서 준비</button></> : <p>미지원/확인 실패 원본은 보존하지만 본문으로 반영하지 않습니다.</p>}
    </section> : null}
    {shownProposal ? <section aria-label="보관 제안 원문 비교"><h3>{shownProposal.base.document.title} · 기준 {shownProposal.proposal.baseRef.version}</h3><pre className="document-original" aria-label="보관 제안 기준 원문">{shownProposal.base.body}</pre><pre className="document-original" aria-label="보관 제안 새 원문">{shownProposal.proposedBody}</pre><pre aria-label="보관 제안 변경 구간">{JSON.stringify(shownProposal.diff,null,2)}</pre><p>{shownProposal.proposal.selections.length ? `이미 반영한 버전 ${shownProposal.proposal.selections[0]!.version}` : '아직 반영하지 않은 제안입니다. 실제 반영 시 현재 기준을 다시 검사합니다.'}</p>
      {shownProposal.proposal.status === 'PENDING' && !shownProposal.proposal.selections.length ? <>
        <button type="button" disabled={busy || visibleCoverage?.loading} onClick={() => { void readCoverage(); }}>고정 양식 필수 항목 확인</button>
        {visibleCoverage?.loading ? <p role="status">고정 양식 확인 중</p> : null}
        {visibleCoverage?.error ? <p role="alert">필수 항목 확인 불가 · {visibleCoverage.error.code}</p> : null}
        {visibleCoverage?.value ? <section aria-label="제안의 필수 항목 구조">
          <p>고정 양식 {visibleCoverage.value.formCode} v{visibleCoverage.value.formRef.version} · 필수 항목 {visibleCoverage.value.total}개 중 {visibleCoverage.value.missing.length}개 누락</p>
          <p>원문 위치와 구간의 공백 여부를 확인했습니다. <Help>내용 검토·확정 판단은 별도입니다.</Help></p>
          {visibleCoverage.value.missing.length ? <ul>{visibleCoverage.value.missing.map(item => <li key={item.itemId}>{item.itemId} · {item.title}</li>)}</ul> : null}
        </section> : null}
      </> : null}
      <button disabled={busy||!canPrepare} onClick={()=>{void prepare('PROPOSAL_TRACE');}}>서버 생성 diff를 고정 업무에 연결</button>
      {selectedVersion ? <button disabled={visibleResult?.loading === true} onClick={() => { void readSelected(); }}>반영 결과 원문 보기</button> : null}
      {visibleResult?.loading ? <p role="status">반영 결과 원문 조회 중</p> : null}
      {visibleResult?.error ? <p role="alert">{visibleResult.error.message} · {visibleResult.error.code}</p> : null}
      {visibleResult?.value ? <section aria-label="제안 반영 결과 원문"><h4>반영 결과 · 버전 {visibleResult.value.document.version}</h4><p>읽기 전용 · 문서 {visibleResult.value.document.id} · SHA256 {visibleResult.value.document.contentHash}</p><pre className="document-original" aria-label="반영 결과 원문">{visibleResult.value.body}</pre>
        {visibleResult.value.document.confirmed === false ? <a href={documentVersionHref(projectId, { id: visibleResult.value.document.id, version: visibleResult.value.document.version, contentHash: visibleResult.value.document.contentHash })} onClick={selectedNavigation} onAuxClick={selectedNavigation}>선택한 초안의 양식·사람 검토 열기</a> : null}
      </section> : null}
      {!shownProposal.proposal.selections.length ? <><label><input type="checkbox" disabled={busy || !canPrepare} checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />보관 제안의 차이를 확인했고 반영 작업을 열겠습니다</label><button disabled={busy || !canPrepare || !acknowledged} onClick={() => { void prepare('PROPOSAL'); }}>보관 제안 반영 작업 열기</button></> : null}
    </section> : null}
  </section>;
}
