import {canonicalJson,contentHash} from '../canonical.ts';
import {isRelativeSourceFileV1} from './source-scope-v1.ts';
import {checkCommands,missionCalls,missionLimits,missionMinutes} from './agent-mission-v1.ts';
import {cloneV1,isoV1,recordV1,refV1,uuidV1,type RuntimeRefV1} from './validation-v1.ts';

/** 이어서 할 임무 하나. 번호와 보낼 글은 사람이 시작할 때 정해 둔다. pause면 이 임무 뒤에서 멈추고 사람의 합격을 기다린다. */
export interface RunStep{missionId:string;title:string;assignmentRef:RuntimeRefV1;understandingRef:RuntimeRefV1;contextBundleRef:RuntimeRefV1|null;previousRef:RuntimeRefV1|null;targets:string[];checks:string[];prompt:string;pause:boolean}
/** 사람이 한 번 시작한 실행. 한도는 시작할 때의 값을 끝까지 쓴다. */
export interface RunSnapshot{schemaVersion:1;purpose:'AGENT_RUN';runId:string;projectId:string;registrationRef:RuntimeRefV1;leaseId:string;/** 임무 하나의 시간 */minutes:number;/** 임무 하나의 명령 수 */calls:number;auto:boolean;steps:RunStep[];requestedAt:string}
const optional=(v:unknown)=>v===null||refV1(v);
const step=(v:unknown)=>recordV1(v,['missionId','title','assignmentRef','understandingRef','contextBundleRef','previousRef','targets','checks','prompt','pause'])&&uuidV1(v.missionId)&&typeof v.title==='string'&&v.title.isWellFormed()&&refV1(v.assignmentRef)&&refV1(v.understandingRef)&&optional(v.contextBundleRef)&&optional(v.previousRef)
 &&Array.isArray(v.targets)&&v.targets.length>0&&v.targets.every(isRelativeSourceFileV1)&&checkCommands(v.checks)&&typeof v.prompt==='string'&&!!v.prompt.trim()&&v.prompt.isWellFormed()&&new TextEncoder().encode(v.prompt).length<=missionLimits.promptBytes&&typeof v.pause==='boolean';
export function readRunSnapshot(v:unknown):RunSnapshot{
 if(!recordV1(v,['schemaVersion','purpose','runId','projectId','registrationRef','leaseId','minutes','calls','auto','steps','requestedAt'])||v.schemaVersion!==1||v.purpose!=='AGENT_RUN'||!uuidV1(v.runId)||!uuidV1(v.projectId)||!refV1(v.registrationRef)||!uuidV1(v.leaseId)||!missionMinutes(v.minutes)||!missionCalls(v.calls)||typeof v.auto!=='boolean'||!isoV1(v.requestedAt)
  ||!Array.isArray(v.steps)||!v.steps.length||v.steps.length>missionLimits.steps||!v.steps.every(step)||new Set(v.steps.map((s:any)=>s.assignmentRef.id)).size!==v.steps.length||new Set(v.steps.map((s:any)=>s.missionId)).size!==v.steps.length)throw Error('MISSION_INPUT_INVALID');
 return cloneV1(v) as unknown as RunSnapshot;
}
export const runRef=(v:RunSnapshot):RuntimeRefV1=>({id:v.runId,version:1,contentHash:contentHash(canonicalJson(v))});
