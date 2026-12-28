import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {validateDevelopmentDbConfig} from '../../../apps/server/storage/development-config.ts';
import {AccessRepository} from '../../../apps/server/modules/access/repository.ts';
import {hashPassword} from '../../../apps/server/modules/access/service.ts';
import {ProjectPolicyRepository} from '../../../apps/server/modules/access/project-command.ts';
import {buildApp} from '../../../apps/server/app.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {candidateAccess,newCandidate,prepareCandidate,sendCandidate,readCandidate,listCandidates} from '../../../apps/web/src/features/connections/api.ts';
import {createQaProject,requireDisposableDb} from '../support/disposable-db.ts';

test('UI11 같은 Web 함수의 후보 저장/단절 재확인/불변 조회/환경 개정은 실제 API·PG에 결박된다',async()=>{
 if(!process.env.ANVIL_DB_CONFIG||!process.env.ANVIL_MIGRATOR_CONFIG)throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
 const pool=new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG,'utf8')),'app')),admin=new Pool(validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG,'utf8')),'migrator'));
 await requireDisposableDb(pool, admin);
 const users=[randomUUID(),randomUUID()],projects=[randomUUID(),randomUUID()],ownedProjects:string[]=[];
 const access=new AccessRepository(pool,{installationId:randomUUID(),key:randomBytes(32)}),policies=new ProjectPolicyRepository(access),app=buildApp({},undefined,{repository:access,origin:'https://localhost:3830'});
 try{
  const password=randomBytes(32).toString('base64url'),phc=await hashPassword(password);
  for(const uid of users){await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'UI11 후보 합성 QA','ACTIVE')",[uid,'qa-connection-candidate-'+uid]);await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)',[uid,phc]);}
  let own=await access.login('qa-connection-candidate-'+users[0],password,'UI11 합성','qa-connection-candidate-'+users[0]);const other=await access.login('qa-connection-candidate-'+users[1],password,'UI11 격리','qa-connection-candidate-'+users[1]);
  for(let[i,pid]of projects.entries()){pid=await createQaProject(access,i?other:own,{name:'UI11 후보 QA',purpose:'화면 함수와 실제 저장',desiredOutcome:'미연결 상태 보존'});projects[i]=pid;ownedProjects.push(pid);}
  const pid=projects[0]!,session={user:{id:users[0]!},clientId:own.clientId,csrfToken:own.csrfToken};
  const envelope=(payload:any,targetId:string|null=null,version=0)=>({schemaVersion:1 as const,projectId:pid,commandId:randomUUID(),clientId:own.clientId,controlGeneration:1,operation:'savePermissionPolicy',targetId,expectedVersion:version,baselineRefs:[],approvalRef:null,payload});
  const rules=(disposition:string)=>[{ruleId:'UI11_CANDIDATE',subjectRef:{kind:'HUMAN',userId:users[0]},operations:['registerConnection','saveEnvironment'],targetScopes:[{kind:'PROJECT',projectId:pid}],disposition,limitPolicyRef:null,expiresAt:new Date(Date.now()+3600000).toISOString()}];
  own=await access.reauthenticate(own.token,own.csrfToken,password,'qa-connection-candidate-'+users[0]);session.csrfToken=own.csrfToken;
  let policy=await policies.command(own.token,own.csrfToken,envelope({rules:rules('AUTO'),reason:'UI11 후보만 허가',reviewRefs:[]})) as any;
  let lose=true;const sent:string[]=[];
  const client=new ApiClient(async(path,init)=>{const method=init?.method==='POST'?'POST':'GET';assert.ok(String(path).startsWith('/api/v1/projects/'));const response=await app.inject({method,url:String(path),headers:{host:'localhost:3830',origin:'https://localhost:3830',cookie:'__Host-anvil.sid='+own.token,'x-anvil-csrf':own.csrfToken,...(method==='POST'?{'content-type':'application/json','idempotency-key':JSON.parse(init!.body as string).commandId}:{})},...(method==='POST'?{payload:JSON.parse(init!.body as string)}:{})});if(method==='POST'){sent.push(init!.body as string);if(lose&&response.statusCode===200){lose=false;throw Error('QA_RECEIPT_DROP_AFTER_COMMIT');}}return new Response(response.body,{status:response.statusCode,headers:{'content-type':String(response.headers['content-type'])}});});
  const allowed=await candidateAccess(client,pid,session,'CONNECTION_CANDIDATE'),b=newCandidate(pid,session,allowed.generation,'CONNECTION_CANDIDATE');
  b.input={kind:b.kind,candidate:{label:'UI11 Windows 도구 후보',toolProduct:'코딩 도구',toolVersion:'미실측',adapterKind:'CLI'},candidateRef:null,policyRef:allowed.policyRef,expiresAt:new Date(Date.now()+600000).toISOString(),reason:'원 command 재확인 actual'};b.pending=await prepareCandidate(b,session);const original=structuredClone(b.pending);
  await assert.rejects(sendCandidate(client,b,session),{code:'CONNECTION_LOST'});assert.deepEqual(b.pending,original);const saved=await sendCandidate(client,b,session);assert.equal(sent[0],sent[1]);assert.equal((await pool.query('SELECT count(*)::int n FROM anvil.commands WHERE project_id=$1 AND command_id=$2',[pid,original.commandId])).rows[0].n,1);
  assert.deepEqual((await readCandidate(client,pid,saved.ref)).candidate.input,b.input);assert.equal((await listCandidates(client,pid,'CONNECTION_CANDIDATE')).items[0]!.ref.id,saved.ref.id);
  const envAccess=await candidateAccess(client,pid,session,'ENVIRONMENT_CANDIDATE'),env=newCandidate(pid,session,envAccess.generation,'ENVIRONMENT_CANDIDATE');env.input={kind:env.kind,candidate:{label:'WSL 시험 대상 후보',sourceRootRefs:[],secretRefs:[]},candidateRef:null,policyRef:envAccess.policyRef,expiresAt:new Date(Date.now()+600000).toISOString(),reason:'명시 빈 참조'};env.pending=await prepareCandidate(env,session);const first=await sendCandidate(client,env,session);
  assert.ok(first.candidate.readiness.missingRequirements.some(r=>r.field==='sourceRootRefs'&&r.reason==='EMPTY'));
  const revision=newCandidate(pid,session,envAccess.generation,'ENVIRONMENT_CANDIDATE');revision.input={...structuredClone(env.input),candidate:{label:'WSL 대상 개정',secretRefs:[]},candidateRef:first.ref,reason:'미제공과 빈 목록 구분'};revision.pending=await prepareCandidate(revision,session);const second=await sendCandidate(client,revision,session);assert.equal(second.ref.version,2);assert.ok(second.candidate.readiness.missingRequirements.some(r=>r.field==='sourceRootRefs'&&r.reason==='NOT_PROVIDED'));assert.equal((await readCandidate(client,pid,first.ref)).ref.version,1);
  assert.deepEqual((await sendCandidate(client,revision,session)).ref,second.ref);
  const stale=newCandidate(pid,session,envAccess.generation,'ENVIRONMENT_CANDIDATE');stale.input=structuredClone(revision.input);stale.input.reason='뒤늦은 개정';stale.pending=await prepareCandidate(stale,session);await assert.rejects(sendCandidate(client,stale,session),{code:'CANDIDATE_VERSION_CONFLICT',status:409});assert.equal(stale.input.candidateRef!.version,1);
  await assert.rejects(listCandidates(client,projects[1]!),{status:404});
  const reauth=newCandidate(pid,session,allowed.generation,'CONNECTION_CANDIDATE');reauth.input={...structuredClone(b.input),reason:'재인증 만료 확인'};reauth.pending=await prepareCandidate(reauth,session);await admin.query("UPDATE anvil.auth_sessions SET reauth_until=now()-interval '1 second' WHERE user_id=$1 AND client_id=$2",[users[0],own.clientId]);await assert.rejects(sendCandidate(client,reauth,session),{code:'REAUTHENTICATION_REQUIRED',status:412});
  own=await access.reauthenticate(own.token,own.csrfToken,password,'qa-connection-candidate-'+users[0]);session.csrfToken=own.csrfToken;
  policy=await policies.command(own.token,own.csrfToken,envelope({rules:rules('DENY'),reason:'UI11 실제 권한 회수',reviewRefs:[]},policy.data.ref.id,policy.data.ref.version)) as any;await assert.rejects(sendCandidate(client,b,session),{status:403});await assert.rejects(candidateAccess(client,pid,session,'CONNECTION_CANDIDATE'),{status:403});assert.deepEqual(b.pending,original);
  assert.equal((await pool.query('SELECT count(*)::int n FROM anvil.delivery_outbox WHERE project_id=ANY($1::uuid[])',[ownedProjects])).rows[0].n,0);
 } finally {
  // 자료는 일회용 DB와 함께 버린다.
  await app.close(); await pool.end(); await admin.end();
 }
});
