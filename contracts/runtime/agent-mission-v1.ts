import {canonicalJson,contentHash} from '../canonical.ts';
import {cloneV1,hashV1,isoV1,recordV1,refV1,uuidV1,type RuntimeRefV1} from './validation-v1.ts';
import {isRelativeSourceFileV1} from './source-scope-v1.ts';
import {readWriterRuntimeV1,type WriterRuntimeV1} from './writer-connector-v1.ts';

export const missionLimits={promptBytes:262_144,answerBytes:65_536,events:500,minutes:30,maxMinutes:120,/** 한 임무에서 실행할 수 있는 명령 수 */calls:50,/** 승인 요청 하나에 담을 수 있는 내용 */approvalBytes:100_000,/** 한 번에 이어서 할 수 있는 임무 수 */steps:10,/** 확인 명령의 개수와 길이, 증거에 남기는 출력 끝부분의 글자 수 */checks:10,checkBytes:1000,checkOutput:4000,/** 바뀐 내용 기록 하나에 담는 글의 합계 */changeBytes:100_000,/** 검수 초안 하나의 시간과 명령 수 */draftMinutes:10,draftCalls:30} as const;
const fail=():never=>{throw Error('MISSION_INPUT_INVALID');};
const bytes=(v:string)=>new TextEncoder().encode(v).length,count=(v:unknown,max=100_000)=>Number.isSafeInteger(v)&&(v as number)>=0&&(v as number)<=max;
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.isWellFormed()&&!!v.trim()&&bytes(v)<=max&&!v.includes('\0');

/** 서버가 저장하고 PC가 그대로 Agent에게 전하는 임무. READ는 파일을 바꾸지 않는 임무다. WORK는 이해 확인을 통과한 임무를 쓰기 권한 안에서 하는 것이다. CHECK는 끝난 파일 작업을 새 세션이 읽고 검수 초안을 만드는 것이다. 합격은 사람이 정한다. */
export type MissionSnapshot={schemaVersion:1;purpose:'AGENT_MISSION';missionId:string;projectId:string;assignmentRef:RuntimeRefV1;contextBundleRef:RuntimeRefV1|null;/** 고쳐 달라고 한 이전 임무 */previousRef:RuntimeRefV1|null;registrationRef:RuntimeRefV1;prompt:string;requestedAt:string;expiresAt:string}&({mode:'READ';/** 이전 세션의 기록을 이어받는 임무에만 있다 */takeover?:{/** 나중에 바꿀 파일. PC가 지금 해시를 보낸다 */targets:string[];/** 서버가 저장된 기록으로 만든 글 */record:string}}|{mode:'WORK';/** 통과한 이해 확인 */understandingRef:RuntimeRefV1;leaseId:string;/** 바꿔도 되는 파일 */targets:string[];/** 끝난 뒤 PC가 직접 실행할 확인 명령. 사람이 적은 글자 그대로다 */checks:string[];/** 적힌 파일의 변경과 적어 둔 확인 명령은 묻지 않는다 */auto:boolean;/** calls는 이번에 더 실행할 수 있는 명령 수 */limits:{calls:number};/** 이어서 하는 실행의 몇 번째인지. more면 잘 끝난 뒤 다음 임무가 이어진다 */run:{id:string;step:number;total:number;more:boolean}|null}|{mode:'CHECK';/** 검수할 파일 작업 */subjectRef:RuntimeRefV1;/** 그 작업이 끝났을 때의 파일. 다르면 초안을 만들지 않는다 */files:{path:string;hash:string|null}[];limits:{calls:number}});
export type WorkMission=Extract<MissionSnapshot,{mode:'WORK'}>;
const targets=(v:unknown)=>Array.isArray(v)&&v.length>0&&v.length<=200&&v.every(isRelativeSourceFileV1)&&new Set(v.map(p=>p.toUpperCase())).size===v.length;
const command=(v:unknown):v is string=>text(v,missionLimits.checkBytes)&&!/[\r\n]/.test(v);
export const checkCommands=(v:unknown):v is string[]=>Array.isArray(v)&&v.length>0&&v.length<=missionLimits.checks&&v.every(command)&&new Set(v).size===v.length;
const between=(v:unknown,min:number,max:number)=>Number.isSafeInteger(v)&&(v as number)>=min&&(v as number)<=max;
export const missionMinutes=(v:unknown):v is number=>between(v,missionLimits.minutes,missionLimits.maxMinutes),missionCalls=(v:unknown):v is number=>between(v,1,missionLimits.calls);
const takeover=(v:unknown)=>recordV1(v,['targets','record'])&&(Array.isArray(v.targets)&&!v.targets.length||targets(v.targets))&&text(v.record,missionLimits.promptBytes);
const fileHashes=(v:unknown)=>Array.isArray(v)&&targets(v.map(f=>f?.path))&&v.every(f=>recordV1(f,['path','hash'])&&(f.hash===null||hashV1(f.hash)));
const runStep=(v:unknown)=>v===null||recordV1(v,['id','step','total','more'])&&uuidV1(v.id)&&between(v.total,1,missionLimits.steps)&&between(v.step,1,v.total as number)&&typeof v.more==='boolean'&&(!v.more||(v.step as number)<(v.total as number));
export const missionRef=(v:MissionSnapshot):RuntimeRefV1=>({id:v.missionId,version:1,contentHash:contentHash(canonicalJson(v))});
export function readMissionSnapshot(v:unknown):MissionSnapshot{
 const work=(v as any)?.mode==='WORK',check=(v as any)?.mode==='CHECK',from=!work&&!check&&!!v&&typeof v==='object'&&Object.hasOwn(v,'takeover');
 if(!recordV1(v,[...(work?['understandingRef','leaseId','targets','checks','auto','limits','run']:check?['subjectRef','files','limits']:from?['takeover']:[]),'schemaVersion','purpose','missionId','projectId','mode','assignmentRef','contextBundleRef','previousRef','registrationRef','prompt','requestedAt','expiresAt'])||v.schemaVersion!==1||v.purpose!=='AGENT_MISSION'||!uuidV1(v.missionId)||!uuidV1(v.projectId)||(work?!refV1(v.understandingRef)||!uuidV1(v.leaseId)||!targets(v.targets)||!checkCommands(v.checks)||typeof v.auto!=='boolean'||!recordV1(v.limits,['calls'])||!missionCalls(v.limits.calls)||!runStep(v.run):check?!refV1(v.subjectRef)||!fileHashes(v.files)||!recordV1(v.limits,['calls'])||!missionCalls(v.limits.calls):v.mode!=='READ'||from&&!takeover(v.takeover))
  ||!refV1(v.assignmentRef)||v.contextBundleRef!==null&&!refV1(v.contextBundleRef)||v.previousRef!==null&&!refV1(v.previousRef)||!refV1(v.registrationRef)||!text(v.prompt,missionLimits.promptBytes)||!isoV1(v.requestedAt)||!isoV1(v.expiresAt)||Date.parse(v.expiresAt)<=Date.parse(v.requestedAt))return fail();
 return cloneV1(v) as unknown as MissionSnapshot;
}

