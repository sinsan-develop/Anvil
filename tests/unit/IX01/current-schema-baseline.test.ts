import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {verifyCurrentSchemaLedger,verifyCurrentSchemaSources} from '../../integration/IX01/current-schema-baseline.ts';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const tsvPath='docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv';
const suffix=[
  '0075_user_common_setup_definitions','0076_native_first_receive','0077_registered_execution_preparation_options',
  '0078_start_execution_material_registration','0079_material_credential_namespace_binding','0080_node_decisions','0081_execution_start_origins','0082_fn09_origin_reuse_synthetic_start',
  '0083_normal_initial_execution','0084_normal_exchange_challenge','0085_normal_credential_exchange','0086_normal_request_challenge','0087_normal_command_pages','0088_normal_start_material_delivery','0089_normal_start_permit','0090_normal_observations','0091_normal_credential_reexchange','0092_native_preparation_ownership_return','0093_native_receive_authority_version','0094_native_host_storage_access','0095_native_worker_deployment','0096_normal_grant_revocation','0097_normal_instruction_dispatch','0098_normal_stop_target_page','0099_document_stage_output_item',
];
const outsideBaseline=[
  'db/migrations/0031_empty_project_methodology_application.sql.pending',
  // 0100과 0101은 FN03의 별도 132개 프로필에 포함된다.
  'db/migrations/0100_normal_send_permit_source.sql.pending',
  'db/migrations/0101_source_content_policy_management_origins.sql.pending',
  'db/migrations/0102_normal_understanding_responses.sql.pending',
  'db/migrations/0103_work_preparation_understanding_basis.sql.pending',
  'db/migrations/0104_normal_work_start_understanding.sql.pending',
  'db/migrations/0105_normal_start_preparation_admission.sql.pending',
  'db/migrations/0106_normal_start_preparation_peer_result.sql.pending',
  'db/migrations/0107_approval_notification_understanding_origin.sql.pending',
  'db/migrations/0108_approval_notification_backup_policy_origin.sql.pending',
  'db/migrations/0109_approval_notification_membership_origin.sql.pending',
  'db/migrations/0110_approval_notification_environment_origin.sql.pending',
  // 0111~0114는 이 기준선 이후 별도 업무(479fd577f, ee5e1acf7, c1cfc96af, b2a8bfdf1)가 추가한 미적용 SQL이다.
  'db/migrations/0111_normal_start_origin_parent.sql.pending',
  'db/migrations/0112_normal_work_start_origin_parent.sql.pending',
  'db/migrations/0113_normal_exchange_origin_parent.sql.pending',
  'db/migrations/0114_transfer_manifests.sql.pending',
  // 0115~0117은 0056·0063·0072·0073 함수의 별칭 충돌만 고치는 후속 SQL이다.
  'db/migrations/0115_understanding_complete_alias_fix.sql.pending',
  'db/migrations/0116_storage_complete_alias_fix.sql.pending',
  'db/migrations/0117_policy_and_source_link_alias_fix.sql.pending','db/migrations/0118_alias_conflict_resolution.sql.pending','db/migrations/0119_shared_trigger_field_fix.sql.pending','db/migrations/0120_common_setup_charge_changed_rows.sql.pending','db/migrations/0121_approval_target_lazy_native.sql.pending','db/migrations/0122_registered_definition_checks.sql.pending','db/migrations/0123_final_check_once_per_row.sql.pending','db/migrations/0124_app_role_guard_functions.sql.pending','db/migrations/0125_approval_check_privileges.sql.pending','db/migrations/0126_owner_control_takeover.sql.pending','db/migrations/0127_authorization_error_visibility.sql.pending','db/migrations/0128_native_boundary_baseline_ref.sql.pending','db/migrations/0129_writer_authority_access.sql.pending','db/migrations/0130_writer_connection_lasting.sql.pending','db/migrations/0131_control_takeover_without_writer.sql.pending','db/migrations/0132_writer_capacity_fast_check.sql.pending','db/migrations/0133_agent_missions.sql.pending','db/migrations/0134_agent_mission_control.sql.pending','db/migrations/0135_agent_mission_evidence.sql.pending','db/migrations/0136_agent_runs.sql.pending','db/migrations/0137_source_files.sql.pending','db/migrations/0138_mission_takeover.sql.pending','db/migrations/0139_user_handoff.sql.pending','db/migrations/0140_project_backup.sql.pending','db/migrations/0141_control_takeover_during_mission.sql.pending','db/migrations/0142_source_link_after_takeover.sql.pending','db/migrations/0143_storage_check_changed_records.sql.pending','db/migrations/0144_agent_mission_changes.sql.pending','db/migrations/0145_agent_mission_check.sql.pending','db/migrations/0146_assignment_plan_files.sql.pending',
];
const hash=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
const git=(args:string[],input?:string)=>execFileSync('git',args,{cwd:root,input,windowsHide:true,maxBuffer:16*1024*1024});
let fixture:ReturnType<typeof loadFixture>|undefined;
function loadFixture(){
  // Git이 추적하는 원시 바이트만 읽는다. 체크아웃의 CRLF 변환을 SQL 내용으로 받아들이지 않는다.
  const tsv=git(['cat-file','blob','HEAD:'+tsvPath]);
  assert.equal(hash(tsv),'0da3c8558445d7984731863d45261192a11c37337b93e3dd99941b00133745dd');
  const historical=tsv.toString('utf8').split('\n').slice(3,-1).map(line=>{
    const [path,id,checksum,size]=line.split('\t');
    return {path:path!,id:id!,checksum:checksum!,size:Number(size)};
  });
  assert.equal(historical.length,105);
  const refs=[...historical,...suffix.map(id=>({id,path:'db/migrations/'+id+'.sql.pending'}))];
  const batch=git(['cat-file','--batch'],refs.map(row=>'HEAD:'+row.path).join('\n')+'\n');
  let cursor=0;
  const files=refs.map(({id,path})=>{
    const end=batch.indexOf(0x0a,cursor);
    assert.ok(end>cursor);
    const line=/^[a-f0-9]{40,64} blob ([1-9][0-9]*)$/.exec(batch.subarray(cursor,end).toString('ascii'));
    assert.ok(line);
    const size=Number(line[1]),start=end+1;
    cursor=start+size;
    assert.equal(batch[cursor],0x0a);cursor++;
    return {id,path,bytes:batch.subarray(start,start+size)};
  });
  assert.equal(cursor,batch.length);
  const ledger=files.map(({id,bytes})=>({id,checksum:hash(bytes)}));
  return {tsv,files,ledger,historical};
}
const model=()=>fixture??=loadFixture();
const replaceAt=<T,U>(rows:readonly T[],index:number,value:U)=>rows.map((row,i)=>i===index?value:row);

