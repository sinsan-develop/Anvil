import {createElement as h,useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {exactFilesV1} from '../../../../../contracts/runtime/mission-files-v1.ts';
import {readPlanOfBasis} from '../session-detail/assignment-plan-original.ts';
import type {AssignmentDraftView} from './assignment-api.ts';
/** 임무에 파일 범위가 없어 확정한 계획의 허용 파일을 쓰게 되는 임무인지. */
export const usesPlanFiles=(definition:{allowedScopes:unknown[];parentAssignmentRef:unknown})=>!definition.allowedScopes.length&&definition.parentAssignmentRef===null;
/** 확정하면 바꿀 수 있게 되는 파일. 계획을 쓰지 않는 임무거나 화면을 떠났으면 null, 쓸 수 없는 표기가 있으면 빈 목록. */
export async function readDraftPlanFiles(client:ApiClient,draft:AssignmentDraftView,active:()=>boolean=()=>true):Promise<string[]|null>{
 const {definition,basis}=draft.snapshot;if(!usesPlanFiles(definition))return null;
 const plan=await readPlanOfBasis(client,draft.projectId,definition.taskRef,basis,active);
 return plan&&(exactFilesV1(plan.tasks.find(t=>t.taskCode===definition.taskRef.taskCode)!.allowedFileRefs)??[]);
}
export function PlanFilesView({files,failure}:{files:string[]|null;failure:string|null}){
 if(failure)return h('p',{role:'alert'},failure+' · 바꿀 파일을 확인하지 못해 확정할 수 없습니다. 임무 판단 이력을 다시 조회해 주세요.');
 if(!files)return h('p',{role:'status'},'바꿀 파일 확인 중');
 if(!files.length)return h('p',{role:'alert'},'작업계획의 허용 파일이 모두 정확한 파일 경로가 아니어서 확정할 수 없습니다.');
 return h('section',{'aria-label':'확정하면 바꿀 수 있는 파일'},h('p',null,'확정하면 작업계획의 허용 파일이 이 임무가 바꿀 수 있는 파일이 됩니다. 폴더가 아니라 파일인지 확인해 주세요.'),h('ul',null,files.map(v=>h('li',{key:v},v))));
}
/** 사람이 파일을 본 뒤에만 확정할 수 있도록, 보여 준 때를 알린다. */
export function PlanFiles({client,draft,onShown}:{client:ApiClient;draft:AssignmentDraftView;onShown:(shown:boolean)=>void}){
 const [files,setFiles]=useState<string[]|null>(null),[failure,setFailure]=useState<string|null>(null),shown=useRef(onShown);shown.current=onShown;
 useEffect(()=>{let active=true;shown.current(false);readDraftPlanFiles(client,draft,()=>active).then(v=>{if(active&&v){setFiles(v);shown.current(v.length>0);}}).catch(e=>{if(active)setFailure(e instanceof ApiError?e.code:'RESPONSE_INVALID');});return()=>{active=false;};},[]);
 return h(PlanFilesView,{files,failure});
}
