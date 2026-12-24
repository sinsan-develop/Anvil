/** PC 연결 프로그램이 화면에 넘기는 값. 화면과 PC가 함께 쓰므로 브라우저에 있는 기능만 쓴다. */
export interface ConnectRequest{codeDigest:string;fingerprint:string;host:string;folder:string;startedAt:number;project:string|null}
/** PC가 연결을 시작한 때부터 이 시간 안에 끝나야 한다. 서버의 등록 기한 상한 10분보다 짧게 둬 시계 차이를 견딘다. */
export const connectWindowMs=570_000;
const prefix='#/connect/',hash=/^[0-9a-f]{64}$/,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const line=(v:unknown,max:number)=>typeof v==='string'&&!!v.trim()&&v.length<=max&&v.isWellFormed()&&!/[\u0000-\u001f\u007f]/.test(v);
const sha256=async(text:string)=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
export const sha256Hex=async(text:string)=>[...await sha256(text)].map(v=>v.toString(16).padStart(2,'0')).join('');
/** 일회 값의 원문은 넣지 않는다. # 뒤는 서버로 전송되지 않는다. */
export async function connectLink(origin:string,code:string,v:Omit<ConnectRequest,'codeDigest'>):Promise<string>{
 const bytes=new TextEncoder().encode(JSON.stringify({codeDigest:await sha256Hex(code),...v})),text=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''),link=prefix+text;
 if(!readConnectLink(link))throw Error('CONNECT_LINK_INVALID');return origin+'/'+link;
}
export function readConnectLink(value:string):ConnectRequest|null{
 if(!value.startsWith(prefix)||value.length>8192||!/^[A-Za-z0-9_-]+$/.test(value.slice(prefix.length)))return null;
 try{
  const text=atob(value.slice(prefix.length).replaceAll('-','+').replaceAll('_','/')),v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(text,c=>c.charCodeAt(0))));
  if(!v||typeof v!=='object'||Object.keys(v).sort().join(',')!=='codeDigest,fingerprint,folder,host,project,startedAt'||!hash.test(v.codeDigest)||!hash.test(v.fingerprint)||!line(v.host,200)||!line(v.folder,1024)||!Number.isSafeInteger(v.startedAt)||v.startedAt<1||v.startedAt>8e14||v.project!==null&&!uuid.test(v.project))return null;
  return v;
 }catch{return null;}
}
/** 사람이 두 창을 맞춰 보는 번호. 실제 대조는 프로그램이 지문 전체로 한다. */
export async function checkNumber(fingerprint:string,codeDigest:string):Promise<string>{
 const v=await sha256('anvil-connect-check\n'+fingerprint+'\n'+codeDigest),text=String(new DataView(v.buffer).getUint32(0)%1_000_000).padStart(6,'0');return text.slice(0,3)+' '+text.slice(3);
}
