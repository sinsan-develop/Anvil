import {canonicalJson,contentHash} from '../canonical.ts';
import {cloneV1,hashV1,isoV1,recordV1,refV1,uuidV1,type RuntimeRefV1} from './validation-v1.ts';
import {readWriterRuntimeV1,type WriterRuntimeV1} from './writer-connector-v1.ts';

export const missionLimits={promptBytes:262_144,answerBytes:65_536,events:500,minutes:30} as const;
const fail=():never=>{throw Error('MISSION_INPUT_INVALID');};
const bytes=(v:string)=>new TextEncoder().encode(v).length,count=(v:unknown,max=100_000)=>Number.isSafeInteger(v)&&(v as number)>=0&&(v as number)<=max;
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.isWellFormed()&&!!v.trim()&&bytes(v)<=max&&!v.includes('\0');

/** 서버가 저장하고 PC가 그대로 Agent에게 전하는 임무. READ는 파일을 바꾸지 않는 임무다. */
export interface MissionSnapshot{schemaVersion:1;purpose:'AGENT_MISSION';missionId:string;projectId:string;mode:'READ';assignmentRef:RuntimeRefV1;contextBundleRef:RuntimeRefV1|null;/** 고쳐 달라고 한 이전 임무 */previousRef:RuntimeRefV1|null;registrationRef:RuntimeRefV1;prompt:string;requestedAt:string;expiresAt:string}
export const missionRef=(v:MissionSnapshot):RuntimeRefV1=>({id:v.missionId,version:1,contentHash:contentHash(canonicalJson(v))});
export function readMissionSnapshot(v:unknown):MissionSnapshot{
 if(!recordV1(v,['schemaVersion','purpose','missionId','projectId','mode','assignmentRef','contextBundleRef','previousRef','registrationRef','prompt','requestedAt','expiresAt'])||v.schemaVersion!==1||v.purpose!=='AGENT_MISSION'||!uuidV1(v.missionId)||!uuidV1(v.projectId)||v.mode!=='READ'
  ||!refV1(v.assignmentRef)||v.contextBundleRef!==null&&!refV1(v.contextBundleRef)||v.previousRef!==null&&!refV1(v.previousRef)||!refV1(v.registrationRef)||!text(v.prompt,missionLimits.promptBytes)||!isoV1(v.requestedAt)||!isoV1(v.expiresAt)||Date.parse(v.expiresAt)<=Date.parse(v.requestedAt))return fail();
 return cloneV1(v) as unknown as MissionSnapshot;
}

/** PC가 직접 본 것만 적는다. DELIVERED=PC가 보관함, RECEIVED=Agent가 지시를 받음. */
export type MissionEvent={sequence:number;eventId:string;at:string}&({kind:'DELIVERED'|'RECEIVED';payload:Record<string,never>}|{kind:'PROGRESS';payload:{commands:number;declined:number}}|{kind:'ANSWERED';payload:{text:string;commands:number;declined:number;fileChanges:number}}|{kind:'FAILED';payload:{code:string}});
export const missionEnds=(kind:string|undefined)=>kind==='ANSWERED'||kind==='FAILED';
export function readMissionEvent(v:unknown):MissionEvent{
 if(!recordV1(v,['sequence','eventId','kind','at','payload'])||!count(v.sequence,missionLimits.events)||v.sequence===0||!uuidV1(v.eventId)||!isoV1(v.at))return fail();const p=v.payload;
 const ok=v.kind==='DELIVERED'||v.kind==='RECEIVED'?recordV1(p,[]):v.kind==='PROGRESS'?recordV1(p,['commands','declined'])&&count(p.commands)&&count(p.declined)
  :v.kind==='ANSWERED'?recordV1(p,['text','commands','declined','fileChanges'])&&text(p.text,missionLimits.answerBytes)&&count(p.commands)&&count(p.declined)&&count(p.fileChanges):v.kind==='FAILED'&&recordV1(p,['code'])&&typeof p.code==='string'&&/^[A-Z][A-Z0-9_]{2,80}$/.test(p.code);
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

export interface MissionReply{schemaVersion:1;installationId:string;projectId:string;runtime:WriterRuntimeV1;/** 이 PC가 맡은 끝나지 않은 임무 */mission:{ref:RuntimeRefV1;snapshot:MissionSnapshot;lastSequence:number}|null;observedAt:string}
export function readMissionReply(v:unknown):MissionReply{
 if(!recordV1(v,['schemaVersion','installationId','projectId','runtime','mission','observedAt'])||v.schemaVersion!==1||!uuidV1(v.installationId)||!uuidV1(v.projectId)||!isoV1(v.observedAt))return fail();const m=v.mission;
 if(m!==null){if(!recordV1(m,['ref','snapshot','lastSequence'])||!count(m.lastSequence,missionLimits.events))return fail();const s=readMissionSnapshot(m.snapshot);if(s.projectId!==v.projectId||canonicalJson(missionRef(s))!==canonicalJson(m.ref))return fail();}
 return{...cloneV1(v),runtime:readWriterRuntimeV1(v.runtime)} as unknown as MissionReply;
}

/** 화면의 상태 문구. 받은 기록에 없는 단계를 추정하지 않는다. */
export function missionProgress(kinds:readonly string[],expired:boolean,reviewed:boolean):string{
 const last=kinds.at(-1);if(reviewed)return'검수 완료';if(last==='ANSWERED')return'결과 제출됨';if(last==='FAILED')return'끝내지 못함';if(expired)return last===undefined?'전달되지 않음':'결과 확인 안 됨';
 return last===undefined?'요청함':last==='DELIVERED'?'전달됨':last==='RECEIVED'?'Agent가 받음':'실행 중';
}
export const understandingItems=[['purpose','목적과 이유'],['baseline','기준과 범위'],['decisions','결정과 이유'],['currentPosition','지금 상태'],['gaps','부족한 점'],['nextAction','다음 할 일']] as const;
export type Understanding=Record<typeof understandingItems[number][0],string>;
/** Agent에게 요구하는 답의 형식. */
export const understandingSchema={type:'object',additionalProperties:false,required:understandingItems.map(v=>v[0]),properties:Object.fromEntries(understandingItems.map(([key,label])=>[key,{type:'string',description:label}]))};
export function understandingOf(answer:string):Understanding|null{try{const v:unknown=JSON.parse(answer);return recordV1(v,understandingItems.map(i=>i[0]))&&Object.values(v).every(x=>typeof x==='string')?v as Understanding:null;}catch{return null;}}
