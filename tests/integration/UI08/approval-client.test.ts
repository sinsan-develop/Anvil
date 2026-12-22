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
import {newApprovalRequest,prepareApprovalRequest,sendApprovalCommand,readApproval,prepareApprovalDecision,bindCandidateApproval,listApprovals} from '../../../apps/web/src/features/decisions/api.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {candidateAccess,newCandidate,prepareCandidate,sendCandidate,readCandidate,listCandidates} from '../../../apps/web/src/features/connections/api.ts';
import {createQaProject,requireDisposableDb} from '../support/disposable-db.ts';

test('UI08 같은 Web 함수의 요청/3종 결정/원 후보 일회 소비·유실 복구는 실제 API·PG에 결박된다',async()=>{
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
  const rules=(disposition:string)=>[{ruleId:'UI08_CANDIDATE',subjectRef:{kind:'HUMAN',userId:users[0]},operations:['registerConnection','saveEnvironment'],targetScopes:[{kind:'PROJECT',projectId:pid}],disposition,limitPolicyRef:null,expiresAt:new Date(Date.now()+3600000).toISOString()},{ruleId:'UI08_DECISIONS',subjectRef:{kind:'HUMAN',userId:users[0]},operations:['requestApproval','decideApproval'],targetScopes:[{kind:'PROJECT',projectId:pid}],disposition:'AUTO',limitPolicyRef:null,expiresAt:new Date(Date.now()+3600000).toISOString()}];
  own=await access.reauthenticate(own.token,own.csrfToken,password,'qa-connection-candidate-'+users[0]);session.csrfToken=own.csrfToken;
  let policy=await policies.command(own.token,own.csrfToken,envelope({rules:rules('REQUIRE_APPROVAL'),reason:'UI08 합성 명시 일회 승인',reviewRefs:[]})) as any;
  const drops=new Set(['requestApproval','decideApproval','registerConnection']),sent:any[]=[];
  function web(token=()=>own.token){return new ApiClient(async(path,init)=>{const method=init?.method==='POST'?'POST':'GET';assert.ok(String(path).startsWith('/api/v1/projects/'));const c=method==='POST'?JSON.parse(init!.body as string):null;const response=await app.inject({method,url:String(path),headers:{host:'localhost:3830',origin:'https://localhost:3830',cookie:'__Host-anvil.sid='+token(),'x-anvil-csrf':own.csrfToken,...(c?{'content-type':'application/json','idempotency-key':c.commandId}:{})},...(c?{payload:c}:{})});if(c){sent.push(c);if(response.statusCode===200&&drops.delete(c.operation))throw Error('QA_RECEIPT_DROP_AFTER_COMMIT');}return new Response(response.body,{status:response.statusCode,headers:{'content-type':String(response.headers['content-type'])}});});}
  const client=web();
  async function sendOriginal(c:any){try{return await sendApprovalCommand(client,c,session);}catch(e:any){if(e.code!=='CONNECTION_LOST')throw e;const snapshot=structuredClone(c),r=await sendApprovalCommand(client,c,session);assert.deepEqual(c,snapshot);assert.deepEqual(sent.at(-2),sent.at(-1));return r;}}
  async function request(label:string,short=false){const allowed=await candidateAccess(client,pid,session,'CONNECTION_CANDIDATE',true);assert.equal(allowed.approvalRequired,true);const b=newCandidate(pid,session,allowed.generation,'CONNECTION_CANDIDATE');b.input={kind:b.kind,candidate:{label},candidateRef:null,policyRef:allowed.policyRef,expiresAt:new Date(Date.now()+600000).toISOString(),reason:'신뢰/실행 없는 UI08 후보'};b.pending=await prepareCandidate(b,session);const w=newApprovalRequest(b,session);w.details={reason:'후보 저장만 이번 요청',risks:{data:'후보 보존',security:'신뢰 발급 없음',cost:'호출 없음',interruption:'없음',unverified:'실제 Agent 미검증'},rollback:{method:'버전 보존',limitations:'자동 삭제 없음',evidenceRefs:[]},expiresAt:new Date(Date.now()+(short?1800:300000)).toISOString()};w.pending=await prepareApprovalRequest(w,session);const receipt=await sendOriginal(w.pending),view=await readApproval(client,pid,receipt.targetId);assert.equal(view.effectiveState,'PENDING');return{b,w,view};}
  const approved=await request('승인 소비 max1'),decision=await prepareApprovalDecision(pid,approved.view,'APPROVE','정확 범위 확인',session,1);
  await sendOriginal(decision);const before=sent.filter(c=>c.operation==='registerConnection').length,bound=await bindCandidateApproval(client,approved.b,approved.view.request.id,session);assert.equal(sent.filter(c=>c.operation==='registerConnection').length,before,'결정/결박은 자동 후보 저장을 하지 않는다');
  await assert.rejects(sendCandidate(client,bound,session),{code:'CONNECTION_LOST'});const recovered=await sendCandidate(client,bound,session);assert.deepEqual(sent.at(-2),sent.at(-1));assert.equal(recovered.candidate.readiness.state,'NOT_READY');const consumed=await readApproval(client,pid,approved.view.request.id);assert.equal(consumed.effectiveState,'CONSUMED');assert.equal(consumed.consumption!.commandId,bound.pending!.commandId);assert.equal((await pool.query('SELECT count(*)::int n FROM anvil.approval_consumptions WHERE project_id=$1',[pid])).rows[0].n,1);
  const changed={...bound,input:{...bound.input!,reason:'다른 내용'}};await assert.rejects(bindCandidateApproval(client,changed,approved.view.request.id,session),{code:'APPROVAL_CANDIDATE_MISMATCH'});
  for(const choice of ['REJECT','REQUEST_CHANGE']as const){const r=await request(choice),c=await prepareApprovalDecision(pid,r.view,choice,'서로 다른 요청의 사용자 결정',session,1);await sendOriginal(c);const v=await readApproval(client,pid,r.view.request.id);assert.equal(v.effectiveState,choice==='REJECT'?'REJECTED':'CHANGE_REQUESTED');await assert.rejects(bindCandidateApproval(client,r.b,r.view.request.id,session),{code:'APPROVAL_NOT_USABLE'});}
  const race=await request('동시 결정'),a=await prepareApprovalDecision(pid,race.view,'APPROVE','첫 결정',session,1),z=await prepareApprovalDecision(pid,race.view,'REJECT','다른 결정',session,1),results=await Promise.allSettled([sendApprovalCommand(client,a,session),sendApprovalCommand(client,z,session)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===409).length,1);assert.equal((await pool.query('SELECT count(*)::int n FROM anvil.approval_decisions WHERE project_id=$1 AND request_id=$2',[pid,race.view.request.id])).rows[0].n,1);
  const expires=await request('실제 만료',true);await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(expires.w.details.expiresAt)-Date.now())+25));const expired=await readApproval(client,pid,expires.view.request.id);assert.equal(expired.effectiveState,'EXPIRED');await assert.rejects(prepareApprovalDecision(pid,expired,'APPROVE','늦은 결정',session,1),{code:'APPROVAL_NOT_PENDING'});
  const foreign=web(()=>other.token);await assert.rejects(readApproval(foreign,pid,approved.view.request.id),{status:404});await assert.rejects(readApproval(client,projects[1]!,approved.view.request.id),{status:404});
  const newClient=await access.login('qa-connection-candidate-'+users[0],password,'다른 UI08 기기','qa-connection-candidate-'+users[0]);await assert.rejects(prepareApprovalDecision(pid,expires.view,'APPROVE','구기기의 요청', {user:{id:users[0]!},clientId:newClient.clientId,csrfToken:newClient.csrfToken},1),{code:'APPROVAL_DECIDER_DENIED'});
  assert.ok((await listApprovals(client,pid,'REJECTED')).items.length>=1);assert.equal((await listApprovals(client,pid,'CONSUMED')).items.length,1);
  policy=await policies.command(own.token,own.csrfToken,envelope({rules:rules('DENY'),reason:'UI08 실제 권한 회수',reviewRefs:[]},policy.data.ref.id,policy.data.ref.version)) as any;await assert.rejects(sendCandidate(client,bound,session),{status:403});await assert.rejects(bindCandidateApproval(client,bound,approved.view.request.id,session),{code:'APPROVAL_NOT_USABLE'});assert.equal((await pool.query('SELECT count(*)::int n FROM anvil.approval_consumptions WHERE project_id=$1',[pid])).rows[0].n,1);assert.equal((await pool.query('SELECT count(*)::int n FROM anvil.delivery_outbox WHERE project_id=ANY($1::uuid[])',[ownedProjects])).rows[0].n,0);
 } finally {
  // 자료는 일회용 DB와 함께 버린다.
  await app.close(); await pool.end(); await admin.end();
 }
});
