import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {draftResults,missionLimits,workChanges,type WorkChanges} from '../../../contracts/runtime/agent-mission-v1.ts';
import {fileSha256} from './connector-helpers.ts';
import {insideFile} from './work-evidence.ts';

/** 파일 하나의 지금 해시와 글. 글로 비교하지 못하면 이유. 파일이 없으면 해시도 글도 null이다. */
export interface TargetContent{hash:string|null;text:string|null;omitted:'NOT_TEXT'|'TOO_LARGE'|null}
const fileLimit=1_000_000,keepLimit=20_000_000;
export async function targetContents(cwd:string,targets:readonly string[]):Promise<TargetContent[]>{
 const all:TargetContent[]=[];let left=keepLimit;
 for(const target of targets){
  const path=insideFile(cwd,target);if(path===null){all.push({hash:null,text:null,omitted:null});continue;}
  const size=statSync(path).size;if(size>Math.min(fileLimit,left)){all.push({hash:await fileSha256(path),text:null,omitted:'TOO_LARGE'});continue;}
  const bytes=readFileSync(path),hash=createHash('sha256').update(bytes).digest('hex');let text:string|null=null;left-=bytes.length;
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{}
  all.push(text===null||text.includes('\0')?{hash,text:null,omitted:'NOT_TEXT'}:{hash,text,omitted:null});
 }
 return all;
}

/** 줄로 나눈다. 줄 끝의 CR은 비교하지 않는다. 마지막 줄에 줄바꿈이 없으면 NUL을 붙여 다른 줄로 본다. */
const lines=(text:string)=>{if(!text)return[];const all=text.replaceAll('\r\n','\n').split('\n'),last=all.pop()!;return last?[...all,last+'\0']:all;};
/** 가장 적게 바꾼 줄을 찾는다(Myers). 바뀐 줄이 너무 많으면 전부 바뀐 것으로 본다. */
function changed(a:readonly string[],b:readonly string[]):[Uint8Array,Uint8Array]{
 const gone=new Uint8Array(a.length),added=new Uint8Array(b.length);let start=0,ea=a.length,eb=b.length;
 while(start<ea&&start<eb&&a[start]===b[start])start++;while(ea>start&&eb>start&&a[ea-1]===b[eb-1]){ea--;eb--;}
 const n=ea-start,m=eb-start,max=Math.min(n+m,2000),at=max+1,v=new Int32Array(2*max+3),trace:Int32Array[]=[];
 for(let d=0;d<=max;d++){
  trace.push(v.slice(at-d-1,at+d+2));
  for(let k=-d;k<=d;k+=2){
   let x=k===-d||k!==d&&v[at+k-1]!<v[at+k+1]!?v[at+k+1]!:v[at+k-1]!+1,y=x-k;while(x<n&&y<m&&a[start+x]===b[start+y]){x++;y++;}v[at+k]=x;
   if(x<n||y<m)continue;
   for(let i=d;i>0;i--){const t=trace[i]!,c=x-y,of=(j:number)=>t[j+i+1]!,from=c===-i||c!==i&&of(c-1)<of(c+1)?c+1:c-1,px=of(from),py=px-from;if(from>c)added[start+py]=1;else gone[start+px]=1;x=px;y=py;}
   return[gone,added];
  }
 }
 gone.fill(1,start,ea);added.fill(1,start,eb);return[gone,added];
}
/** 바뀐 줄과 앞뒤 3줄. 줄 끝 문자만 다르거나 같으면 빈 글이다. */
export function lineDiff(before:string,after:string):string{
 const a=lines(before),b=lines(after),[gone,added]=changed(a,b),all:{sign:' '|'-'|'+';text:string;a:number;b:number}[]=[];
 for(let i=0,j=0;i<a.length||j<b.length;){if(gone[i])all.push({sign:'-',text:a[i]!,a:i++,b:j});else if(added[j])all.push({sign:'+',text:b[j]!,a:i,b:j++});else all.push({sign:' ',text:a[i]!,a:i++,b:j++});}
 const out:string[]=[];
 for(let n=0;n<all.length;n++){
  if(all[n]!.sign===' ')continue;const from=Math.max(0,n-3);let end=n;for(let k=n;k<all.length&&k-end<=6;k++)if(all[k]!.sign!==' ')end=k;
  const part=all.slice(from,end+4),old=part.filter(l=>l.sign!=='+').length,now=part.filter(l=>l.sign!=='-').length;
  out.push(`@@ -${part[0]!.a+(old?1:0)},${old} +${part[0]!.b+(now?1:0)},${now} @@`);
  for(const l of part)if(l.text.endsWith('\0'))out.push(l.sign+l.text.slice(0,-1),'\\ 파일 끝에 줄바꿈 없음');else out.push(l.sign+l.text);
  n=end+3;
 }
 return out.join('\n');
}

