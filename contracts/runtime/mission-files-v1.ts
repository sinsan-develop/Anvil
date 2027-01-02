import {isRelativeSourceFileV1} from './source-scope-v1.ts';
/** 계획의 허용 파일. 폴더나 *처럼 정확한 파일이 아닌 줄이 하나라도 있으면 쓰지 않는다. DB의 assignment_plan_files와 같은 규칙이다. */
export function exactFilesV1(value:unknown):string[]|null{
 if(!Array.isArray(value)||!value.length||value.length>200||!value.every(v=>isRelativeSourceFileV1(v)&&v===v.trim())||new Set(value.map(v=>v.toUpperCase())).size!==value.length)return null;
 return [...value];
}
/** 임무가 바꿔도 되는 파일. 임무에 파일 범위가 있으면 그것만 쓰고, 비어 있으면 확정한 계획의 파일을 쓴다. 하위 임무는 상위가 좁힌 범위를 넘지 않도록 계획의 파일을 쓰지 않는다. */
export function missionTargetsV1(definition:{allowedScopes:{targets:{relativePath:string;access:string}[]}[];parentAssignmentRef:unknown},planFiles:readonly string[]|null):string[]{
 if(!definition.allowedScopes.length)return definition.parentAssignmentRef===null?[...planFiles??[]]:[];
 return definition.allowedScopes.flatMap(s=>s.targets.filter(t=>t.access==='WRITE').map(t=>t.relativePath));
}
