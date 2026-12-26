import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync,realpathSync,statSync,writeFileSync} from 'node:fs';
import {hostname,tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {checkNumber,connectLink,connectWindowMs,sha256Hex} from '../../../contracts/runtime/pc-connect-link.ts';
import {signInWithChatGpt} from '../security/chatgpt-sign-in.ts';
import {endSavedLogin,savedAccessToken} from '../security/saved-login.ts';
import {CodexAgentProcess,stopCodex} from './codex-agent-process.ts';
import {forceRemaining,remainingProcesses,type RunProcess} from './codex-run-host.ts';
import {checkBoundary} from './boundary-check.ts';
import {codexPicker,codexRuntime,type CodexInstall,findCodex} from './codex-install.ts';
import {fileSha256} from './connector-helpers.ts';
import {defaultHome,openHome,separateFolders,single,type ConnectorConfig,type ConnectorHome} from './connector-home.ts';
import {desktopFolder,onEnter,openBrowser,pickFolder,shortcutText} from './desktop-connect.ts';
import {findRegistration,registerHost} from './register-host.ts';
import {CodexMissionRunner} from './codex-mission-runner.ts';
import {MissionAgent} from './mission-agent.ts';
import {SourceFileAgent} from './source-file-agent.ts';
import {TrustHttpsClient} from './trust-https.ts';
import {WriterAgent} from './writer-agent.ts';
import {writerHttpsPost,writerServer} from './writer-https.ts';

const usage=`사용법: node apps/connector/runtime/connector.ts <명령>
  연결 --server <주소> --ca <인증 파일> [--folder <작업 폴더>]
                                            화면을 열어 이 PC를 연결하고 이어서 대기한다
  바로가기 --server <주소> --ca <인증 파일> 바탕 화면에 "Anvil PC 연결"을 만든다
  등록                                      이 PC의 키를 만들고 지문을 보여 준다
  등록 --server <주소> --ca <인증 파일> --project <번호> --registration <번호>
                                            화면에서 받은 일회 코드를 넣어 등록을 끝낸다
  상태                                      연결, 실행 정보, 남은 프로세스를 보여 준다
  대기 --folder <작업 폴더>                 화면의 요청을 기다리며 확인하고 보고한다
  로그인                                    ChatGPT 로그인을 이 PC에 보관한다
  강제종료                                  남은 프로세스 목록을 보고 직접 승인해 끝낸다
  연결 해제                                 보관한 로그인을 폐기하고 연결 정보를 지운다
공인 인증서를 쓰는 서버면 --ca를 주지 않는다.`;
const say=(text:string)=>console.log(new Date().toLocaleTimeString('ko-KR',{hour12:false})+' '+text);
const showProcesses=(v:RunProcess[]|null)=>v===null?'셀 수 없음(확인 안 됨)':v.length?`${v.length}개\n`+v.map(p=>`    ${p.pid}  ${p.startedAt}  ${p.image}`).join('\n'):'없음';
async function ask(question:string):Promise<string>{const line=createInterface({input:process.stdin,output:process.stdout});try{return (await line.question(question)).trim();}finally{line.close();}}
const fetcher=(url:string,init?:RequestInit)=>fetch(url,init),wait=async(ms:number)=>{await sleep(ms);};
const runOptions=(home:ConnectorHome)=>({helper:home.helpers.run.path,helperHash:home.helpers.run.sha256,stateDirectory:home.runDirectory});
const missionOptions=(home:ConnectorHome)=>({...runOptions(home),stateDirectory:home.missionRunDirectory});
/** 쓰기용과 읽기 임무용을 합친 남은 프로세스. 한쪽이라도 셀 수 없으면 null이다. */
async function leftover(home:ConnectorHome):Promise<RunProcess[]|null>{const all=await Promise.all([runOptions(home),missionOptions(home)].map(o=>remainingProcesses(o)));return all.includes(null)?null:all.flatMap(v=>v!);}

function connected(home:ConnectorHome):{config:ConnectorConfig;server:ReturnType<typeof writerServer>}{
 const config=home.config();if(!config?.connection)throw Error('CONNECTOR_NOT_REGISTERED');const {origin,ca,identity}=config.connection;
 return {config,server:writerServer({identity,post:writerHttpsPost({origin,ca}),sign:v=>home.keys.signWriterDocument(config.keyId,v)})};
}
async function ownKey(home:ConnectorHome):Promise<ConnectorConfig>{
 const saved=home.config();if(saved)return saved;const key=await home.keys.createHostKey(randomUUID()),config:ConnectorConfig={schemaVersion:1,keyId:key.keyId,publicKeySpki:key.publicKeySpki,fingerprint:key.fingerprint,hostId:'urn:uuid:'+randomUUID(),clientId:null,connection:null};home.save(config);return config;
}
function workFolder(home:ConnectorHome,folder:string|undefined):string{
 if(!folder||!isAbsolute(folder)||!existsSync(folder)||!statSync(folder).isDirectory())throw Error('CONNECTOR_FOLDER_INVALID');
 const cwd=realpathSync(folder);if(!separateFolders(cwd,realpathSync(home.root)))throw Error('CONNECTOR_FOLDER_CONTAINS_SECRETS');return cwd;
}
/** 화면에서 비밀번호와 "연결"만 누르면 끝나게 한다. 일회 값의 원문은 이 프로그램의 메모리에만 둔다. */
type FindCodex=()=>CodexInstall[];
/** 공인 인증서를 쓰는 서버면 인증 파일을 주지 않는다. */
const certificate=(path:string|undefined)=>path===undefined?null:readFileSync(path,'utf8');
async function connect(home:ConnectorHome,codex:FindCodex,o:{server?:string;ca?:string;folder?:string}){
 if(!o.server)throw Error('CONNECTOR_ARGUMENTS_REQUIRED');const ca=certificate(o.ca),client=new TrustHttpsClient({origin:o.server,ca}),{keyId}=await ownKey(home),release=await single(keyId);
 try{
  const saved=home.config()!;let choice=o.folder??saved.folder;if(!choice||!o.folder&&!existsSync(choice)){say('작업 폴더를 골라 주세요.');choice=await pickFolder()??undefined;if(!choice)throw Error('CONNECT_FOLDER_NOT_CHOSEN');}
  const folder=workFolder(home,choice),{connection}=saved;let project:string|null=null;
  if(connection&&connection.origin===client.origin&&connection.ca===ca&&saved.folder===folder)try{
   if((await connected(home).server.requests()).head){say('이미 연결되어 있습니다.');await watch(home,codex,folder,true);return;}project=connection.identity.projectId;
  }catch(error){if(unreachable.has((error as Error).message))throw error;if((error as Error).message==='WRITER_REGISTRATION_PAUSED')project=connection.identity.projectId;/* 등록이 끝났으면 새로 연결한다. */}
  // 어떤 버전이 필요한지는 연결한 뒤에 서버가 알려 준다.
  if(!codex().length)say('이 PC에서 Codex를 찾지 못했습니다. 연결한 뒤 설치할 버전을 알려 드립니다.');const left=await leftover(home);if(left===null||left.length)throw Error('RUN_STILL_REMAINING');
  const startedAt=Date.now(),code=randomBytes(32).toString('base64url'),until=startedAt+connectWindowMs,link=await connectLink(client.origin,code,{fingerprint:saved.fingerprint,host:hostname(),folder,startedAt,project});
  console.log('\n  확인 번호  '+await checkNumber(saved.fingerprint,await sha256Hex(code))+'\n');say('브라우저에서 번호가 같은지 보고 "연결"을 눌러 주세요. 이 창은 닫지 마세요.');
  const open=()=>openBrowser(link).catch(()=>say('브라우저를 열지 못했습니다.'));await open();say('브라우저가 열리지 않았거나 닫았으면 이 창에서 Enter를 누르세요. 다시 엽니다.');const stop=onEnter(process.stdin,open);
  const found=await findRegistration({client,code,until,sleep:wait}).finally(stop);if(typeof found.registrationId!=='string'||typeof found.projectId!=='string')throw Error('CONNECTOR_RESPONSE_INVALID');
  const identity=await registerHost({client,key:saved,sign:async v=>(await home.keys.signHostProof(keyId,v)).signature,registrationId:found.registrationId,projectId:found.projectId,oneTimeCode:code,notify:say,proved:'연결하고 있습니다.',sleep:wait});
  home.save({...home.config()!,folder,connection:{origin:client.origin,ca,identity}});say('이 PC를 등록했습니다. 폴더를 확인합니다.');await watch(home,codex,folder,true);
 }finally{release();}
}
async function shortcut(o:{server?:string;ca?:string;desktop?:string}){
 if(!o.server)throw Error('CONNECTOR_ARGUMENTS_REQUIRED');const ca=o.ca===undefined?null:resolve(o.ca);void new TrustHttpsClient({origin:o.server,ca:certificate(o.ca)});
 const file=join(o.desktop??await desktopFolder(),'Anvil PC 연결.cmd');writeFileSync(file,shortcutText({node:process.execPath,script:import.meta.filename,server:o.server,ca}));say('바탕 화면에 만들었습니다: '+file);
}
async function register(home:ConnectorHome,o:{server?:string;ca?:string;project?:string;registration?:string}){
 const config=await ownKey(home);
 if(!o.server&&!o.registration){console.log('이 PC의 공개키 지문: '+config.fingerprint+'\n화면의 "도구·환경"에서 신뢰 등록을 요청하고 이 지문을 넣어 주세요. 코드가 나오면 화면에 표시된 명령을 실행하세요.');return;}
 if(!o.server||!o.project||!o.registration)throw Error('CONNECTOR_ARGUMENTS_REQUIRED');
 const left=await leftover(home);if(left===null||left.length)throw Error('RUN_STILL_REMAINING');
 const {keyId}=config,ca=certificate(o.ca),client=new TrustHttpsClient({origin:o.server,ca}),oneTimeCode=await ask('화면에 표시된 일회 코드: ');
 const identity=await registerHost({client,key:config,sign:async v=>(await home.keys.signHostProof(keyId,v)).signature,registrationId:o.registration,projectId:o.project,oneTimeCode,notify:say,sleep:wait});
 home.save({...config,connection:{origin:client.origin,ca,identity}});say('등록이 끝났습니다. 이제 "대기" 명령을 실행하세요.');
}
async function status(home:ConnectorHome,codex:FindCodex){
 const config=home.config(),found=await Promise.all(codex().map(async v=>{const runtime=v.version===null?null:await codexRuntime(v,home.helpers.run.sourceSha256);return `\n  ${v.path}\n    `+(runtime?`로그인 보관 허용: ${home.tokenAllowed(runtime)?'예':'아니요(폴더 밖 읽기 차단을 이 실행 정보로 확인하지 않음)'}\n    실행 정보: ${JSON.stringify(runtime)}`:'버전을 알 수 없음');}));
 console.log('등록: '+(config?.connection?`됨 (${config.connection.origin}, 프로젝트 ${config.connection.identity.projectId})`:'안 됨')+'\n지문: '+(config?.fingerprint??'없음')+'\n남은 프로세스: '+showProcesses(await leftover(home))+'\n보관한 로그인: '+(await home.tokens.load().then(v=>v?'있음':'없음',()=>'읽을 수 없음'))+'\n찾은 Codex(하나는 실행 정보가 서버 설정과 같아야 함): '+(found.join('')||'없음'));
 if(config?.connection)try{const v=await connected(home).server.requests();console.log(`쓰기 권한: ${v.head?.snapshot.phase??'기록 없음'}, 기한 ${v.head?.snapshot.expiresAt??'-'}, 답할 요청 ${v.requests.length}건`);}catch(error){console.log('서버 확인 실패: '+(error as Error).message);}
}
/** 연결이 끝난 이유. 이때는 오류 코드 대신 이 말로 끝낸다. */
export const endings:Record<string,string>={WRITER_REGISTRATION_REVOKED:'화면에서 연결을 해제했습니다. 이 창은 닫아도 됩니다.',WRITER_REGISTRATION_CONFLICT:'비밀번호나 이 PC의 등록이 바뀌어 연결이 끝났습니다. "Anvil PC 연결"을 다시 실행해 주세요.',WRITER_RUNTIME_CHANGED:'이 PC의 실행 정보가 서버와 달라 끝냈습니다. 고친 뒤 다시 실행해 주세요.'};
/** 기다리면 풀리는 이유. 끝내지 않고 이 말을 보여 준다. */
export const waitings:Record<string,string>={WRITER_REGISTRATION_PAUSED:'프로젝트의 권한 설정 때문에 연결을 잠시 멈췄습니다. 권한이 돌아오면 이어집니다.',CONNECTOR_RESULT_UNKNOWN:'서버에 닿지 않습니다. 다시 닿을 때까지 기다립니다.',CONNECTOR_HTTPS_TIMEOUT:'서버의 답이 늦습니다. 다시 확인합니다.',WRITER_DEADLINE:'정해진 시간 안에 Codex를 켜지 못했습니다. 화면에서 "작업 시작"을 다시 눌러 주세요.'};
/** 이 오류들은 기다려도 풀리지 않는다. 실행자를 멈추고 끝낸다. */
const fatal=new Set([...Object.keys(endings),'WRITER_PROOF_INVALID','CONNECTOR_TLS_FAILED','CONNECTOR_RESPONSE_INVALID']);
const unreachable=new Set(['CONNECTOR_RESULT_UNKNOWN','CONNECTOR_HTTPS_TIMEOUT','CONNECTOR_TLS_FAILED']);
/** held는 부른 쪽이 이미 이 PC의 단독 실행을 잡고 있다는 뜻이다. */
async function watch(home:ConnectorHome,codex:FindCodex,folder:string|undefined,held=false){
 const cwd=workFolder(home,folder),{config,server}=connected(home),files=new SourceFileAgent({identity:config.connection!.identity,cwd,server,notify:say}),release=held?()=>{}:await single(config.keyId);
 try{
  let last='',revoked=false,agent:WriterAgent|null=null,mission:MissionAgent|null=null,agentProcess:CodexAgentProcess|null=null;const once=(text:string)=>{if(text!==last){last=text;say(text);}},count=async()=>(await remainingProcesses(runOptions(home)).catch(()=>null))?.length??null;
  // 서버가 확인한 Codex를 첫 답에서 알고 고른다. 없으면 설치될 때까지 기다린다.
  let waited=false;const pick=codexPicker(codex);
  const prepared=async():Promise<WriterAgent|null>=>{
   const v=await pick((await server.requests()).runtime,home.helpers.run.sourceSha256);
   if('advice'in v){if(!v.install){once(v.advice);throw Error('WRITER_RUNTIME_CHANGED');}once(v.advice+' 이 창은 닫지 마세요. 설치하면 이어집니다.');waited=true;return null;}
   if(waited)say('Codex를 찾았습니다. 브라우저에 "연결" 단추가 켜져 있으면 다시 눌러 주세요.');
   agentProcess=new CodexAgentProcess({...runOptions(home),executable:v.path,executableHash:v.runtime.executableSha256,cwd,codexRoot:home.codexRoot,token:()=>savedAccessToken({store:home.tokens,fetch:fetcher,now:Date.now})});
   const token=()=>savedAccessToken({store:home.tokens,fetch:fetcher,now:Date.now}),reader=new CodexAgentProcess({...missionOptions(home),executable:v.path,executableHash:v.runtime.executableSha256,cwd,codexRoot:home.missionCodexRoot,token,readOnly:true});
   mission=new MissionAgent({identity:config.connection!.identity,directory:home.missionDirectory,server,notify:say,runner:new CodexMissionRunner({process:reader,cwd,ready:async()=>{if(!await home.tokens.load())await signIn(home,v);}}),writer:new CodexMissionRunner({process:agentProcess,cwd,version:v.runtime.version}),leaseEnded:()=>(agent as WriterAgent|null)?.expired??false});
   return new WriterAgent({identity:config.connection!.identity,runtime:v.runtime,process:agentProcess,server,writing:()=>(mission as MissionAgent|null)?.writing??false,notify:once});
  };
  const stop=new AbortController();for(const signal of ['SIGINT','SIGHUP'] as const)process.once(signal,()=>{stop.abort();});say('요청을 기다립니다. 끝내려면 Ctrl+C를 누르세요.');
  while(!stop.signal.aborted){
   try{agent??=await prepared();if(agent){const v=await agent.step();once(`쓰기 권한 ${v.phase??'기록 없음'}, 프로세스 ${v.processes??'확인 안 됨'}`);await (mission as MissionAgent|null)?.step();}await files.step();}
   catch(error){const code=(error as Error).message;once(endings[code]??waitings[code]??'확인하지 못했습니다: '+code);if(fatal.has(code)){revoked=code==='WRITER_REGISTRATION_REVOKED';if(!revoked)process.exitCode=1;break;}}
   // 임무를 하는 동안은 중지와 승인을 빨리 받는다.
   await sleep((mission as MissionAgent|null)?.running?2000:5000,undefined,{signal:stop.signal}).catch(()=>{});
  }
  if((mission as MissionAgent|null)?.running)say('하던 임무를 멈춥니다. 최대 60초 걸립니다.');await (mission as MissionAgent|null)?.stop();
  if(await count()!==0){say('실행자를 멈춥니다. 최대 60초 걸립니다.');await ((agentProcess as CodexAgentProcess|null)?.stop()??stopCodex({session:null,threads:new Map(),end:()=>{},count,sleep:wait,now:Date.now}));}
  say('남은 프로세스: '+showProcesses(await leftover(home).catch(()=>null))+(revoked?'':'. 쓰기 권한은 화면에서 회수해야 끝납니다.'));
 }finally{release();}
}
/** 로그인을 이 PC에 보관하기 전에, 폴더 밖 읽기가 막히는지 이 실행 정보로 먼저 확인한다. 이미 확인했으면 바로 로그인한다. */
async function signIn(home:ConnectorHome,codex:{path:string;runtime:Parameters<ConnectorHome['tokenAllowed']>[0]}){
 if(!home.tokenAllowed(codex.runtime)){
  say('로그인을 보관하기 전에 Codex가 작업 폴더 밖을 읽지 못하는지 확인합니다. 1~2분 걸립니다.');const parent=mkdtempSync(join(tmpdir(),'anvil-boundary-'));
  try{await checkBoundary(home,{executable:codex.path,runtime:codex.runtime,root:join(parent,'check'),stateDirectory:home.missionRunDirectory,codexRoot:home.missionCodexRoot});}finally{rmSync(parent,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
  if(!home.tokenAllowed(codex.runtime))throw Error('TOKEN_STORAGE_NOT_ALLOWED');
 }
 const config=home.config();if(!config)throw Error('CONNECTOR_NOT_REGISTERED');say('브라우저에서 ChatGPT 로그인을 직접 진행해 주세요. 10분 동안 기다립니다.');
 const v=await signInWithChatGpt({hostId:config.hostId,agentName:'Anvil',...(config.clientId?{clientId:config.clientId}:{}),timeoutMs:600_000,now:Date.now,fetch:fetcher,keep:l=>home.tokens.save(l),open:openBrowser});
 v.forget();home.save({...home.config()!,clientId:v.clientId});say('로그인을 이 PC에 보관했습니다.');
}
async function login(home:ConnectorHome,codex:FindCodex){
 const config=home.config();if(!config)throw Error('CONNECTOR_NOT_REGISTERED');
 // 여러 버전이 있어도 실제로 띄울 것, 곧 서버가 확인한 것으로만 판단한다.
 const chosen=await codexPicker(codex)((await connected(home).server.requests()).runtime,home.helpers.run.sourceSha256);if('advice'in chosen){say(chosen.advice);throw Error('WRITER_RUNTIME_CHANGED');}
 const release=await single(config.keyId);try{await signIn(home,chosen);}finally{release();}
}
async function force(home:ConnectorHome){
 const left=await leftover(home);console.log('남은 프로세스: '+showProcesses(left));if(!left?.length)return;
 if(await ask('쓰던 파일이 깨질 수 있습니다. 위 프로세스를 끝내려면 "강제종료"라고 입력하세요: ')!=='강제종료'){say('끝내지 않았습니다.');return;}
 say('강제 종료 뒤 남은 프로세스: '+showProcesses(await (async()=>{const all=await Promise.all([runOptions(home),missionOptions(home)].map(o=>forceRemaining(o)));return all.includes(null)?null:all.flatMap(v=>v!);})()));
}
async function disconnect(home:ConnectorHome){
 const config=home.config();if(!config)throw Error('CONNECTOR_NOT_REGISTERED');const release=await single(config.keyId);
 try{
  const left=await leftover(home);if(left===null||left.length)throw Error('RUN_STILL_REMAINING');
  const result=await endSavedLogin({store:home.tokens,fetch:fetcher,sleep:wait});home.save({...config,connection:null});
  say({NONE:'보관한 로그인은 없었습니다.',REVOKED:'ChatGPT 로그인을 폐기하고 지웠습니다.',NOT_CONFIRMED:'이 PC의 로그인은 지웠지만 폐기를 확인하지 못했습니다. ChatGPT 설정에서 Anvil 연결을 직접 끊어 주세요.'}[result]);
  // 등록 키는 자동으로 지우지 않는다. 서버에서 신뢰를 해제해야 이 키의 서명이 거절된다.
  say('연결 정보를 지웠습니다. 이 PC의 등록 키는 암호화된 채 남아 있습니다. 화면에서 신뢰를 해제해야 연결이 완전히 끝납니다.');
 }finally{release();}
}
const reasons:Record<string,string>={WINDOWS_FOLDER_UNKNOWN:'Windows 폴더를 알 수 없습니다. PC를 다시 켠 뒤 실행해 주세요.',CONNECTOR_ALREADY_RUNNING:'이미 실행 중인 연결 프로그램이 있습니다. 먼저 끝내 주세요.',RUN_STILL_REMAINING:'남은 프로세스가 있거나 셀 수 없습니다. "상태"로 확인해 주세요.',CONNECTOR_NOT_REGISTERED:'아직 등록하지 않았습니다. "등록"을 먼저 실행하세요.',TOKEN_STORAGE_NOT_ALLOWED:'폴더 밖 읽기가 막힌 것을 이 실행 정보로 확인하지 않아 로그인을 보관하지 않습니다.',CONNECTOR_FOLDER_CONTAINS_SECRETS:'작업 폴더와 비밀 보관 폴더가 겹칩니다. 다른 폴더를 쓰세요.',CONNECT_NOT_APPROVED:'화면에서 연결을 누르지 않아 끝냈습니다. 다시 실행해 주세요.',CONNECT_FOLDER_NOT_CHOSEN:'작업 폴더를 고르지 않아 끝냈습니다.',CONNECTOR_FOLDER_INVALID:'작업 폴더를 찾을 수 없습니다.',CONNECTOR_BASIS_NOT_CURRENT:'화면의 로그인이나 권한이 바뀌었습니다. 다시 실행해 주세요.',CONNECTOR_HOST_OR_CODE_MISMATCH:'화면이 다른 PC를 등록하려 했습니다. 다시 실행해 주세요.',CONNECTOR_TLS_FAILED:'서버의 인증서를 확인할 수 없어 연결하지 않았습니다.',CONNECTOR_RESULT_UNKNOWN:'서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요.',CONNECTOR_CHALLENGE_EXPIRED:'화면 확인이 기한 안에 오지 않았습니다. 새로 등록해 주세요.'};
export async function main(args:string[]):Promise<void>{
 const {values,positionals}=parseArgs({args,allowPositionals:true,options:{home:{type:'string'},codex:{type:'string'},server:{type:'string'},ca:{type:'string'},project:{type:'string'},registration:{type:'string'},folder:{type:'string'},desktop:{type:'string'},sha256:{type:'string'}}}),command=positionals.join(' ');
 const run:Record<string,(home:ConnectorHome,codex:FindCodex)=>Promise<void>>={'연결':(home,codex)=>connect(home,codex,values),connect:(home,codex)=>connect(home,codex,values),'등록':home=>register(home,values),'상태':status,'대기':(home,codex)=>watch(home,codex,values.folder),'로그인':login,'강제종료':force,'연결 해제':disconnect};
 if(command==='바로가기'){await shortcut(values);return;}
 // 설치 파일이 쓴다. 맞는 Codex가 이미 있으면 내려받지 않는다.
 if(command==='find-codex'){for(const v of findCodex(values.codex))if(await fileSha256(v.path)===values.sha256)return;process.exitCode=1;return;}
 if(!Object.hasOwn(run,command)){console.log(usage);process.exitCode=2;return;}
 await run[command]!(await openHome(values.home??defaultHome()),()=>findCodex(values.codex));
}
if(import.meta.main)await main(process.argv.slice(2)).catch((error:Error)=>{console.error('중단: '+(reasons[error.message]??endings[error.message]??waitings[error.message]??error.message));process.exitCode=1;}).finally(()=>{/* 로그인 화면을 기다리던 중에 끝내면 그 대기만 남는다. */setTimeout(()=>process.exit(),1000).unref();});
