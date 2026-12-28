import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {validateDevelopmentDbConfig} from '../../../apps/server/storage/development-config.ts';
import {requireDisposableDb,simulateControl} from '../support/disposable-db.ts';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {registerJourneyClose,closeJourneyContext,type JourneyOwnedResource} from './journey-context-lifecycle.ts';
import {AccessRepository} from '../../../apps/server/modules/access/repository.ts';
import {hashPassword} from '../../../apps/server/modules/access/service.ts';
import {type ProjectCommand} from '../../../apps/server/modules/access/project-command.ts';
import {buildApp} from '../../../apps/server/app.ts';
import {ProjectDocuments} from '../../../apps/server/modules/documents/project-documents.ts';
import {ProjectWorkPlans} from '../../../apps/server/modules/traceability/work-plans.ts';
import {ProjectMethodologies} from '../../../apps/server/modules/methodologies/project-methodologies.ts';
import {buildOfficialForms,type FormDefinition} from '../../../apps/server/modules/documents/forms.ts';
import {buildBuiltinMethodologies} from '../../../apps/server/modules/methodologies/builtins.ts';
import {methodContentReviewCriteria} from '../../../apps/server/modules/methodologies/content-review.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {prepareDocumentSave,continueDocumentSave} from '../../../apps/web/src/features/design-trace/editor-api.ts';
import {prepareStageDocumentDraft} from '../../../apps/web/src/features/design-trace/stage-document-draft.ts';
import {readDocument,listDocuments} from '../../../apps/web/src/features/design-trace/api.ts';
import {newDocumentReview,prepareDocumentReview,sendDocumentReview} from '../../../apps/web/src/features/design-trace/review-api.ts';
import {newDocumentConfirmation,prepareDocumentConfirmation,sendDocumentConfirmation} from '../../../apps/web/src/features/design-trace/confirmation-api.ts';
import {readWorkPlan,prepareStoredWorkPlan} from '../../../apps/web/src/features/design-trace/work-plan-api.ts';
import {readWorkPlanDecision,newWorkPlanDecision,prepareWorkPlanDecision,sendWorkPlanDecision} from '../../../apps/web/src/features/design-trace/work-plan-decision-api.ts';
import {fenceResultQaPool} from '../FN12/result-qa-fence.ts';

import {newKnowledge,prepareKnowledge,sendKnowledge,readKnowledge,searchKnowledge} from '../../../apps/web/src/features/knowledge/api.ts';
import {newTaskTrace,prepareTaskTrace,sendTaskTrace,readTrace} from '../../../apps/web/src/features/design-trace/trace-api.ts';
import {ProjectKnowledge} from '../../../apps/server/modules/knowledge/knowledge.ts';
import {ProjectTraces} from '../../../apps/server/modules/traceability/traces.ts';
import {ProjectListCodec} from '../../../apps/server/modules/projects/service.ts';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {isVersionRef} from '../../../contracts/references.ts';
import type {TaskCard} from '../../../apps/server/modules/traceability/work-plan-card.ts';

const iso=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const same=(a:unknown,b:unknown)=>assert.equal(canonicalJson(a),canonicalJson(b));

