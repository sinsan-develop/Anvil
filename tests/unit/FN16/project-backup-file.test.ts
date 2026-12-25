import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,open,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {canonicalJson} from '../../../contracts/canonical.ts';
import {BackupWriter,checkBackup} from '../../../apps/server/modules/backups/project-backup-file.ts';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,sha=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex'),project=id(1),original=Buffer.from('# 요구사항\n\n원문\n');
const formRef={id:id(7),version:1,contentHash:'a'.repeat(64)},content={body:{artifactId:id(3)}},title='요구/사항';
const documentVersion={project_id:project,document_id:id(2),version:1,title,form_definition_id:formRef.id,form_version:1,form_hash:formRef.contentHash,stage_ref_json:null,body_artifact_id:id(3),content_json:content,content_hash:sha(canonicalJson({title,formRef,stageNodeRef:null,content}))};
type Parts={manifest:any;entries:[string,Uint8Array][]};
/** 고칠 곳만 바꾼 백업 파일을 실제 형식으로 만들어 검사한다. */
async function check(change:(p:Parts)=>void=()=>{},damage?:(b:Buffer)=>Buffer,folder=false){
 const rows:Record<string,any[]>={artifacts:[{id:id(3),project_id:project,bytes:original.length,content_hash:sha(original),state:'READY'}],documents:[{id:id(2),project_id:project}],document_versions:[documentVersion]};
 const entries:[string,Uint8Array][]=Object.entries(rows).map(([name,all])=>[`data/${name}.jsonl`,Buffer.from(all.map(r=>JSON.stringify(r)).join('\n'))]);
 const manifest:any={schemaVersion:1,kind:'ANVIL_PROJECT_BACKUP',backupId:id(9),projectId:project,projectName:'시험',createdAt:'2026-12-25T00:00:00.000Z',createdBy:id(8),databaseVersion:'0140',tables:entries.map(([name,body])=>({name:name.slice(5,-6),rows:1,bytes:body.length,sha256:sha(body)})),files:[{artifactId:id(3),bytes:original.length,sha256:sha(original),mediaType:'text/markdown'}],links:[{table:'document_versions',columns:['project_id','document_id'],parent:'documents',parentColumns:['project_id','id']}],excluded:[],skippedFiles:[]};
 entries.push([`files/${id(3)}`,original]);const parts={manifest,entries};change(parts);
 const root=await mkdtemp(join(tmpdir(),'anvil-backup-'));
 try{
  const zip=join(root,'b.zip');let file=await open(zip,'wx+');const w=new BackupWriter(file);for(const [name,body] of parts.entries)await w.add(name,body,true);await w.add('manifest.json',Buffer.from(canonicalJson(manifest)),false);await w.finish();await file.close();
  if(damage){const b=damage(await readFile(zip));file=await open(zip,'w');await file.writeFile(b);await file.close();}
  file=await open(zip,'r');try{const out=join(root,'out'),report=await checkBackup(file,folder?{folder:out}:{});return{report,text:folder?await readFile(join(out,'문서',(await readdir(join(out,'문서')))[0]!),'utf8'):null,names:folder?await readdir(join(out,'문서')):[]};}finally{await file.close();}
 }finally{await rm(root,{recursive:true,force:true});}
}
const table=(p:Parts,name:string,edit:(row:any)=>void)=>{const e=p.entries.find(v=>v[0]===`data/${name}.jsonl`)!,row=JSON.parse(Buffer.from(e[1]).toString());edit(row);e[1]=Buffer.from(JSON.stringify(row));Object.assign(p.manifest.tables.find((t:any)=>t.name===name),{bytes:e[1].length,sha256:sha(e[1])});};
const rejected=(code:string)=>(e:any)=>e.code===code;

test('온전한 백업은 새 폴더에 풀리고 문서 원문을 바로 읽을 수 있다',async()=>{const r=await check(undefined,undefined,true);assert.deepEqual([r.report.rows,r.report.checkedLinks,r.report.documents.length],[3,1,1]);assert.equal(r.text,original.toString());assert.match(r.names[0]!,/^요구_사항-1판-/);});
test('원본이 빠지면 거절한다',async()=>{await assert.rejects(check(p=>{p.entries=p.entries.filter(e=>!e[0].startsWith('files/'));}),rejected('BACKUP_ORIGINAL_MISSING'));await assert.rejects(check(p=>{p.entries=p.entries.filter(e=>!e[0].startsWith('files/'));p.manifest.files=[];}),rejected('BACKUP_ORIGINAL_MISSING'));});
test('바뀐 기록·원본·목록 밖 파일을 거절한다',async()=>{
 await assert.rejects(check(p=>{p.entries[1]![1]=Buffer.from('{}');}),rejected('BACKUP_TABLE_CHANGED'));
 await assert.rejects(check(p=>{p.entries.at(-1)![1]=Buffer.from('다른 원문');}),rejected('BACKUP_ORIGINAL_CHANGED'));
 await assert.rejects(check(p=>{p.entries.push(['../밖.txt',Buffer.from('x')]);}),rejected('BACKUP_UNLISTED_ENTRY'));
 await assert.rejects(check(p=>{p.manifest.tables.push({name:'../x',rows:0,bytes:0,sha256:sha('')});}),rejected('BACKUP_MANIFEST_INVALID'));
 await assert.rejects(check(undefined,b=>b.subarray(0,b.length-40)),rejected('BACKUP_FILE_DAMAGED'));
});
test('목록과 해시를 함께 고쳐도 끊어진 연결과 바뀐 문서 판, 다른 프로젝트 기록을 거절한다',async()=>{
 await assert.rejects(check(p=>table(p,'documents',r=>{r.id=id(5);})),rejected('BACKUP_LINK_BROKEN'));
 await assert.rejects(check(p=>table(p,'document_versions',r=>{r.title='고친 제목';})),rejected('BACKUP_DOCUMENT_CHANGED'));
 await assert.rejects(check(p=>table(p,'documents',r=>{r.project_id=id(6);})),rejected('BACKUP_OTHER_PROJECT'));
});
