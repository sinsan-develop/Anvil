import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import {reauthenticateForTakeover} from '../control-handoff/takeover-api.ts';
import {backupHref,backupMessage,changeSummary,checkSavedBackup,createBackup,prepareBackup,readBackups,sizeText,type BackupCheck,type BackupCommand,type BackupItem,type BackupList} from './full-backup-api.ts';

const clock=(value:string)=>new Date(value).toLocaleString('ko-KR');
const reasons:Record<string,string>={QUARANTINED:'격리된 원본',NOT_READY:'보관이 끝나지 않은 원본',SENSITIVE_CONTENT_SUSPECTED:'비밀 정보가 의심되는 원본'};
export function BackupItemView({item,projectId,busy,checked,onCheck}:{item:BackupItem;projectId:string;busy:boolean;checked?:BackupCheck|null;onCheck:()=>void}){
 const changed=checked?changeSummary(checked.changes):[];
 return <li><p>{clock(item.createdAt)} · {sizeText(item.bytes)} · 문서 {item.documents}판, 원본 {item.files}개, 기록 {item.rows}개</p>
  {item.skippedFiles?<p>원본 {item.skippedFiles}개는 넣지 않았습니다. 이유는 검사 결과에서 볼 수 있습니다.</p>:null}
  {item.available?<><a href={backupHref(projectId,item.ref)}>내려받기</a> <button type="button" disabled={busy} onClick={onCheck}>다시 검사</button></>:<p role="alert">보관된 백업 파일을 찾을 수 없습니다. 새로 만드세요.</p>}
  {checked?<section aria-label="백업 검사 결과"><p role="status">{clock(checked.checkedAt)} 검사 결과 이상이 없습니다.</p>
   <p>{changed.length?`백업한 뒤 바뀐 것: ${changed.join(', ')}`:'백업한 뒤 바뀐 자료가 없습니다.'}</p>
   <details><summary>들어 있는 문서 {checked.documentList.length}판</summary><ul>{checked.documentList.map(d=><li key={d.id+':'+d.version} style={{overflowWrap:'anywhere'}}>{d.title} · {d.version}판{d.readable?'':' · 원문 없음'}</li>)}</ul></details>
   <details><summary>넣지 않은 것</summary><ul>{checked.skipped.map(s=><li key={s.artifactId}>{reasons[s.reason]??s.reason} · {s.artifactId}</li>)}{[...new Set(checked.excluded.map(x=>x.reason))].map(reason=><li key={reason}>{reason}</li>)}</ul></details>
   <dl><dt>확인 값</dt><dd style={{overflowWrap:'anywhere'}}>{checked.ref.contentHash}</dd></dl></section>:null}
 </li>;
}
interface Props{client:ApiClient;session:DocumentSession;projectId:string|null;onSession:(session:unknown)=>void;onAuthenticationLost:()=>void}
/** 프로젝트의 기록과 원본을 파일 하나로 만든다. 서버가 따로 풀어 검사한 것만 목록에 오른다. */
export function ProjectFullBackupPanel({client,session,projectId,onSession,onAuthenticationLost}:Props){
 const [password,setPassword]=useState(''),[list,setList]=useState<BackupList|null>(null),[checked,setChecked]=useState<BackupCheck|null>(null),[pending,setPending]=useState<BackupCommand|null>(null),[busy,setBusy]=useState(''),[failure,setFailure]=useState<string|null>(null),[done,setDone]=useState(false);
 const mounted=useRef(false),running=useRef(false);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function run(label:string,work:()=>Promise<void>){
  if(running.current)return;running.current=true;setBusy(label);setFailure(null);setDone(false);
  try{await work();}catch(cause){if(mounted.current){setFailure(cause instanceof ApiError&&cause.status===401&&label==='비밀번호를 확인합니다.'?'비밀번호가 맞지 않습니다. 백업을 만들지 않았습니다.':backupMessage(cause));}if(cause instanceof ApiError&&cause.status===401)onAuthenticationLost();}
  finally{running.current=false;if(mounted.current)setBusy('');}
 }
 const load=async()=>{const next=await readBackups(client,projectId!);if(mounted.current)setList(next);};
 async function send(own:DocumentSession,command:BackupCommand){
  setPending(command);setBusy('백업을 만들고 검사합니다. 자료가 많으면 몇 분 걸릴 수 있습니다.');
  try{await createBackup(client,own,command);}catch(cause){if(!(cause instanceof ApiError&&cause.code==='CONNECTION_LOST')&&mounted.current)setPending(null);throw cause;}
  if(!mounted.current)return;setPending(null);setDone(true);setChecked(null);await load();
 }
 const submit=(event:FormEvent)=>{event.preventDefault();const secret=password;if(!secret||!projectId)return;setPassword('');void run('비밀번호를 확인합니다.',async()=>{
  let own:DocumentSession;try{own=await reauthenticateForTakeover(client,session as any,secret) as unknown as DocumentSession;}catch(cause){if(cause instanceof ApiError&&cause.status===401){if(mounted.current)setFailure('비밀번호가 맞지 않습니다. 백업을 만들지 않았습니다.');return;}throw cause;}
  onSession(own);await send(own,prepareBackup(projectId,own,await documentControl(client,projectId,own)));
 });};
 return <section aria-label="전체 백업" className="status-card auth-form"><div className="title-row"><h2>전체 백업</h2><Help><span>이 프로젝트의 문서와 원본, 대화, 지식, 계획, 임무와 결과, 승인, 이력을 파일 하나로 만듭니다. 서버가 따로 풀어 이상이 없는 것만 보관합니다.</span><span>로그인·PC 연결 정보와 실행 중인 권한은 넣지 않습니다. 작업 폴더의 파일도 넣지 않습니다.</span><span>파일은 암호로 잠그지 않습니다. 내려받은 뒤에는 안전한 곳에 보관하세요.</span><span>지금 프로젝트에 백업을 되돌려 덮어쓰는 기능은 없습니다.</span></Help></div>
  {!projectId?<p>프로젝트를 선택하면 백업을 만들 수 있습니다.</p>:<>
   {pending&&!busy?<button type="button" onClick={()=>void run('결과를 확인합니다.',()=>send(session,pending))}>결과 확인</button>
    :<form onSubmit={submit}><label>비밀번호 확인<input type="password" autoComplete="current-password" value={password} disabled={!!busy} onChange={event=>setPassword(event.target.value)} required/></label><button disabled={!!busy||!password}>백업 만들기</button></form>}
   <button type="button" disabled={!!busy} onClick={()=>void run('목록을 확인합니다.',load)}>백업 목록 보기</button>
   {busy?<p role="status">{busy}</p>:null}{failure?<p role="alert">{failure}</p>:null}{done?<p role="status">백업을 만들고 검사까지 마쳤습니다. 내려받아 다른 곳에도 보관하세요.</p>:null}
   {list?!list.configured?<p role="alert">{backupMessage(new ApiError('BACKUP_STORAGE_UNCONFIGURED'))}</p>:list.items.length?<ul>{list.items.map(item=><BackupItemView key={item.ref.id} item={item} projectId={projectId} busy={!!busy} checked={checked?.ref.id===item.ref.id?checked:null} onCheck={()=>void run('백업을 다시 검사합니다.',async()=>{setChecked(null);const next=await checkSavedBackup(client,projectId,item.ref);if(mounted.current)setChecked(next);})}/>)}</ul>:<p>아직 만든 백업이 없습니다.</p>:null}
  </>}
 </section>;
}