// 결함 검출 대상: 화면 저장 모듈과 실제 DB 사이에서 방법론·설계·계획·추적·지식의 연결이 끊기는 경우. 화면이나 서비스 재시작 증거는 아니다.
test('방법론을 적용해 설계·화면·계획·추적·지식을 저장하고 앱을 다시 열어도 연결이 같다',{timeout:90_000},async t=>{
 if(!process.env.ANVIL_DB_CONFIG||!process.env.ANVIL_MIGRATOR_CONFIG)throw Error('ACTUAL_PROTECTED_DB_REQUIRED_NOT_SKIP');
 const appConfig=validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_DB_CONFIG,'utf8')),'app'),adminConfig=validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG,'utf8')),'migrator');
 const artifactRoot=await mkdtemp(join(tmpdir(),'anvil-ix01-')),until=Date.now()+600_000,fresh=()=>assert(!t.signal.aborted);const binding={artifactRoot,database:appConfig.database};
 const owned:JourneyOwnedResource[]=[];let failed=false,failure:unknown;
 try{
  const rawAdmin=new Pool({...adminConfig,max:2});registerJourneyClose(owned,'migratorPool',()=>rawAdmin.end());const admin=fenceResultQaPool(rawAdmin,fresh);
  const authConfiguration={installationId:randomUUID(),key:randomBytes(32)};let contextGeneration=0;
  const createContext=()=>{
   fresh();const generation=++contextGeneration,rawPool=new Pool({...appConfig,options:'-c jit=off',max:3});
   const closePool=registerJourneyClose(owned,'appPool:'+generation,()=>rawPool.end()),pool=fenceResultQaPool(rawPool,fresh);fresh();
   const access=new AccessRepository(pool,authConfiguration);fresh();
   const app=buildApp({},undefined,{repository:access,origin:'https://localhost:3830',artifactRoot:binding.artifactRoot});
   const closeApp=registerJourneyClose(owned,'app:'+generation,()=>app.close());fresh();return{pool,access,app,closePool,closeApp};
  };
  let current=createContext(),{pool,access,app}=current;
  same((await pool.query('SELECT current_database() db,current_user role,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows,[{db:binding.database,role:'anvil_v3_app',rolsuper:false,rolbypassrls:false}]);
  await requireDisposableDb(admin,pool);const forms=buildOfficialForms(await readFile(new URL('../../../docs/design/공식산출물_양식정의.md',import.meta.url)),await readFile(new URL('../../../docs/design/문서작성_공통기준.md',import.meta.url))),methods=buildBuiltinMethodologies(await readFile(new URL('../../../docs/design/기본방법론_상세검토안.md',import.meta.url)),forms.forms);
  const uid=randomUUID(),loginPassword=randomBytes(32).toString('base64url');await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'IX01 격리 사용자','ACTIVE')",[uid,'ix01-'+uid]);await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)',[uid,await hashPassword(loginPassword)]);
  let who=await access.login('ix01-'+uid,loginPassword,'IX01 격리','ix01-source');who=await access.reauthenticate(who.token,who.csrfToken,loginPassword,'ix01-source');
  const actor=await access.authenticated(who.token,who.csrfToken,async(_db,a)=>a),session={user:{id:uid},clientId:who.clientId,csrfToken:who.csrfToken},headers={host:'localhost:3830',origin:'https://localhost:3830',cookie:'__Host-anvil.sid='+who.token,'x-anvil-csrf':who.csrfToken};
  const client=new ApiClient(async(url,init)=>{fresh();assert(String(url).startsWith('/api/v1/'));let payload:Buffer|string|undefined;
   if(init?.body instanceof Blob)payload=Buffer.from(await init.body.arrayBuffer());else if(init?.body instanceof Uint8Array)payload=Buffer.from(init.body);else if(typeof init?.body==='string')payload=init.body;else assert(init?.body==null);
   const r=await app.inject({method:(init?.method??'GET') as 'GET'|'POST',url:String(url),headers:{...headers,...init?.headers as Record<string,string>},payload});return new Response(r.body,{status:r.statusCode,headers:{'content-type':String(r.headers['content-type']??'')}});
  });
  const source=methods[0]!,sourceRef={id:source.id,version:source.version,contentHash:source.contentHash};
  async function createProject(name:string,selectedRef=sourceRef,readSelection=false){fresh();const r=await app.inject({method:'POST',url:'/api/v1/project-drafts',headers,payload:{schemaVersion:1,commandId:randomUUID(),clientId:who.clientId,targetId:null,expectedVersion:0,name,purpose:'방법론에서 지식까지 원 근거 연결',desiredOutcome:'저장·버전·접근 검산',sourceMode:'EMPTY',methodologySelection:{kind:'CONFIRMED_REFERENCE',versionRef:selectedRef},artifactRefs:[]}});fresh();assert.equal(r.statusCode,201);if(readSelection){const draft=r.json();const read=await app.inject({method:'GET',url:'/api/v1/project-drafts/'+draft.draftId,headers});fresh();assert.equal(read.statusCode,200);const stored=read.json();assert.equal(stored.draftId,draft.draftId);assert.equal(stored.version,1);same(stored.input.methodologySelection,{kind:'CONFIRMED_REFERENCE',versionRef:selectedRef});}const v=await app.inject({method:'POST',url:'/api/v1/projects',headers,payload:{schemaVersion:1,commandId:randomUUID(),clientId:who.clientId,draftId:r.json().draftId,draftVersion:1}});fresh();assert.equal(v.statusCode,201);return v.json();}
  const project=await createProject('IX01 원 여정'),other=await createProject('IX01 별도 프로젝트'),pid:string=project.id;
  // 내장 원문 조회만으로 프로젝트 적용을 증명하지 않는다. 두 종류를 각각 별개 프로젝트에 고정한다.
  async function readBuiltinApplication(projectId:string,applicationRef:typeof sourceRef,snapshot:object){
   fresh();const response=await app.inject({method:'GET',url:'/api/v1/projects/'+projectId+'/methodology-application',headers});fresh();assert.equal(response.statusCode,200);
   const view=response.json();assert.equal(view.projectId,projectId);assert.equal(view.executionState,'NOT_CONNECTED');
   assert(isVersionRef(view.applicationRef));same(view.applicationRef,applicationRef);same(view.snapshot,snapshot);
   assert.equal(view.applicationRef.contentHash,contentHash(canonicalJson(view.snapshot)));assert(iso(view.observedAt));
   const {observedAt,...fixed}=view;return fixed;
  }
  const builtinApplications: {projectId:string;applicationRef:typeof sourceRef;snapshot:object;before:unknown}[]=[];
  for(const [systemCode,id]of [['SYS-M02','a6f20000-0000-4000-8000-000000000002'],['SYS-M03','a6f20000-0000-4000-8000-000000000003']]as const){
   const selected=methods.find(value=>value.systemCode===systemCode);assert(selected);assert.equal(selected.id,id);assert.equal(selected.version,2);
   const selectedRef={id,version:selected.version,contentHash:selected.contentHash};
   fresh();const originalResponse=await app.inject({method:'GET',url:'/api/v1/methodologies/'+id+'/versions/'+selected.version,headers});fresh();assert.equal(originalResponse.statusCode,200);
   const original=originalResponse.json();same(original.ref,selectedRef);same(original.graph,selected.graph);assert.equal(original.scope,'SYSTEM');
   assert.equal(contentHash(canonicalJson(original.graph)),selectedRef.contentHash);assert.equal(original.name,selected.name);assert.equal(original.purpose,selected.purpose);
   same(original.sourceApproval,{kind:'P01_APPROVED_SOURCE',approvalRecord:'docs/04_test_reports/AV3/P01/REVIEW-01.md',sourceHash:selected.sourceHash,implementationRevision:selected.version,productAcceptance:false});
   const created=await createProject('IX01 '+systemCode+' 고정 적용',selectedRef,true);assert(isVersionRef(created.currentMethodologyRef));
   assert(typeof created.id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(created.id));assert.equal(created.participation,'OWNER');
   assert(![pid,other.id,...builtinApplications.map(value=>value.projectId)].includes(created.id));assert.equal(created.currentMethodologyRef.version,1);
   const snapshot={name:selected.name,purpose:selected.purpose,graph:selected.graph,sourceRef:selectedRef};
   const before=await readBuiltinApplication(created.id,created.currentMethodologyRef,snapshot);
   builtinApplications.push({projectId:created.id,applicationRef:created.currentMethodologyRef,snapshot,before});
  }
  const command=(operation:string,payload:Record<string,unknown>,targetId:string|null=null,expectedVersion=0):ProjectCommand=>({schemaVersion:1,projectId:pid,commandId:randomUUID(),clientId:who.clientId,controlGeneration:1,operation,targetId,expectedVersion,baselineRefs:[],approvalRef:null,payload});
  const send=(c:ProjectCommand)=>{fresh();return app.inject({method:'POST',url:'/api/v1/projects/'+c.projectId+'/commands',headers,payload:c});};
  const success=async(c:ProjectCommand)=>{const r=await send(c);assert.equal(r.statusCode,200,r.json().code);return r.json();};
  const operations=['uploadArtifact','saveDocumentDraft','recordContentReview','confirmDocument','indexDesignDocument','saveWorkPlanDraft','confirmWorkPlan','linkTrace','saveKnowledge','saveMethodologyDraft','confirmMethodology','applyMethodology'];
  await success(command('savePermissionPolicy',{rules:[{ruleId:'IX01_ONLY',subjectRef:{kind:'HUMAN',userId:uid},targetScopes:[{kind:'PROJECT',projectId:pid}],operations,disposition:'AUTO',limitPolicyRef:null,expiresAt:new Date(until).toISOString()}],reason:'명시 격리 여정',reviewRefs:[]}));
  const method=(await success(command('saveMethodologyDraft',{name:'IX01 절차',purpose:'불변 적용 근거',scope:'PROJECT',graph:source.graph,reason:'명시 격리 절차'}))).data.ref;
  const review=(await success(command('recordContentReview',{targetKind:'METHODOLOGY',targetRef:method,criteriaVersion:1,items:methodContentReviewCriteria.items.map(item=>({criterionId:item.criterionId,outcome:'ACCEPTED',evidenceRefs:[],reason:'합성 원문 대조'})),outcome:'ACCEPTED',reason:'실제 사용자 인수 아님'},method.id,method.version))).data.reviewRef;
  await success(command('confirmMethodology',{versionRef:method,reviewRefs:[review]},method.id,method.version));
  const applied=await success(command('applyMethodology',{methodologyRef:method,expectedApplicationVersion:1,reason:'업무 생성 전 명시 적용'},pid,1)),applicationRef=applied.data.ref;
  async function document(formId:string,nodeId:string,itemId:string,title:string,lead:string,confirmed=true){
   const r=await app.inject({method:'GET',url:'/api/v1/forms/'+formId+'/versions/1',headers});assert.equal(r.statusCode,200);const form=r.json(),text=lead.split('\n');
   const nodes=source.graph.nodes.filter(node=>node.nodeId===nodeId);assert.equal(nodes.length,1);const node=nodes[0]!;
   assert.equal(node.outputs.filter(output=>output.itemId===itemId&&canonicalJson(output.formRef)===canonicalJson(form.ref)).length,1,'명시한 노드/항목/양식의 정확 OUTPUT');
   const stage={applicationId:applicationRef.id,nodeId},expectedOutput={applicationRef,itemId};
   // 일반 node-only 저장은 유효한 호환 경로다. 이 여정은 UI06의 명시 산출물 선택을 별도로 검수한다.
   const buffer=await prepareStageDocumentDraft(client,{projectId:pid,userId:uid,clientId:who.clientId,applicationRef,nodeId,itemId,formRef:form.ref},session,()=>{fresh();return true;});
   for(const item of(form.definition as FormDefinition).items){buffer.content.sections.push({itemId:item.itemId,anchor:'line:'+(text.length+1)});text.push('## '+item.title);if(item.valueType==='TEXT')text.push('격리 합성 범위·원근거·검수 조건');else text.push('| '+item.fields.map(f=>f.fieldId).join(' | ')+' |','| '+item.fields.map(()=>'---').join(' | ')+' |','| '+item.fields.map((_,i)=>'합성값'+i).join(' | ')+' |');}
   Object.assign(buffer,{title,body:text.join('\n'),reason:'IX01 고정 원문',dirty:true});const pending=await prepareDocumentSave(buffer,session);same(pending.stageOutputItem,expectedOutput);
   const ref=await continueDocumentSave(client,pending,session,()=>{},()=>{fresh();return true;}),view=await readDocument(client,pid,ref.id,ref.version,{expectedStage:stage,expectedContentHash:ref.contentHash});assert.equal(view.document.validation.validForConfirmation,true,title);
   same(view.document.stageOutputItem,expectedOutput);same(view.document.stageNodeRef,stage);same(view.document.stageBinding?.applicationRef,applicationRef);assert.equal(view.document.stageBinding?.nodeId,node.nodeId);assert(view.document.stageBinding?.uses.includes('OUTPUT'));
   const filtered=await listDocuments(client,pid,null,stage);assert(filtered.items.some(item=>item.id===ref.id&&item.headVersion===ref.version),'적용본/출력 노드 필터가 실제 저장 문서를 반환');
   let reviewRef:Awaited<ReturnType<typeof sendDocumentReview>>|null=null;
   if(confirmed){const r=newDocumentReview(pid,view.document,uid,1);r.items=r.items.map(i=>({...i,outcome:'ACCEPTED',reason:'합성 검토'}));r.outcome='ACCEPTED';r.reason='사용자 인수 아님';r.pending=prepareDocumentReview(r,session);reviewRef=await sendDocumentReview(client,r,session,()=>true);const c=newDocumentConfirmation(pid,(await readDocument(client,pid,ref.id,ref.version)).document,uid,1);c.acknowledged=true;c.pending=prepareDocumentConfirmation(c,session);await sendDocumentConfirmation(client,c,session,()=>true);}
   return{ref,buffer,reviewRef,expectedOutput,stage};
  }
  const design=await document('a6f30000-0000-4000-8000-000000000002','ST02','ST02.OUTPUT.AF02','IX01 설계','# D11 원 설계'),screen=await document('a6f30000-0000-4000-8000-000000000003','ST03','ST03.OUTPUT.AF03','IX01 화면','# UI01 합성 화면'),planDoc=await document('a6f30000-0000-4000-8000-000000000004','ST04','ST04.OUTPUT.AF04','IX01 계획','# UI01 IX01 UI01\n# FN01 IX01 FN01');
  const index=(await success(command('indexDesignDocument',{documentRef:design.ref,items:[{localCode:'D11',title:'원 설계',anchor:'line:1'}],screens:[{designLocalCode:'D11',screenCode:'UI01',documentRef:screen.ref,anchor:'line:1'}],reason:'원문 위치 연결'},design.ref.id,design.ref.version))).data;
  const designLocation={kind:'DESIGN_ITEM' as const,id:index.designItems[0].id,versionRef:design.ref,localCode:'D11',anchor:'line:1'},screenLocation={kind:'SCREEN_REGION' as const,id:index.screenRegions[0].id,versionRef:screen.ref,localCode:'UI01',anchor:'line:1'};
  const task=(taskCode:string,type:TaskCard['type'],startPrerequisites:string[]):TaskCard=>({taskCode,type,title:'IX01 '+taskCode,purpose:'원 설계에서 작업·검수 왕복',designRefs:[designLocation],screenRefs:type==='SCREEN'?[screenLocation]:[],ownerRole:'단계책임자',inputs:['확정 설계'],outputs:['저장된 원문'],included:['작성·저장·조회'],excluded:['Agent 실행'],allowedFileRefs:['src/ix01.ts'],startPrerequisites,acceptancePrerequisites:[],steps:['명시 저장·재조회'],testCases:['NORMAL','IMPORTANT_FAILURE','DIRECT_IMPACT'].map((kind,n)=>({id:'T'+n,kind:kind as 'NORMAL'|'IMPORTANT_FAILURE'|'DIRECT_IMPACT',steps:['원근거 검산'],expected:'원문/ref 불변',environment:'격리 PG'})),acceptanceCriteria:['고정 버전 일치'],evidenceRequirements:['불변 ref·영수증'],rollback:'등록 자원 회수계획',recoveryNotes:'불명 보존'});
  const planRequest=command('saveWorkPlanDraft',{documentRef:planDoc.ref,designRef:design.ref,screenReviewRefs:[screen.reviewRef],tasks:[task('UI01','SCREEN',[]),task('FN01','FUNCTION',['UI01'])],reason:'화면/기능 선행과 검수'});
  const snapshotDocuments=new ProjectDocuments(binding.artifactRoot);
  const domainState=async()=>{
   const tables=['documents','document_versions','document_artifact_links','document_version_events','work_plans','work_plan_versions','plan_tasks','plan_dependencies','work_plan_confirmations','trace_edges','knowledge_entries','knowledge_versions','knowledge_events','artifacts','content_reviews','document_confirmations'];
   const db=await admin.connect();try{
   const rows:Record<string,unknown[]>={};for(const table of tables)rows[table]=(await db.query('SELECT to_jsonb(r) row FROM anvil.'+table+' r WHERE project_id=$1 ORDER BY to_jsonb(r)::text',[pid])).rows.map(r=>r.row);
   const originals:unknown[]=[];
   for(const row of(await db.query('SELECT document_id,version,content_json FROM anvil.document_versions WHERE project_id=$1 ORDER BY document_id,version',[pid])).rows)originals.push({kind:'DOCUMENT',id:row.document_id,version:row.version,ref:row.content_json.body,body:await snapshotDocuments.originalText(db,pid,row.content_json.body)});
   for(const row of(await db.query('SELECT entry_id,version,entry_json FROM anvil.knowledge_versions WHERE project_id=$1 ORDER BY entry_id,version',[pid])).rows)originals.push({kind:'KNOWLEDGE',id:row.entry_id,version:row.version,ref:row.entry_json.contentRef,body:await snapshotDocuments.originalText(db,pid,row.entry_json.contentRef)});
   return{rows,originals};
   }finally{db.release();}
  };
  const saved=await success(planRequest);assert.deepEqual(saved.data.workPlan.issues,[]);const beforeReplay=await domainState();same(await success(planRequest),saved);same(await domainState(),beforeReplay);
  const plan=await readWorkPlan(client,pid,saved.data.ref);assert(plan.dependencies.some(d=>d.taskCode==='FN01'&&d.dependencyTaskCode==='UI01'&&d.phase==='START'));
  const pr=newWorkPlanDecision(pid,await readWorkPlanDecision(client,pid,plan),session,1,'REVIEW');pr.items=pr.items.map(i=>({...i,outcome:'ACCEPTED',reason:'원문·선행 검산'}));pr.outcome='ACCEPTED';pr.reason='격리 준비 검토';pr.pending=prepareWorkPlanDecision(pr,session);await sendWorkPlanDecision(client,pr,session,()=>true);
  const pc=newWorkPlanDecision(pid,await readWorkPlanDecision(client,pid,plan),session,1,'CONFIRM');pc.acknowledged=true;pc.pending=prepareWorkPlanDecision(pc,session);await sendWorkPlanDecision(client,pc,session,()=>true);assert((await readWorkPlanDecision(client,pid,plan)).currentConfirmationValid);
  const traceBuffer=await prepareStoredWorkPlan(client,pid,plan.ref,session,'TRACE');assert(traceBuffer.workPlanState);
  const trace=newTaskTrace(traceBuffer,'FN01');trace.input.to=designLocation;trace.input.reason='확정 계획 업무에서 원 설계로';traceBuffer.workPlanState.traceLink=trace;trace.pending=prepareTaskTrace(traceBuffer,session);const linked=await sendTaskTrace(client,traceBuffer,session,()=>true);
  for(const direction of ['FORWARD','REVERSE'] as const){const view=await readTrace(client,pid,design.ref,direction,null),edge=view.edges.find(e=>e.id===linked.id),walk=view.traversal.find(t=>t.edgeId===linked.id);assert(edge&&walk);same(edge,linked);same(walk.from,direction==='FORWARD'?linked.from:linked.to);same(walk.to,direction==='FORWARD'?linked.to:linked.from);}
  const knowledge=newKnowledge(pid,session,1);Object.assign(knowledge,{title:'IX01 결정 근거',body:'확정 설계와 계획의 선행을 보존한다.',reason:'여정의 원 판단 보존',kind:'DECISION',scope:{projectId:pid,stageRefs:[{applicationRef,nodeId:source.graph.nodes[0]!.nodeId}],taskRefs:[{planRef:plan.ref,taskCode:'FN01'}]},sourceRefs:[{kind:'DOCUMENT_VERSION',...design.ref}]});knowledge.pending=await prepareKnowledge(knowledge,session);
  const knowledgeRef=await sendKnowledge(client,knowledge,session,p=>{knowledge.pending=p;},()=>true),known=await readKnowledge(client,pid,knowledgeRef);assert.equal(known.state,'PROPOSED');assert.equal(known.agentDelivery,'NOT_CONNECTED');same(known.entry.scope.taskRefs,[{planRef:plan.ref,taskCode:'FN01'}]);assert((await searchKnowledge(client,pid,'IX01 결정')).items.some(i=>i.versionRef.id===knowledgeRef.id));
  // 도메인 자료가 모두 생긴 뒤 각 원명령 replay도 원본문/ref/물리행 전체를 바꾸지 않아야 한다.
  const allBeforeReplay=await domainState();same(await success(planRequest),saved);assert(trace.pending);same((await success(trace.pending)).data.edge,linked);assert(knowledge.pending?.save);same((await success(knowledge.pending.save)).data.ref,knowledgeRef);same(await domainState(),allBeforeReplay);
  const freshDocuments=new ProjectDocuments(binding.artifactRoot),freshPlans=new ProjectWorkPlans(freshDocuments),freshKnowledge=new ProjectKnowledge(freshDocuments),freshTraces=new ProjectTraces(freshDocuments),freshMethods=new ProjectMethodologies();
  await access.authenticated(who.token,null,async(db,a)=>{same((await freshPlans.read(db,a,pid,plan.ref.id,plan.ref.version)).ref,plan.ref);same((await freshKnowledge.read(db,a,pid,knowledgeRef.id,knowledgeRef.version)).ref,knowledgeRef);same((await freshMethods.readApplication(db,a,pid)).applicationRef,applicationRef);assert((await freshTraces.read(db,a,pid,{designId:design.ref.id,version:String(design.ref.version),direction:'FORWARD'},new ProjectListCodec(s=>access.signProjectCursor(s)))).edges.some(e=>e.id===linked.id));});
  // 같은 PG의 원 app/Pool을 종료하고 재생성한다. 실제 프로세스/화면 재시작 검수가 아니다.
  const count=async()=> (await admin.query("SELECT (SELECT count(*) FROM anvil.commands WHERE project_id=$1) commands,(SELECT count(*) FROM anvil.authorization_receipts WHERE scope_id=$1) receipts,(SELECT count(*) FROM anvil.audit_events WHERE project_id=$1 AND source_kind<>'SERVER_DENIAL') audits",[pid])).rows;
  const beforeReconnect=await domainState(),commandsBeforeReconnect=await count();
  const documentsBeforeReconnect=await Promise.all([design,screen,planDoc].map(value=>readDocument(client,pid,value.ref.id,value.ref.version,{expectedContentHash:value.ref.contentHash})));
  const planBeforeReconnect=await readWorkPlan(client,pid,plan.ref),knowledgeBeforeReconnect=await readKnowledge(client,pid,knowledgeRef);
  await closeJourneyContext(current,fresh);fresh();current=createContext();({pool,access,app}=current);
  assert.equal(contextGeneration,2);same((await pool.query('SELECT current_database() db,current_user role,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows,[{db:binding.database,role:'anvil_v3_app',rolsuper:false,rolbypassrls:false}]);fresh();
  for(const saved of builtinApplications)same(await readBuiltinApplication(saved.projectId,saved.applicationRef,saved.snapshot),saved.before);
  for(const [i,value]of [design,screen,planDoc].entries()){
   const readback=await readDocument(client,pid,value.ref.id,value.ref.version,{expectedContentHash:value.ref.contentHash});
   same(readback.document.stageOutputItem,value.expectedOutput);same(readback.document.stageNodeRef,value.stage);same(readback.document.stageBinding?.applicationRef,value.expectedOutput.applicationRef);
   same(readback.document,documentsBeforeReconnect[i]!.document);assert.equal(readback.body,documentsBeforeReconnect[i]!.body);
  }
  const planAfterReconnect=await readWorkPlan(client,pid,plan.ref),knowledgeAfterReconnect=await readKnowledge(client,pid,knowledgeRef);
  same(planAfterReconnect.ref,plan.ref);same(planAfterReconnect.tasks,planBeforeReconnect.tasks);same(planAfterReconnect.dependencies,planBeforeReconnect.dependencies);same(knowledgeAfterReconnect.entry,knowledgeBeforeReconnect.entry);
  await access.authenticated(who.token,null,async(db,a)=>{same((await new ProjectMethodologies().readApplication(db,a,pid)).applicationRef,applicationRef);});
  for(const direction of ['FORWARD','REVERSE']as const){const view=await readTrace(client,pid,design.ref,direction,null),edge=view.edges.find(e=>e.id===linked.id),walk=view.traversal.find(t=>t.edgeId===linked.id);assert(edge&&walk);same(edge,linked);same(walk.from,direction==='FORWARD'?linked.from:linked.to);same(walk.to,direction==='FORWARD'?linked.to:linked.from);}
  same(await domainState(),beforeReconnect);same(await count(),commandsBeforeReconnect);
  for(const path of ['/documents/'+design.ref.id+'/versions/'+design.ref.version,'/work-plans/'+plan.ref.id+'/versions/'+plan.ref.version,'/knowledge/'+knowledgeRef.id+'/versions/'+knowledgeRef.version]){const r=await app.inject({method:'GET',url:'/api/v1/projects/'+other.id+path,headers});assert.equal(r.statusCode,404);assert(!r.body.includes('IX01 원문'));}
  const unchanged=async(c:ProjectCommand)=>{const before=await count(),domainBefore=await domainState(),r=await send(c);assert(r.statusCode>=400);same(await count(),before);same(await domainState(),domainBefore);};
  await unchanged({...structuredClone(planRequest),commandId:randomUUID(),controlGeneration:2});
  await unchanged({...structuredClone(planRequest),commandId:randomUUID(),payload:{...planRequest.payload,designRef:{...design.ref,contentHash:'f'.repeat(64)}}});
  const unconfirmed=await document('a6f30000-0000-4000-8000-000000000002','ST02','ST02.OUTPUT.AF02','IX01 미확정','# D12 미확정',false);
  const incompleteIndex=(await success(command('indexDesignDocument',{documentRef:unconfirmed.ref,items:[{localCode:'D12',title:'미확정',anchor:'line:1'}],screens:[{designLocalCode:'D12',screenCode:'UI01',documentRef:screen.ref,anchor:'line:1'}],reason:'미확정 원문도 합격으로 위장하지 않음'},unconfirmed.ref.id,unconfirmed.ref.version))).data;
  const incompleteDoc=await document('a6f30000-0000-4000-8000-000000000004','ST04','ST04.OUTPUT.AF04','IX01 미확정 계획','# UI01 IX01 UI01\n# FN01 IX01 FN01');
  const incompleteTasks=plan.tasks.map(t=>({...t,designRefs:[{kind:'DESIGN_ITEM',id:incompleteIndex.designItems[0].id,versionRef:unconfirmed.ref,localCode:'D12',anchor:'line:1'}],screenRefs:t.type==='SCREEN'?[{kind:'SCREEN_REGION',id:incompleteIndex.screenRegions[0].id,versionRef:screen.ref,localCode:'UI01',anchor:'line:1'}]:[]}));
  const incomplete=await success(command('saveWorkPlanDraft',{documentRef:incompleteDoc.ref,designRef:unconfirmed.ref,screenReviewRefs:[screen.reviewRef],tasks:incompleteTasks,reason:'미확정 설계의 issue 보관'}));assert(incomplete.data.workPlan.issues.some((i:{code:string})=>i.code==='DESIGN_NOT_CONFIRMED'));await unchanged(command('confirmWorkPlan',{versionRef:incomplete.data.ref,reviewRefs:[]},incomplete.data.ref.id,incomplete.data.ref.version));
  // 설계에 연결하지 않은 업무는 초안으로만 남고 확정되지 않는다.
  const unlinkedDoc=await document('a6f30000-0000-4000-8000-000000000004','ST04','ST04.OUTPUT.AF04','IX01 연결 없는 계획','# UI01 IX01 UI01\n# FN01 IX01 FN01');
  const unlinked=await success(command('saveWorkPlanDraft',{documentRef:unlinkedDoc.ref,designRef:design.ref,screenReviewRefs:[screen.reviewRef],tasks:plan.tasks.map(t=>t.taskCode==='FN01'?{...t,designRefs:[]}:t),reason:'연결 없는 업무 보관'}));
  assert(unlinked.data.workPlan.issues.some((i:{code:string})=>i.code==='DESIGN_LINK_MISSING'));await unchanged(command('confirmWorkPlan',{versionRef:unlinked.data.ref,reviewRefs:[]},unlinked.data.ref.id,unlinked.data.ref.version));
  const outsider=randomUUID(),outsiderPassword=randomBytes(32).toString('base64url');await pool.query("INSERT INTO anvil.users(id,login_name,normalized_login_name,display_name,status) VALUES($1,$2,$2,'IX01 비회원','ACTIVE')",[outsider,'ix01-other-'+outsider]);await pool.query('INSERT INTO anvil.password_credentials(user_id,argon2_phc,credential_generation) VALUES($1,$2,1)',[outsider,await hashPassword(outsiderPassword)]);const outsiderLogin=await access.login('ix01-other-'+outsider,outsiderPassword,'IX01 비회원','ix01-other');
  for(const path of ['/documents/'+design.ref.id+'/versions/'+design.ref.version,'/work-plans/'+plan.ref.id+'/versions/'+plan.ref.version,'/knowledge/'+knowledgeRef.id+'/versions/'+knowledgeRef.version,'/knowledge?query=IX01']){const denied=await app.inject({method:'GET',url:'/api/v1/projects/'+pid+path,headers:{host:'localhost:3830',cookie:'__Host-anvil.sid='+outsiderLogin.token}});assert.equal(denied.statusCode,404);assert(!denied.body.includes('IX01 결정 근거'));}
  // 제어권 회수는 인계 절차로만 생기므로 시험 도구가 그 상태를 만든다.
  await simulateControl(admin,pid,{revoked:true});await unchanged({...structuredClone(planRequest),commandId:randomUUID()});
  await admin.query("UPDATE anvil.auth_sessions SET idle_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[actor.authSession!.id]);const before=await count(),domainBefore=await domainState(),expired=await send({...structuredClone(planRequest),commandId:randomUUID()});assert.equal(expired.statusCode,401);same(await count(),before);same(await domainState(),domainBefore);
  for(const table of ['executions','execution_grants','writer_claims','execution_commands','delivery_outbox'])assert.equal((await admin.query('SELECT count(*)::int n FROM anvil.'+table)).rows[0].n,0);
 }catch(error){failed=true;failure=error;}finally{
  // 전부 호출한 뒤 각 정착을 관측한다. 미정착을 정리 완료로 간주하거나 강제 종료하지 않는다.
  const results=await Promise.allSettled([...owned].reverse().map(async resource=>{await resource.close();}));
  const cleanup=results.flatMap((result,index)=>result.status==='rejected'?[new Error('IX01_CLEANUP_UNCONFIRMED:'+owned[owned.length-1-index]!.name,{cause:result.reason})]:[]);
  if(cleanup.length)throw new AggregateError([...(failed?[failure]:[]),...cleanup],'IX01_EXECUTION_OR_CLEANUP_UNCONFIRMED');
  await rm(artifactRoot,{recursive:true,force:true});if(failed)throw failure;
 }
});