/** 사람에게 그대로 보여 주고 허용 여부를 묻는 내용. */
export type ApprovalRequest={type:'COMMAND';command:string;files:[]}|{type:'FILE_CHANGE';command:null;files:{path:string;change:'ADD'|'UPDATE'|'DELETE';diff:string}[]};
export type ApprovalVerdict='ACCEPT'|'DECLINE';
const verdict=(v:unknown)=>v==='ACCEPT'||v==='DECLINE';
export function readApprovalRequest(v:unknown):ApprovalRequest{
 if(!recordV1(v,['type','command','files'])||!Array.isArray(v.files)||bytes(JSON.stringify(v))>missionLimits.approvalBytes)return fail();
 const ok=v.type==='COMMAND'?text(v.command,missionLimits.approvalBytes)&&!v.files.length:v.type==='FILE_CHANGE'&&v.command===null&&v.files.length>0&&v.files.length<=50&&v.files.every(f=>recordV1(f,['path','change','diff'])&&isRelativeSourceFileV1(f.path)&&['ADD','UPDATE','DELETE'].includes(f.change)&&typeof f.diff==='string'&&f.diff.isWellFormed()&&!f.diff.includes('\0'));
 return ok?cloneV1(v) as unknown as ApprovalRequest:fail();
}
const approval=(p:any)=>{if(!recordV1(p,['approvalId','type','command','files'])||!uuidV1(p.approvalId))return false;const {approvalId:_,...request}=p;readApprovalRequest(request);return true;};
/** 파일 작업이 끝난 뒤 PC가 직접 본 것. Agent의 답과 섞지 않는다. 해시가 null이면 파일이 없는 것이고, 종료 코드가 null이면 시간 안에 끝나지 않은 것이다. */
export interface WorkEvidence{files:{path:string;before:string|null;after:string|null}[];checks:{command:string;startedAt:string;finishedAt:string;exitCode:number|null;/** 끝부분 */output:string;/** 받은 출력 전체의 해시 */outputHash:string}[];/** Git 폴더가 아니면 null */commit:{before:string|null;after:string|null}|null;agent:{version:string;model:string}}
export function workEvidence(p:unknown):p is WorkEvidence{
 const hash=(v:unknown)=>v===null||hashV1(v),at=(v:unknown)=>v===null||typeof v==='string'&&/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(v);
 return recordV1(p,['files','checks','commit','agent'])&&Array.isArray(p.files)&&targets(p.files.map(f=>f?.path))&&p.files.every(f=>recordV1(f,['path','before','after'])&&hash(f.before)&&hash(f.after))
  &&Array.isArray(p.checks)&&p.checks.length<=missionLimits.checks&&p.checks.every(c=>recordV1(c,['command','startedAt','finishedAt','exitCode','output','outputHash'])&&command(c.command)&&isoV1(c.startedAt)&&isoV1(c.finishedAt)&&(c.exitCode===null||Number.isSafeInteger(c.exitCode))&&typeof c.output==='string'&&c.output.length<=missionLimits.checkOutput&&c.output.isWellFormed()&&!c.output.includes('\0')&&hashV1(c.outputHash))
  &&(p.commit===null||recordV1(p.commit,['before','after'])&&at(p.commit.before)&&at(p.commit.after))&&recordV1(p.agent,['version','model'])&&text(p.agent.version,200)&&text(p.agent.model,200);
}
/** 파일 작업의 전과 후를 PC가 직접 비교한 것. 바꿔도 되는 파일만 본다. diff가 null인데 바뀌었으면 omitted에 이유가 있다. 합격 조건에는 쓰지 않는다. */
export interface WorkChanges{files:{path:string;change:'ADDED'|'MODIFIED'|'DELETED'|'SAME';/** 바뀐 줄과 앞뒤 3줄 */diff:string|null;omitted:'NOT_TEXT'|'TOO_LARGE'|'SECRET'|'INVISIBLE'|null}[]}
export function workChanges(p:unknown):p is WorkChanges{
 return recordV1(p,['files'])&&Array.isArray(p.files)&&targets(p.files.map(f=>f?.path))&&p.files.every(f=>recordV1(f,['path','change','diff','omitted'])&&['ADDED','MODIFIED','DELETED','SAME'].includes(f.change)&&(f.diff===null?f.change==='SAME'?f.omitted===null:['NOT_TEXT','TOO_LARGE','SECRET','INVISIBLE'].includes(f.omitted):f.change!=='SAME'&&f.omitted===null&&typeof f.diff==='string'&&f.diff.isWellFormed()&&!f.diff.includes('\0')))
  &&p.files.reduce((n,f)=>n+(f.diff===null?0:bytes(JSON.stringify(f.diff))),0)<=missionLimits.changeBytes&&bytes(JSON.stringify(p))<=150_000;
}
/** 파일 작업을 시작할 때 바꿀 파일의 해시. 이전 작업 뒤에 바뀐 것을 찾는 데 쓴다. */
export interface WorkBaseline{files:{path:string;hash:string|null}[]}
const baseline=(p:unknown)=>recordV1(p,['files'])&&fileHashes(p.files);
/** PC가 직접 본 것만 적는다. DELIVERED=PC가 보관함, RECEIVED=Agent가 지시를 받음, BASELINE=시작할 때의 파일, CHANGES=바뀐 내용, STOPPED=중지한 뒤 센 남은 프로세스 수(셀 수 없으면 null). */
export type MissionEvent={sequence:number;eventId:string;at:string}&({kind:'DELIVERED';payload:Record<string,never>}|{kind:'RECEIVED';payload:Record<string,never>}|{kind:'BASELINE';payload:WorkBaseline}|{kind:'PROGRESS';payload:{commands:number;declined:number}}|{kind:'EVIDENCE';payload:WorkEvidence}|{kind:'CHANGES';payload:WorkChanges}|{kind:'ANSWERED';payload:{text:string;commands:number;declined:number;fileChanges:number}}|{kind:'FAILED';payload:{code:string}}|{kind:'STOPPED';payload:{processes:number|null}}|{kind:'APPROVAL_REQUESTED';payload:{approvalId:string}&ApprovalRequest}|{kind:'APPROVAL_APPLIED';payload:{approvalId:string;decision:ApprovalVerdict}});
export const missionEnds=(kind:string|undefined)=>kind==='ANSWERED'||kind==='FAILED'||kind==='STOPPED';
export function readMissionEvent(v:unknown):MissionEvent{
 if(!recordV1(v,['sequence','eventId','kind','at','payload'])||!count(v.sequence,missionLimits.events)||v.sequence===0||!uuidV1(v.eventId)||!isoV1(v.at))return fail();const p=v.payload;
 const ok=v.kind==='DELIVERED'||v.kind==='RECEIVED'?recordV1(p,[]):v.kind==='PROGRESS'?recordV1(p,['commands','declined'])&&count(p.commands)&&count(p.declined)
  :v.kind==='ANSWERED'?recordV1(p,['text','commands','declined','fileChanges'])&&text(p.text,missionLimits.answerBytes)&&count(p.commands)&&count(p.declined)&&count(p.fileChanges)
  :v.kind==='BASELINE'?baseline(p):v.kind==='EVIDENCE'?workEvidence(p):v.kind==='CHANGES'?workChanges(p):v.kind==='STOPPED'?recordV1(p,['processes'])&&(p.processes===null||count(p.processes)):v.kind==='APPROVAL_REQUESTED'?approval(p):v.kind==='APPROVAL_APPLIED'?recordV1(p,['approvalId','decision'])&&uuidV1(p.approvalId)&&verdict(p.decision):v.kind==='FAILED'&&recordV1(p,['code'])&&typeof p.code==='string'&&/^[A-Z][A-Z0-9_]{2,80}$/.test(p.code);
 return ok?cloneV1(v) as unknown as MissionEvent:fail();
}
export interface MissionBody{missionRef:RuntimeRefV1|null;events:MissionEvent[]}
export function readMissionBody(v:unknown):MissionBody{
 if(!recordV1(v,['missionRef','events'])||!Array.isArray(v.events)||v.events.length>50||(v.missionRef===null?v.events.length>0:!refV1(v.missionRef)))return fail();
 const events=v.events.map(readMissionEvent);if(events.some((e,n)=>n>0&&e.sequence!==events[n-1]!.sequence+1))return fail();return{missionRef:v.missionRef===null?null:cloneV1(v.missionRef) as RuntimeRefV1,events};
}
export const missionBodyHash=(v:MissionBody)=>contentHash(canonicalJson(readMissionBody(v)));

