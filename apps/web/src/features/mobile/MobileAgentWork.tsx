import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {sessionDetailHref} from '../../shell/routes.ts';
import {readRecentMissions,type RecentMission} from '../session-detail/agent-mission-api.ts';

const waiting=(m:RecentMission)=>['승인 기다리는 중','결과 제출됨','끝내지 못함','중지됨','결과 확인 안 됨','전달되지 않음'].includes(m.progress);
/** 사람이 정해야 넘어가는 일을 먼저 보여 주고, 결정은 그 임무의 작업 화면에서 전체 내용을 보고 한다. */
export function MobileAgentList({projectId,items}:{projectId:string;items:readonly RecentMission[]}){
 if(!items.length)return <p>Agent에게 시킨 일이 없습니다.</p>;const need=items.filter(waiting);
 return <><p role="status">{need.length?`결정할 일 ${need.length}건`:'지금 결정할 일은 없습니다.'}</p><ul className="mobile-agent-work">{[...need,...items.filter(m=>!waiting(m))].map(m=><li key={m.draftRef.id}><a href={sessionDetailHref(projectId,m.draftRef)}>{m.title} · {m.mode==='WORK'?'파일 작업':'이해 확인'} · {m.progress}</a></li>)}</ul></>;
}
export function MobileAgentWork({client,projectId,onAuthenticationLost}:{client:ApiClient;projectId:string;onAuthenticationLost:()=>void}){
 const [items,setItems]=useState<RecentMission[]|null>(null),[failure,setFailure]=useState<string|null>(null),[open,setOpen]=useState(false),lost=useRef(onAuthenticationLost);lost.current=onAuthenticationLost;
 // 한 번 연 뒤에는 화면이 보이는 동안만 20초마다 다시 읽는다.
 useEffect(()=>{
  if(!open)return;let live=true,busy=false;
  const load=async()=>{if(busy||document.visibilityState==='hidden')return;busy=true;try{const next=await readRecentMissions(client,projectId);if(live){setItems(next);setFailure(null);}}catch(cause){if(!live)return;const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');if(e.status===401){lost.current();return;}if([403,404].includes(e.status))setItems(null);setFailure([403,404].includes(e.status)?'프로젝트 소유자만 Agent 작업을 볼 수 있습니다.':'지금 상태를 확인하지 못했습니다. 연결되면 다시 확인합니다.');}finally{busy=false;}};
  void load();const timer=setInterval(()=>void load(),20_000);return()=>{live=false;clearInterval(timer);};
 },[open,client,projectId]);
 return <section className="status-card" aria-label="Agent 작업"><div className="title-row"><h2>Agent 작업</h2><Help>최근에 시킨 일의 상태입니다. 누르면 그 임무의 작업 화면이 열립니다. 이 화면이 열려 있는 동안만 다시 확인합니다.</Help></div>
  {open?null:<button type="button" onClick={()=>setOpen(true)}>Agent 작업 확인</button>}{open&&!items&&!failure?<p role="status">확인 중입니다.</p>:null}{failure?<p role="alert">{failure}</p>:null}{items?<MobileAgentList projectId={projectId} items={items}/>:null}</section>;
}