test('IX01 적용 전 원장 없이 역사 Git 바이트 105개와 후속 25개의 정확한 순서를 검산한다',()=>{
  const {tsv,files,historical}=model();
  const before={tsv:hash(tsv),files:files.map(row=>({id:row.id,path:row.path,sha:hash(row.bytes)}))};
  const verified=verifyCurrentSchemaSources(tsv,files);
  assert.equal(verified.length,130);
  assert.deepEqual(verified.slice(0,105),historical.map(({id,path,checksum,size})=>({id,path,sha256:checksum,bytes:size})));
  assert.deepEqual(verified.slice(105).map(row=>row.id),suffix);
  assert.deepEqual(verified,files.map(({id,path,bytes})=>({id,path,sha256:hash(bytes),bytes:bytes.length})));
  assert.ok(Object.isFrozen(verified)&&verified.every(Object.isFrozen));
  assert.deepEqual({tsv:hash(tsv),files:files.map(row=>({id:row.id,path:row.path,sha:hash(row.bytes)}))},before);
});

test('IX01 적용 후 SQL 입력 없이 내부 정본에 원장 행을 집합으로 대조한다',()=>{
  const {tsv,ledger}=model(),inverted=[...ledger].reverse();
  const before={tsv:hash(tsv),ledger:structuredClone(inverted)};
  assert.equal(verifyCurrentSchemaLedger(tsv,inverted),true);
  assert.deepEqual({tsv:hash(tsv),ledger:inverted},before);
});

