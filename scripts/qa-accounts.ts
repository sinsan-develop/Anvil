import {randomBytes,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {request} from 'node:https';
import {join} from 'node:path';

/**
 * 격리 QA 환경에 역할별 계정을 만든다. 비밀번호는 보호된 파일에만 남기고 출력하지 않는다.
 * 보기 전용·인계 가능 계정은 만들기만 한다. 프로젝트 참여 권한을 주는 기능이 제품에 아직 없다.
 */
const root=process.env.ANVIL_DEV_ROOT!,port=Number(process.env.ANVIL_QA_PORT),origin='https://localhost:'+port,file=join(root,'accounts.json');
const ca=readFileSync(join(root,'ca.crt'));
type Reply={status:number;body:any;cookie:string};
function send(path:string,body:unknown,session?:{cookie:string;csrf:string}):Promise<Reply>{
 return new Promise((ok,fail)=>{const r=request({host:'127.0.0.1',port,servername:'localhost',ca,method:'POST',path:'/api/v1/auth/'+path,headers:{host:'localhost:'+port,origin,'content-type':'application/json',...(session?{cookie:session.cookie,'x-anvil-csrf':session.csrf}:{})}},v=>{let text='';v.on('data',c=>text+=c);v.on('end',()=>ok({status:v.statusCode!,body:text?JSON.parse(text):null,cookie:(v.headers['set-cookie']??[]).map(c=>c.split(';')[0]).join('; ')}));});r.on('error',fail);r.end(JSON.stringify(body));});
}
async function must(name:string,call:Promise<Reply>){const r=await call;if(r.status>=300)throw Error(name+' '+r.status+' '+(r.body?.code??''));return r;}
if(existsSync(file))throw Error('QA_ACCOUNTS_ALREADY_EXIST');
const roles={admin:['qa-admin','QA 서버 소유자'],owner:['qa-owner','QA 프로젝트 소유자'],viewer:['qa-viewer','QA 보기 전용'],handoff:['qa-handoff','QA 인계 가능']};
const accounts=Object.fromEntries(Object.entries(roles).map(([role,[loginName,displayName]])=>[role,{loginName:loginName!,displayName:displayName!,password:randomBytes(24).toString('base64url')}]));
writeFileSync(file,JSON.stringify(accounts,null,1)+'\n',{flag:'wx',mode:0o600});
const {bootstrapSecret}=JSON.parse(readFileSync(join(root,'bootstrap.json'),'utf8')),admin=accounts.admin!;
await must('CLAIM',send('setup/claim',{bootstrapSecret,...admin,commandId:randomUUID()}));
const login=await must('LOGIN',send('login',{loginName:admin.loginName,password:admin.password,clientLabel:'QA 계정 준비'}));
const again=await must('REAUTH',send('reauthenticate',{password:admin.password},{cookie:login.cookie,csrf:login.body.csrfToken}));
const session={cookie:again.cookie,csrf:again.body.csrfToken as string};
for(const role of ['owner','viewer','handoff']){
 const {loginName,displayName,password}=accounts[role]!;
 const v=await must('INVITE',send('invitations',{loginName,displayName,projectGrants:[],expiresAt:new Date(Date.now()+3600_000).toISOString(),commandId:randomUUID()},session));
 await must('ACCEPT',send('invitations/accept',{invitationId:v.body.invitationId,invitationSecret:v.body.invitationSecret,password,commandId:randomUUID()}));
}
await must('LOGOUT',send('logout',{},session));
console.log(JSON.stringify({status:'QA_ACCOUNTS_CREATED',accounts:Object.values(accounts).map(v=>v.loginName),secretsPrinted:0}));
