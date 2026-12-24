import {createElement as h,useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';

/** 설치하면서 더 내려받을 크기. 설치 파일을 만들 수 없으면 거절된다. */
export async function readPcSetup(client:ApiClient):Promise<number>{const v=await client.get<{downloadBytes?:unknown}>('/api/v1/connector/setup'),n=v?.downloadBytes;if(!Number.isSafeInteger(n)||Number(n)<=0)throw new ApiError('RESPONSE_INVALID');return Number(n);}
export function setupProblem(error:unknown):string{
 const {code,status}=error instanceof ApiError?error:new ApiError('RESPONSE_INVALID');
 if(status===404)return '이 서버에서는 PC 연결이 꺼져 있습니다. 관리자에게 알려 주세요.';
 if(code==='CONNECTOR_SETUP_UNAVAILABLE')return '서버에 설치 파일이 준비되지 않았습니다. 관리자에게 알려 주세요.';
 if(status===401)return '로그인이 끝났습니다. 다시 로그인한 뒤 눌러 주세요.';
 return '설치 파일을 받지 못했습니다. 잠시 뒤 다시 눌러 주세요. ('+code+')';
}
const onWindows=()=>typeof navigator!=='undefined'&&/Windows NT/.test(navigator.userAgent);
export function SetupPc({client,windows=onWindows()}:{client:ApiClient;windows?:boolean}){
 const [busy,setBusy]=useState(false),[bytes,setBytes]=useState<number|null>(null),[problem,setProblem]=useState<string|null>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function install(){
  setBusy(true);setProblem(null);setBytes(null);
  // 받을 수 있는지 먼저 확인한다. 바로 받으면 거절 이유가 화면에 남지 않는다.
  try{const size=await readPcSetup(client);if(!alive.current)return;location.assign('/api/v1/connector/setup-file');setBytes(size);}catch(e){if(alive.current)setProblem(setupProblem(e));}finally{if(alive.current)setBusy(false);}
 }
 const help=h(Help,{label:'설치 설명'},'연결 프로그램, Node, Codex를 이 PC의 사용자 폴더에 설치합니다. 관리자 권한은 필요 없고, 이미 쓰던 Node와 Codex는 바꾸지 않습니다. 제거는 Windows의 "설치된 앱"에서 합니다.');
 if(!windows)return h('p',{className:'pc-setup project-toolbar'},'PC 연결은 Windows PC에서 설치할 수 있습니다. ',help);
 return h('div',{className:'pc-setup project-toolbar'},h('button',{type:'button',disabled:busy,onClick:()=>void install()},busy?'확인하는 중':'이 PC에 설치'),' ',help,
  bytes===null?null:h('p',{role:'status'},`받은 파일(Anvil-PC-Setup.cmd)을 실행해 주세요. 설치하면서 최대 ${Math.ceil(bytes/1_000_000)}MB를 더 내려받습니다.`),
  problem?h('p',{role:'alert'},problem):null);
}