test('IX01 역사 TSV의 다른 해시 및 Windows CRLF 투영은 정본을 대신하지 못한다',()=>{
  const {tsv,files,ledger}=model(),changed=Buffer.from(tsv);
  changed[0]=changed[0]!^1;
  const crlf=Buffer.from(tsv.toString('utf8').replace(/\n/g,'\r\n'));
  assert.equal(hash(crlf),'ba2426c105adbf9d399693af90ec105c4cb4ac1d4b1f3c1b40c23a5ba8532c1c');
  for(const candidate of [changed,crlf,tsv.subarray(1)]){
    assert.throws(()=>verifyCurrentSchemaSources(candidate,files),{message:'IX01_HISTORICAL_SQL_BASELINE_INVALID'});
    assert.throws(()=>verifyCurrentSchemaLedger(candidate,ledger),{message:'IX01_HISTORICAL_SQL_BASELINE_INVALID'});
  }
});

test('IX01 SQL 누락·추가·재배열·중복·경로·원시 바이트 변경과 추가 필드를 거절한다',()=>{
  const {tsv,files}=model(),item=files[107]!,changed=Buffer.from(item.bytes),first=files[0]!;
  changed[0]=changed[0]!^1;
  const crlf=Buffer.from(item.bytes.toString('utf8').replace(/\n/g,'\r\n'));
  assert.notEqual(hash(crlf),hash(item.bytes));
  const reorder=[files[1]!,first,...files.slice(2)];
  for(const candidate of [files.slice(0,-1),[...files,first],reorder,replaceAt(files,1,first),
    replaceAt(files,107,{...item,path:item.path.replace('.pending','')}),
    replaceAt(files,107,{...item,bytes:changed}),replaceAt(files,107,{...item,bytes:crlf}),
    replaceAt(files,107,{...item,extra:true})]){
    assert.throws(()=>verifyCurrentSchemaSources(tsv,candidate),{message:'IX01_CURRENT_SQL_BASELINE_INVALID'});
  }
  const shared=new Uint8Array(new SharedArrayBuffer(item.bytes.length));shared.set(item.bytes);
  assert.throws(()=>verifyCurrentSchemaSources(tsv,replaceAt(files,107,{...item,bytes:shared})),{message:'IX01_CURRENT_SQL_BASELINE_INVALID'});
});

test('IX01 원장 누락·추가·중복·다른 ID·체크섬·추가 필드 또는 접근자 행을 거절한다',()=>{
  const {tsv,ledger}=model(),first=ledger[0]!;
  let getterReads=0;
  const accessor={id:first.id,get checksum(){getterReads++;return first.checksum;}};
  for(const candidate of [ledger.slice(0,-1),[...ledger,first],replaceAt(ledger,1,first),
    replaceAt(ledger,0,{...first,id:'unexpected_migration'}),
    replaceAt(ledger,0,{...first,checksum:'0'.repeat(64)}),
    replaceAt(ledger,0,{...first,extra:true}),replaceAt(ledger,0,accessor)]){
    assert.throws(()=>verifyCurrentSchemaLedger(tsv,candidate),{message:'IX01_CURRENT_LEDGER_PROJECTION_INVALID'});
  }
  assert.equal(getterReads,0);
});