/** 모양만으로 알 수 있는 비밀. */
const known=[
 /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/,/\bBearer\s{1,5}[A-Za-z0-9_.~+\/-]{16,}/i,/\bauthorization["']?\s{0,5}[:=]\s{0,5}["'`]?Basic\s{1,5}[A-Za-z0-9+\/]{8,}/i,
 /\b(?:sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{30,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[0-9A-Za-z-]{10,}|eyJ[A-Za-z0-9_-]{10,2000}\.eyJ)/,
 /:\/\/[^\s\/:@"'`${}]{0,200}:[^\s\/@"'`${}]{1,200}@/,
],secretFile=/(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.netrc|\.pgpass|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]*\.(?:pem|key|pfx|p12|jks|keystore))$/i;
/** 이름의 마지막 낱말이 비밀을 뜻하는지. tokenType이나 credentials처럼 다른 것을 뜻하면 아니다. */
function secretName(name:string):boolean{
 // DB_PASSWORD_PROD처럼 끝에 붙은 환경 이름은 떼고 본다.
 if(/^[A-Z0-9_]+$/.test(name))name=name.replace(/_(?:PROD|PRODUCTION|DEV|DEVELOPMENT|TEST|STAGING|STG|LOCAL|QA)$/,'');
 const words=name.replace(/([a-z0-9])([A-Z])/g,'$1_$2').toLowerCase().split(/[^a-z가-힣]+/).filter(Boolean),last=words.at(-1)??'';
 return /^(?:auth|access|refresh|api|bot|user|db|root|admin|client)?(?:secret|token)$|(?:password|passwd|pwd)$|^(?:pass|passphrase|apikey|credential)$|(?:비밀번호|암호)$/.test(last)||last==='key'&&(/^(?:api|access|private|secret|signing|encryption|auth|service|master|account)$/.test(words.at(-2)??'')||words.length>1&&/^[A-Z0-9_]+$/.test(name));
}
const word=/password|passwd|secret|token|credential|비밀번호|암호/i;
/** 안내 글, 종류 이름, 버전, 다른 값을 가리키는 글은 비밀이 아니다. */
const plain=(v:string)=>/^(?:string|number|boolean|integer|required|optional|unknown|undefined|invalid|missing|expired)$/i.test(v)||/\$\{|^[$%<*]|^[\^~]?\d+\.\d+\.\d+/.test(v)||!/\d/.test(v)&&(/[\s가-힣]/.test(v)||word.test(v)&&/^[\w-]+$/.test(v));
/** 비밀을 뜻하는 낱말이 든 이름만 찾는다. 다른 이름까지 찾으면 그 값으로 읽은 글 속의 이름을 놓친다. */
const assignment=/(?<![\w가-힣.-])(?=[\w가-힣.-]{0,100}(?:pass|pwd|secret|token|key|credential|비밀번호|암호))([\w가-힣][\w가-힣.-]{0,100})["'\]]{0,3}[ \t]{0,5}(:[ \t]{0,5}[\w.<>[\]|]{1,40}[ \t]{0,5}=|:=|=>|[:=])[ \t]{0,5}(?:(["'`])((?:(?!\3)[^\r\n]){6,4000})\3|([^\s"'`,;{}()<>[\]]{6,4000})(?=([^\r\n]?)))/gi;
/** 설정 파일의 한 줄. 값에 괄호가 있어도 본다. 함수를 부르는 모양은 아니다. */
const setting=/^[ \t]*(?:-[ \t]+)?(?:(?:export|set|ENV|ARG)[ \t]+)?([A-Z][A-Z0-9_]{1,100})=([^\s"'`]{6,4000})[ \t]*\r?$/gm;
/** 비밀을 뜻하는 이름에 넣은 값을 하나씩 준다. 모든 비밀을 찾지는 못한다. */
function* assigned(text:string):Generator<string>{
 for(const [,name,value] of text.matchAll(setting))if(secretName(name!)&&/[\d!@#%^&*]/.test(value!)&&!plain(value!)&&!/^(?:[\w.]+\(.*\);?|\d+<<\d+[,;]?|[\w.]+\[\w+\][\w.]*[,;]?)$/.test(value!))yield value!;
 for(const m of text.matchAll(assignment)){
  const all=m[0],name=m[1]!,sign=m[2]!,quoted=m[4],bare=m[5]??'',next=m[6]??'';if(!secretName(name)||/account_?key$/i.test(name)&&!/\d/.test(quoted??bare))continue;
  if(quoted!==undefined){if(!plain(quoted))yield quoted;continue;}
  // 따옴표가 없으면 코드의 변수와 가르기 위해, 숫자나 기호가 있고 설정 파일이나 접속 글의 모양일 때만 본다.
  if(!/[\d!@#%^&*]/.test(bare)||plain(bare)||name.startsWith('this.'))continue;
  const before=text.slice(Math.max(text.lastIndexOf('\n',m.index)+1,m.index-200),m.index),ended=!next||/\s/.test(next);
  if(ended&&(/^[ \t]*(?:-[ \t]+)?(?:(?:export|set|ENV|ARG)[ \t]+)?["']?$/i.test(before)||/^[A-Z0-9_]+$/.test(name)&&sign==='='&&!all.includes(' ')&&/[\s"']$/.test(before)||/:$/.test(before)&&sign==='=')||sign==='='&&/^[;&"']?$/.test(next)&&/\w=[^;]*;[ \t]*$/.test(before))yield bare;
 }
}
const secret=(text:string|null)=>text!==null&&(known.some(r=>r.test(text))||!assigned(text).next().done);
/** 너무 흔해서 값만으로는 비밀이라고 할 수 없는 낱말. 이름과 함께 적었을 때만 가린다. */
const common=/^(?:password|passwd|pass|secret|token|postgres|mysql|redis|root|admin|user|test|guest|example|changeme|default|true|false|null|none)$/i;
/** 파일에 든 비밀값. 초안이 값만 옮겨 적어도 찾으려고 이름이나 주소를 떼고 모은다. */
function secretValues(path:string,text:string):Set<string>{
 const all=new Set<string>(),add=(v:string|undefined,line?:string)=>{if(!v)return;if(v.length>=4&&!common.test(v))all.add(v);else if(line)all.add(line);};
 for(const m of text.matchAll(/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----([^-]{0,20000})/g))for(const l of m[1]!.split(/\s+/))if(l.length>=16)add(l);
 for(const m of text.matchAll(/\bBearer\s{1,5}([A-Za-z0-9_.~+\/-]{16,})/gi))add(m[1]);
 for(const m of text.matchAll(/\bauthorization["']?\s{0,5}[:=]\s{0,5}["'`]?Basic\s{1,5}([A-Za-z0-9+\/=]{8,})/gi))add(m[1]);
 for(const m of text.matchAll(new RegExp(known[3]!.source,'g')))add(m[0]);
 for(const m of text.matchAll(/:\/\/[^\s\/:@"'`${}]{0,200}:([^\s\/@"'`${}]{1,200})@/g))add(m[1],m[0]);
 for(const v of assigned(text))add(v);
 if(secretFile.test(path))for(const line of text.split(/\r?\n/)){
  const [,name,raw]=/^\s*(?:export\s+|set\s+)?([^\s=#]+)\s*=\s*(.*?)\s*$/.exec(line)??[];
  if(name&&raw){
   const value=/^(["'`])(.*?)\1/.exec(raw)?.[2]??raw.replace(/\s+#.*$/,'');
   if(secretName(name))add(value,line.trim());
   // 이름으로 알 수 없으면 글자와 숫자가 섞인 값만 본다. 주소, 날짜, 지역 이름은 아니다.
   else if(/^[A-Za-z0-9+\/=_~!@#$%^&*-]{8,}$/.test(value)&&/\d/.test(value)&&/[A-Za-z]/.test(value)&&!/^[a-z]+(?:-[a-z0-9]+)+$/.test(value))add(value);
  }
  for(const m of line.matchAll(/\bpassword\s+(\S+)/g))add(m[1]);
  if(/(?:^|\/)\.pgpass$/.test(path))add(/^(?:[^:]*:){4}(.+)$/.exec(line)?.[1],line.trim());
 }
 return all;
}
/** 글에 그 값이 따로 있는지. 더 긴 영문 낱말의 일부면 아니다. */
function includesValue(text:string,value:string):boolean{
 const part=/[A-Za-z0-9_]/;
 for(let at=text.indexOf(value);at>=0;at=text.indexOf(value,at+1))if(!(part.test(value[0]!)&&part.test(text[at-1]??''))&&!(part.test(value.at(-1)!)&&part.test(text[at+value.length]??'')))return true;
 return false;
}
/** 검수 초안은 근거로 줄의 내용을 적는다. 비밀값이 든 칸은 안내로 바꾼다. files는 검수한 파일의 지금 글이다. */
export function withoutSecrets(answer:string,files:readonly {path:string;text:string|null}[]):string{
 const note='비밀번호나 키로 보이는 글이 있어 내용을 남기지 않았습니다.',values=new Set(files.flatMap(f=>f.text===null?[]:[...secretValues(f.path,f.text)]));
 let hidden=false;const clean=(v:unknown,key=''):unknown=>{
  if(typeof v==='string'){if(key==='result'&&Object.hasOwn(draftResults,v)||!secret(v)&&![...values].some(x=>includesValue(v,x)))return v;hidden=true;return note;}
  return v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,clean(x,k)])):v;
 };
 let parsed:unknown;try{parsed=JSON.parse(answer);}catch{parsed=answer;}const safe=clean(parsed);return !hidden?answer:typeof safe==='string'?safe:JSON.stringify(safe);
}
/** 줄 끝 문자의 종류. */
const ending=(text:string)=>`${text.includes('\r\n')}${/(?:^|[^\r])\n/.test(text)}`;
/** 전과 후를 직접 비교한다. withheld면 대화에 로그인 정보가 나타난 것이라 내용을 남기지 않는다. 기록 하나에 담을 수 없으면 null이다. */
export function workChangesOf(paths:readonly string[],before:readonly TargetContent[],after:readonly TargetContent[],withheld:boolean):WorkChanges|null{
 let left:number=missionLimits.changeBytes;
 const files=paths.map((path,n):WorkChanges['files'][number]=>{
  const a=before[n]!,b=after[n]!;if(a.hash===b.hash)return{path,change:'SAME',diff:null,omitted:null};
  const change=a.hash===null?'ADDED':b.hash===null?'DELETED':'MODIFIED',no=(omitted:NonNullable<WorkChanges['files'][number]['omitted']>)=>({path,change,diff:null,omitted}) as const;
  if(withheld||secretFile.test(path)||secret(a.text)||secret(b.text))return no('SECRET');const omitted=a.omitted??b.omitted;if(omitted)return no(omitted);
  let diff=lineDiff(a.text??'',b.text??'');if(change==='MODIFIED'){if(!diff)return no('INVISIBLE');if(ending(a.text!)!==ending(b.text!))diff='\\ 줄 끝 문자도 바뀜\n'+diff;}
  const size=Buffer.byteLength(JSON.stringify(diff));if(size>left)return no('TOO_LARGE');left-=size;return{path,change,diff,omitted:null};
 }),value={files};
 return workChanges(value)?value:null;
}