/** PC가 등록 키로 서명하는 문서. 본문은 해시로 묶는다. 다시 보내도 결과가 같고 60초 안에만 쓸 수 있다. */
export interface MissionExchange{schemaVersion:1;purpose:'MISSION_EXCHANGE';installationId:string;projectId:string;registrationRef:RuntimeRefV1;bodyHash:string;nonce:string;issuedAt:string;expiresAt:string}
export function readMissionExchange(v:unknown):MissionExchange{
 if(!recordV1(v,['schemaVersion','purpose','installationId','projectId','registrationRef','bodyHash','nonce','issuedAt','expiresAt'])||v.schemaVersion!==1||v.purpose!=='MISSION_EXCHANGE'||!uuidV1(v.installationId)||!uuidV1(v.projectId)||!refV1(v.registrationRef)||!hashV1(v.bodyHash)||typeof v.nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(v.nonce)||!isoV1(v.issuedAt)||!isoV1(v.expiresAt)||Date.parse(v.expiresAt)<=Date.parse(v.issuedAt)||Date.parse(v.expiresAt)-Date.parse(v.issuedAt)>60_000)return fail();
 return cloneV1(v) as unknown as MissionExchange;
}
export const missionExchangeBytes=(v:unknown)=>Buffer.concat([Buffer.from('ANVIL_MISSION_EXCHANGE_V1\0','utf8'),Buffer.from(canonicalJson(readMissionExchange(v)),'utf8')]);