test('IX01 역사 0082 Git 원문은 누락·중복·재배열·변조·CRLF를 허용하지 않는다',()=>{
 const {tsv,files,ledger}=model(),last=files[112]!;
 assert.equal(last.id,'0082_fn09_origin_reuse_synthetic_start');
 assert.equal(last.bytes.length,230277);
 assert.equal(hash(last.bytes),'3f32acd0f6f402e823bd3805b1948ae8f48d7ec98300e8dbdc2925923d49cfdf');
 const changed=Buffer.from(last.bytes);changed[changed.length-1]=changed[changed.length-1]!^1;
 for(const rows of [files.filter((_,index)=>index!==112),[...files,last],replaceAt(files,111,last),
  [...files.slice(0,111),last,files[111]!,...files.slice(113)],replaceAt(files,112,{...last,path:last.path+'.other'}),
  replaceAt(files,112,{...last,bytes:changed}),
  replaceAt(files,112,{...last,bytes:Buffer.from(last.bytes.toString('utf8').replace(/\n/g,'\r\n'))})]){
  assert.throws(()=>verifyCurrentSchemaSources(tsv,rows),{message:'IX01_CURRENT_SQL_BASELINE_INVALID'});
 }
 for(const rows of [ledger.filter((_,index)=>index!==112),[...ledger,ledger[112]!]]){
  assert.throws(()=>verifyCurrentSchemaLedger(tsv,rows),{message:'IX01_CURRENT_LEDGER_PROJECTION_INVALID'});
 }
});

test('IX01 신규 0083~0099의 각 Git 바이트·순서·전체ID와 130 원장만 수락한다',()=>{
 const {tsv,files,ledger}=model();
 assert.equal(files.length,130);assert.equal(new Set(files.map(row=>row.id)).size,130);
 assert.equal(files[129]!.id,'0099_document_stage_output_item');assert.equal(files[129]!.bytes.length,5420);
 assert.equal(hash(files[129]!.bytes),'6155f65510c1785e75af4ae155603ddbbd4f1631e39302236692c71ec152341c');
 const tracked=git(['ls-files','db/migrations']).toString('utf8').trim().split('\n');
 assert.deepEqual(tracked.filter(path=>!files.some(row=>row.path===path)),outsideBaseline);
 for(const path of outsideBaseline){
  const id=path.slice('db/migrations/'.length,-'.sql.pending'.length),bytes=git(['cat-file','blob','HEAD:'+path]);
  const source={id,path,bytes},entry={id,checksum:hash(bytes)};
  for(const candidate of [[...files,source],replaceAt(files,129,source)]){
   assert.throws(()=>verifyCurrentSchemaSources(tsv,candidate),{message:'IX01_CURRENT_SQL_BASELINE_INVALID'},path);
  }
  for(const candidate of [[...ledger,entry],replaceAt(ledger,129,entry)]){
   assert.throws(()=>verifyCurrentSchemaLedger(tsv,candidate),{message:'IX01_CURRENT_LEDGER_PROJECTION_INVALID'},path);
  }
 }
 for(let index=113;index<130;index++){
  const item=files[index]!,changed=Buffer.from(item.bytes);changed[changed.length-1]=changed[changed.length-1]!^1;
  const swapped=[...files];[swapped[index-1],swapped[index]]=[swapped[index]!,swapped[index-1]!];
  for(const candidate of [files.filter((_,i)=>i!==index),[...files,item],replaceAt(files,index,files[index-1]!),swapped,
   replaceAt(files,index,{...item,id:item.id.slice(0,4)}),replaceAt(files,index,{...item,bytes:changed}),
   replaceAt(files,index,{...item,bytes:Buffer.from(item.bytes.toString('utf8').replace(/\n/g,'\r\n'))})]){
   assert.throws(()=>verifyCurrentSchemaSources(tsv,candidate),{message:'IX01_CURRENT_SQL_BASELINE_INVALID'});
  }
  assert.throws(()=>verifyCurrentSchemaLedger(tsv,replaceAt(ledger,index,{...ledger[index]!,checksum:'0'.repeat(64)})),{message:'IX01_CURRENT_LEDGER_PROJECTION_INVALID'});
 }
 for(const count of [112,113,129])assert.throws(()=>verifyCurrentSchemaLedger(tsv,ledger.slice(0,count)),{message:'IX01_CURRENT_LEDGER_PROJECTION_INVALID'});
 assert.throws(()=>verifyCurrentSchemaLedger(tsv,[...ledger,ledger[129]!]),{message:'IX01_CURRENT_LEDGER_PROJECTION_INVALID'});
});
