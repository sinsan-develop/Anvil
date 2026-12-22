import { Help } from '../../shell/Help.ts';
import {useLayoutEffect,useRef,useState,useId} from 'react';import {ApiClient,ApiError} from '../../api/client.ts';import type {DocumentBuffer,DocumentSession} from './editor-api.ts';import {readStageDocumentApplication,prepareStageDocumentDraft,type StageDocumentChoice,type StageDocumentScope} from './stage-document-draft.ts';
import {prepareStageFormOutline} from './form-document-outline.ts';
import { ControlTakeoverLink } from '../control-handoff/ControlTakeoverPanel.tsx';
type StageFormProps={scope?:StageDocumentScope;backLabel?:string;client:ApiClient;projectId:string;session:DocumentSession;onPrepared:(value:DocumentBuffer)=>void;onBack:()=>void;onAuthenticationLost:()=>void};
export function NewStageDocumentForm(props:StageFormProps){
 const {client,session,projectId,scope}=props;
 const contextKey=()=>JSON.stringify([projectId,session.user.id,session.clientId,session.csrfToken,scope?.applicationRef.id,scope?.applicationRef.version,scope?.applicationRef.contentHash,scope?.nodeId]);
 const key=contextKey();
 const owner=useRef({client,transport:client.transport,key,generation:0});
 if(owner.current.client!==client||owner.current.transport!==client.transport||owner.current.key!==key){
  owner.current={client,transport:client.transport,key,generation:owner.current.generation+1};
 }
 const original=owner.current;
 return <StageForm key={original.generation} {...props} current={()=>owner.current===original&&client.transport===original.transport&&contextKey()===original.key}/>;
}
function StageForm({client,projectId,session,onPrepared,onBack,onAuthenticationLost,scope,backLabel='전체 양식 선택으로 돌아가기',current}:StageFormProps&{current:()=>boolean}){
 const id=useId(),alive=useRef(true),flight=useRef(false),sequence=useRef(0),[page,setPage]=useState<Awaited<ReturnType<typeof readStageDocumentApplication>>|null>(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<ApiError|null>(null);
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;};},[]);
 const choices=page?.applicationRef&&page.snapshot?page.snapshot.graph.nodes.filter(node=>!scope||node.nodeId===scope.nodeId).flatMap(node=>node.outputs.map(item=>({nodeName:node.name,required:item.required,choice:{projectId,userId:session.user.id,clientId:session.clientId,applicationRef:page.applicationRef!,nodeId:node.nodeId,itemId:item.itemId,formRef:item.formRef} satisfies StageDocumentChoice}))):[];
 function fail(cause:unknown){const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');setError(e);if(e.status===401)onAuthenticationLost();}
 async function load(){if(flight.current)return;flight.current=true;const n=++sequence.current;setBusy(true);setError(null);setPage(null);setSelected('');try{const value=await readStageDocumentApplication(client,projectId,()=>current()&&alive.current&&n===sequence.current,scope);if(current()&&alive.current&&n===sequence.current)setPage(value);}catch(cause){if(current()&&alive.current&&n===sequence.current)fail(cause);}finally{flight.current=false;if(current()&&alive.current&&n===sequence.current)setBusy(false);}}
 async function prepare(outline=false){const choice=selected===''?undefined:choices[Number(selected)]?.choice;if(!choice||flight.current)return;flight.current=true;const n=++sequence.current;setBusy(true);setError(null);try{const value=outline?await prepareStageFormOutline(client,choice,session,()=>current()&&alive.current&&n===sequence.current):await prepareStageDocumentDraft(client,choice,session,()=>current()&&alive.current&&n===sequence.current);if(current()&&alive.current&&n===sequence.current&&value)onPrepared(value);}catch(cause){if(current()&&alive.current&&n===sequence.current)fail(cause);}finally{flight.current=false;if(current()&&alive.current&&n===sequence.current)setBusy(false);}}
 return <section className="status-card" aria-label="방법론 산출문서 초안 준비"><div className="title-row"><h2>단계 산출문서에서 작성</h2><Help><span>입력 문서가 아닌 현재 적용본의 산출물 정의로 빈 초안만 준비합니다.</span><span>이미 작성됐는지는 조회하지 않으며, 문서 저장·승인 요청·Agent 실행은 하지 않습니다.</span><span>조회 표시 한도: 200단계·단계당 산출물200개·전체1000개. 준비 시점의 읽기 결과이며 최종 저장에서 귀속·권한을 다시 검사합니다.</span><span>초안 준비는 산출물 작성 완료/미작성 판정이 아닙니다.</span><span>작성틀도 내용은 미작성입니다.</span><span>선택 단계/양식과 빈 표·위치만 준비하고 별도 편집·저장·검토를 기다립니다.</span></Help></div>
  <button type="button" disabled={busy} onClick={()=>void load()}>적용 단계의 산출문서 조회</button><button type="button" disabled={busy} onClick={()=>{sequence.current++;onBack();}}>{backLabel}</button>
  {busy?<p role="status">단계 산출문서 확인 중</p>:null}{error?<p role="alert">{error.code} · 빈 초안을 준비하지 않았습니다. 적용본과 권한을 확인하고 다시 조회하세요.<ControlTakeoverLink code={error.code} projectId={projectId}/></p>:null}
  {page&&!busy?<><p>{page.snapshot?.name??'현재 적용본 없음'} · 관측 {page.observedAt} · 실행 상태 미확인</p>{choices.length?<><label htmlFor={id}>작성할 단계 산출문서</label><select id={id} value={selected} onChange={e=>{if(!flight.current){sequence.current++;setSelected(e.target.value);}}}><option value="">단계·산출물 선택</option>{choices.map((item,n)=><option key={n} value={n}>{item.nodeName} · {item.choice.itemId} · {item.required?'필수':'선택'} · 양식 v{item.choice.formRef.version}</option>)}</select><p className="meta">{selected!==''?choices[Number(selected)]?.choice.formRef.id:'양식과 단계는 자동 선택하지 않습니다.'}</p></>:<p>조회한 적용본에 산출문서 정의가 없습니다. <Help>실제 문서 누락/단계 완료 판정이 아닙니다.</Help></p>}</>:null}
  <button type="button" disabled={busy||!page||selected===''||!!error} onClick={()=>void prepare()}>선택 산출물로 빈 초안 준비</button><button type="button" disabled={busy||!page||selected===''||!!error} onClick={()=>void prepare(true)}>선택 산출물의 빈 작성틀 준비</button>
 </section>;
}