export interface MissionReply{schemaVersion:1;installationId:string;projectId:string;runtime:WriterRuntimeV1;/** 이 PC가 맡은 끝나지 않은 임무 */mission:{ref:RuntimeRefV1;snapshot:MissionSnapshot;lastSequence:number;stopRequested:boolean;/** 사람이 정한 것. PC가 이미 적용한 것도 들어 있다 */decisions:{approvalId:string;decision:ApprovalVerdict}[]}|null;observedAt:string}
export function readMissionReply(v:unknown):MissionReply{
 if(!recordV1(v,['schemaVersion','installationId','projectId','runtime','mission','observedAt'])||v.schemaVersion!==1||!uuidV1(v.installationId)||!uuidV1(v.projectId)||!isoV1(v.observedAt))return fail();const m=v.mission;
 if(m!==null){if(!recordV1(m,['ref','snapshot','lastSequence','stopRequested','decisions'])||!count(m.lastSequence,missionLimits.events)||typeof m.stopRequested!=='boolean'||!Array.isArray(m.decisions)||!m.decisions.every(d=>recordV1(d,['approvalId','decision'])&&uuidV1(d.approvalId)&&verdict(d.decision)))return fail();const s=readMissionSnapshot(m.snapshot);if(s.projectId!==v.projectId||canonicalJson(missionRef(s))!==canonicalJson(m.ref))return fail();}
 return{...cloneV1(v),runtime:readWriterRuntimeV1(v.runtime)} as unknown as MissionReply;
}

