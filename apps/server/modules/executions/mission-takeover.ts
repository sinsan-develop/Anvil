import {missionProgress} from '../../../../contracts/runtime/agent-mission-v1.ts';
import type {AssignmentDefinition} from '../assignments/assignment-input.ts';

export interface TakeoverRow{snapshot:{mode:'READ'|'WORK';requestedAt:string};expired:boolean;stopRequested?:boolean;events:readonly {kind:string;at:string;payload:any}[];review:{decision:'ACCEPTED'|'REVISE';reason:string}|null}
const limit=8000;
const cut=(v:string)=>v.length>limit?v.slice(0,limit).toWellFormed()+`\n(전체 ${v.length}자 가운데 앞부분만 적었습니다.)`:v;
const lines=(v:readonly string[])=>v.length?v.map(x=>'- '+x).join('\n'):'(없음)';
const name=(r:TakeoverRow)=>`${r.snapshot.requestedAt} ${r.snapshot.mode==='WORK'?'파일 작업':'이해 확인'}`;
/** 이전 세션이 답을 못 해도 저장된 기록만으로 이어받을 글을 만든다. 모르는 것은 채우지 않고 회수하지 못한 구간에 적는다. rows는 최신이 앞이다. */
export function takeoverRecord(rows:readonly TakeoverRow[],definition:Pick<AssignmentDefinition,'acceptanceCriteria'>):string{
 const old=[...rows].reverse(),of=(r:TakeoverRow,kind:string)=>r.events.find(e=>e.kind===kind)?.payload,understood=rows.find(r=>r.snapshot.mode==='READ'&&r.review?.decision==='ACCEPTED'),works=old.filter(r=>r.snapshot.mode==='WORK'),accepted=rows.find(r=>r.snapshot.mode==='WORK')?.review?.decision==='ACCEPTED';
 const state=(r:TakeoverRow)=>{const failed=of(r,'FAILED');return missionProgress(r.events.map(e=>e.kind),r.expired,r.review!==null,r.stopRequested)+(failed?` (${failed.code})`:'')+(r.review?` · 사람의 판정: ${r.review.decision==='ACCEPTED'?'통과':'고쳐 달라고 함'}`:'');};
 const done=works.flatMap(r=>{const v=of(r,'EVIDENCE');return v?[`${name(r)}: 바뀐 파일 ${v.files.filter((f:any)=>f.before!==f.after).map((f:any)=>`${f.path}(${f.after?.slice(0,12)??'지움'})`).join(', ')||'없음'}`,...v.checks.map((c:any)=>`${name(r)}: ${c.exitCode===null?'시간 안에 끝나지 않음':`종료 코드 ${c.exitCode}`} · ${c.command}`)]:[];});
 const gaps=old.flatMap(r=>{const last=r.events.at(-1),stopped=of(r,'STOPPED'),v:string[]=[];
  if(!last)v.push('PC에 전달되지 않았습니다.');else if(!['ANSWERED','FAILED','STOPPED'].includes(last.kind))v.push(`${last.at} 뒤로 답을 받지 못했습니다.`);
  if(last?.kind==='FAILED'&&last.payload.code==='RESULT_UNKNOWN')v.push('하던 중에 꺼져 결과를 모릅니다(RESULT_UNKNOWN).');if(stopped&&stopped.processes!==0)v.push(stopped.processes===null?'멈춘 뒤 남은 프로세스를 확인하지 못했습니다.':`멈춘 뒤 프로세스 ${stopped.processes}개가 남아 있었습니다.`);
  if(last&&r.snapshot.mode==='WORK'&&!of(r,'EVIDENCE'))v.push('PC가 확인한 파일과 시험 결과가 없습니다.');return v.map(x=>`${name(r)}: ${x}`);});
 const answer=rows.find(r=>r.snapshot.mode==='WORK'&&of(r,'ANSWERED'));
 return['## 사람이 확인한 이해(결정과 이유)',understood?cut(of(understood,'ANSWERED').text):'(없음)',
  '','## 사람이 고쳐 달라고 한 것과 이유',lines(old.filter(r=>r.review?.decision==='REVISE').map(r=>`${name(r)}: ${cut(r.review!.reason)}`)),
  '','## PC가 확인한 끝난 일',lines(done),'','## 끝나지 않은 일',lines(accepted?[]:definition.acceptanceCriteria.map(x=>x+' (아직 사람이 합격으로 정하지 않음)')),
  '','## 지금까지 한 순서와 마지막 위치',lines(old.map(r=>`${name(r)}: ${state(r)}`)),
  '','## 마지막 파일 작업에서 Agent가 적은 말(PC가 확인한 것이 아님)',answer?cut(of(answer,'ANSWERED').text):'(없음)',
  '','## 회수하지 못한 구간',lines(gaps)].join('\n');
}