/** 화면의 상태 문구. 받은 기록에 없는 단계를 추정하지 않는다. */
export function missionProgress(kinds:readonly string[],expired:boolean,reviewed:boolean,stopRequested=false):string{
 const last=kinds.at(-1);if(reviewed)return'검수 완료';if(last==='ANSWERED')return'결과 제출됨';if(last==='FAILED')return'끝내지 못함';if(last==='STOPPED')return'중지됨';if(expired)return last===undefined?'전달되지 않음':'결과 확인 안 됨';
 if(stopRequested)return'중지하는 중';if(kinds.filter(k=>k==='APPROVAL_REQUESTED').length>kinds.filter(k=>k==='APPROVAL_APPLIED').length)return'승인 기다리는 중';
 return last===undefined?'요청함':last==='DELIVERED'?'전달됨':last==='RECEIVED'?'Agent가 받음':'실행 중';
}
export const understandingItems=[['purpose','목적과 이유'],['baseline','기준과 범위'],['decisions','결정과 이유'],['currentPosition','지금 상태'],['gaps','부족한 점'],['nextAction','다음 할 일']] as const;
export type Understanding=Record<typeof understandingItems[number][0],string>;
/** 이어받은 세션의 이해를 항목마다 사람이 판정한 것. 맞음이 아니면 이유가 있어야 한다. */
export interface UnderstandingCheck{code:keyof Understanding;judgement:'MATCH'|'MISMATCH'|'INSUFFICIENT';reason:string}
export const understandingChecks=(v:unknown):v is UnderstandingCheck[]=>Array.isArray(v)&&v.length===understandingItems.length&&new Set(v.map(c=>c?.code)).size===v.length&&v.every(c=>recordV1(c,['code','judgement','reason'])&&understandingItems.some(([code])=>code===c.code)&&['MATCH','MISMATCH','INSUFFICIENT'].includes(c.judgement)&&(c.reason===''&&c.judgement==='MATCH'||text(c.reason,20_000)));
/** Agent에게 요구하는 답의 형식. */
export const understandingSchema={type:'object',additionalProperties:false,required:understandingItems.map(v=>v[0]),properties:Object.fromEntries(understandingItems.map(([key,label])=>[key,{type:'string',description:label}]))};
export function understandingOf(answer:string):Understanding|null{try{const v:unknown=JSON.parse(answer);return recordV1(v,understandingItems.map(i=>i[0]))&&Object.values(v).every(x=>typeof x==='string')?v as Understanding:null;}catch{return null;}}
/** 검수 초안의 여섯 항목. 초안일 뿐이며 합격은 사람이 정한다. */
export const draftItems=[['task','맡긴 일'],['existing','기존 기능'],['usability','쓰기 쉬움'],['settings','설정과 고정값'],['access','권한과 비밀'],['verification','확인']] as const;
export const draftResults={OK:'맞음',FIX:'고칠 점 있음',UNKNOWN:'확인 못 함',NA:'해당 없음'} as const;
export type ReviewDraft=Record<typeof draftItems[number][0],{result:keyof typeof draftResults;reason:string;/** 파일과 그 줄의 내용 */evidence:string}>;
export const reviewDraft=(v:unknown):v is ReviewDraft=>recordV1(v,draftItems.map(i=>i[0]))&&Object.values(v).every(i=>recordV1(i,['result','reason','evidence'])&&typeof i.result==='string'&&Object.hasOwn(draftResults,i.result)&&typeof i.reason==='string'&&typeof i.evidence==='string');
const draftItem={type:'object',additionalProperties:false,required:['result','reason','evidence'],properties:{result:{type:'string',enum:Object.keys(draftResults)},reason:{type:'string'},evidence:{type:'string'}}};
export const draftSchema={type:'object',additionalProperties:false,required:draftItems.map(v=>v[0]),properties:Object.fromEntries(draftItems.map(([key])=>[key,draftItem]))};
export function draftOf(answer:string):ReviewDraft|null{try{const v:unknown=JSON.parse(answer);return reviewDraft(v)?v:null;}catch{return null;}}
