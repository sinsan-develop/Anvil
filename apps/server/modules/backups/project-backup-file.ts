import {createHash} from 'node:crypto';
import {mkdir,open,type FileHandle} from 'node:fs/promises';
import path from 'node:path';
import {crc32,deflateRawSync,inflateRawSync} from 'node:zlib';
import {canonicalJson,parseJsonWithoutDuplicateKeys} from '../../../../contracts/canonical.ts';

/** 백업 파일(ZIP) 한 개의 형식. DB·로그인·Agent 없이도 이 파일만으로 만들고 검사하고 풀 수 있다. */
export interface BackupTable{name:string;rows:number;bytes:number;sha256:string}
export interface BackupFile{artifactId:string;bytes:number;sha256:string;mediaType:string}
export interface BackupLink{table:string;columns:string[];parent:string;parentColumns:string[]}
export interface BackupManifest{schemaVersion:1;kind:'ANVIL_PROJECT_BACKUP';backupId:string;projectId:string;projectName:string;createdAt:string;createdBy:string;databaseVersion:string;tables:BackupTable[];files:BackupFile[];links:BackupLink[];excluded:{name:string;reason:string}[];skippedFiles:{artifactId:string;reason:string}[]}
export interface BackupReport{manifest:BackupManifest;manifestHash:string;rows:number;checkedLinks:number;documents:{id:string;title:string;version:number;artifactId:string;readable:boolean}[]}
export class BackupFileError extends Error{readonly code:string;constructor(code:string){super(code);this.code=code;}}
const bad=(code:string):never=>{throw new BackupFileError(code);};
export const sha256=(v:Uint8Array)=>createHash('sha256').update(v).digest('hex');
export const backupLimits={fileBytes:20*1024*1024,rowBytes:256*1024*1024,totalBytes:2*1024*1024*1024,entries:60_000};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,table=/^[a-z][a-z0-9_]{0,62}$/,hex=/^[0-9a-f]{64}$/;
const tablePath=(n:string)=>`data/${n}.jsonl`,filePath=(id:string)=>`files/${id}`;

interface Entry{name:string;method:number;crc:number;packed:number;size:number;offset:number}
/** 받은 순서대로 한 항목씩 쓴다. 원본 파일을 한꺼번에 메모리에 올리지 않는다. */
export class BackupWriter{
 #file:FileHandle;#entries:Entry[]=[];#at=0;constructor(file:FileHandle){this.#file=file;}
 async #write(...parts:Uint8Array[]){for(const v of parts){await this.#file.writeFile(v);this.#at+=v.length;}}
 async add(name:string,body:Uint8Array,compress:boolean){
  const data=compress?deflateRawSync(body):body,label=Buffer.from(name),e:Entry={name,method:compress?8:0,crc:crc32(body),packed:data.length,size:body.length,offset:this.#at};
  if(this.#entries.length>=backupLimits.entries||this.#at+data.length>backupLimits.totalBytes)bad('BACKUP_TOO_LARGE');
  const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(0x0800,6);h.writeUInt16LE(e.method,8);h.writeUInt16LE(0x21,12);h.writeUInt32LE(e.crc,14);h.writeUInt32LE(e.packed,18);h.writeUInt32LE(e.size,22);h.writeUInt16LE(label.length,26);
  await this.#write(h,label,data);this.#entries.push(e);
 }
 async finish(){
  const start=this.#at;
  for(const e of this.#entries){const label=Buffer.from(e.name),h=Buffer.alloc(46);h.writeUInt32LE(0x02014b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(20,6);h.writeUInt16LE(0x0800,8);h.writeUInt16LE(e.method,10);h.writeUInt16LE(0x21,14);h.writeUInt32LE(e.crc,16);h.writeUInt32LE(e.packed,20);h.writeUInt32LE(e.size,24);h.writeUInt16LE(label.length,28);h.writeUInt32LE(e.offset,42);await this.#write(h,label);}
  const size=this.#at-start,end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(this.#entries.length,8);end.writeUInt16LE(this.#entries.length,10);end.writeUInt32LE(size,12);end.writeUInt32LE(start,16);await this.#write(end);await this.#file.sync();return this.#at;
 }
}
async function readAt(file:FileHandle,at:number,size:number){const b=Buffer.alloc(size);for(let n=0;n<size;){const {bytesRead}=await file.read(b,n,size-n,at+n);if(!bytesRead)bad('BACKUP_FILE_DAMAGED');n+=bytesRead;}return b;}
/** 이 형식으로 쓴 파일만 읽는다. 자리·이름·크기가 하나라도 어긋나면 손상으로 본다. */
async function entriesOf(file:FileHandle){
 const total=(await file.stat()).size;if(total<22||total>backupLimits.totalBytes+64*1024*1024)bad('BACKUP_FILE_DAMAGED');
 const end=await readAt(file,total-22,22),count=end.readUInt16LE(10),size=end.readUInt32LE(12),start=end.readUInt32LE(16);if(end.readUInt32LE(0)!==0x06054b50||start+size!==total-22)bad('BACKUP_FILE_DAMAGED');
 const dir=await readAt(file,start,size),found=new Map<string,Entry>();let at=0,next=0;
 for(let i=0;i<count;i++){
  if(at+46>size||dir.readUInt32LE(at)!==0x02014b50)bad('BACKUP_FILE_DAMAGED');const n=dir.readUInt16LE(at+28),e:Entry={name:dir.toString('utf8',at+46,at+46+n),method:dir.readUInt16LE(at+10),crc:dir.readUInt32LE(at+16),packed:dir.readUInt32LE(at+20),size:dir.readUInt32LE(at+24),offset:dir.readUInt32LE(at+42)};
  if(found.has(e.name)||e.offset!==next||![0,8].includes(e.method))bad('BACKUP_FILE_DAMAGED');found.set(e.name,e);next=e.offset+30+n+e.packed;at+=46+n;
 }
 if(at!==size||next!==start)bad('BACKUP_FILE_DAMAGED');return found;
}
async function contentOf(file:FileHandle,e:Entry,limit:number){
 if(e.size>limit||e.packed>limit)bad('BACKUP_FILE_DAMAGED');const head=await readAt(file,e.offset,30),n=head.readUInt16LE(26);if(head.readUInt32LE(0)!==0x04034b50||n!==Buffer.byteLength(e.name))bad('BACKUP_FILE_DAMAGED');
 const packed=await readAt(file,e.offset+30+n,e.packed);let body:Buffer;try{body=e.method===8?inflateRawSync(packed,{maxOutputLength:Math.max(1,e.size)}):packed;}catch{return bad('BACKUP_FILE_DAMAGED');}
 if(body.length!==e.size||crc32(body)!==e.crc)bad('BACKUP_FILE_DAMAGED');return body;
}
function manifestOf(bytes:Buffer):BackupManifest{
 let m:any;try{m=parseJsonWithoutDuplicateKeys(bytes.toString('utf8'));if(canonicalJson(m)!==bytes.toString('utf8'))throw Error();}catch{return bad('BACKUP_MANIFEST_INVALID');}
 const names=(v:unknown)=>Array.isArray(v)&&v.length>0&&v.every(x=>typeof x==='string'&&table.test(x)),size=(v:unknown,max:number)=>Number.isSafeInteger(v)&&(v as number)>=0&&(v as number)<=max;
 if(m?.schemaVersion!==1||m.kind!=='ANVIL_PROJECT_BACKUP'||![m.backupId,m.projectId,m.createdBy].every(v=>uuid.test(v))||typeof m.projectName!=='string'||typeof m.createdAt!=='string'||typeof m.databaseVersion!=='string'||![m.tables,m.files,m.links,m.excluded,m.skippedFiles].every(Array.isArray)
  ||!m.tables.every((t:any)=>table.test(t?.name)&&size(t.rows,Number.MAX_SAFE_INTEGER)&&size(t.bytes,backupLimits.rowBytes)&&hex.test(t.sha256))||!m.files.every((f:any)=>uuid.test(f?.artifactId)&&size(f.bytes,backupLimits.fileBytes)&&hex.test(f.sha256)&&typeof f.mediaType==='string')
  ||!m.links.every((l:any)=>table.test(l?.table)&&table.test(l.parent)&&names(l.columns)&&names(l.parentColumns)&&l.columns.length===l.parentColumns.length)||!m.skippedFiles.every((f:any)=>uuid.test(f?.artifactId)&&typeof f.reason==='string')||!m.excluded.every((x:any)=>typeof x?.name==='string'&&typeof x.reason==='string'))bad('BACKUP_MANIFEST_INVALID');
 return m;
}
const safeName=(v:string)=>v.normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*]/g,'_').replace(/[. ]+$/,'').slice(0,80)||'문서';
/**
 * 백업 하나를 끝까지 검사한다. folder를 주면 비어 있는 새 폴더에 풀고, 푼 파일을 다시 읽어 같은 검사를 한다.
 * 지금 쓰는 프로젝트에는 아무것도 적용하지 않고, Agent·권한·로그인도 되살리지 않는다.
 */
export async function checkBackup(file:FileHandle,options:{expectedManifestHash?:string;folder?:string;visit?:(table:string,lines:string[])=>void}={}):Promise<BackupReport>{
 const entries=await entriesOf(file),me=entries.get('manifest.json')??bad('BACKUP_MANIFEST_MISSING'),manifestBytes=await contentOf(file,me,64*1024*1024),manifestHash=sha256(manifestBytes);
 if(options.expectedManifestHash&&manifestHash!==options.expectedManifestHash)bad('BACKUP_MANIFEST_CHANGED');const manifest=manifestOf(manifestBytes);
 const expected=new Set(['manifest.json',...manifest.tables.map(t=>tablePath(t.name)),...manifest.files.map(f=>filePath(f.artifactId))]);if(expected.size!==1+manifest.tables.length+manifest.files.length)bad('BACKUP_MANIFEST_INVALID');
 for(const name of expected)if(!entries.has(name))bad(name.startsWith('files/')?'BACKUP_ORIGINAL_MISSING':'BACKUP_TABLE_MISSING');if(entries.size!==expected.size)bad('BACKUP_UNLISTED_ENTRY');
 const root=options.folder;if(root){if(!path.isAbsolute(root))bad('BACKUP_FOLDER_INVALID');try{await mkdir(root,{mode:0o700});}catch{bad('BACKUP_FOLDER_EXISTS');}for(const d of ['data','files','문서'])await mkdir(path.join(root,d),{mode:0o700});}
 const put=async(name:string,body:Buffer)=>{if(!root)return body;const f=await open(path.join(root,...name.split('/')),'wx+',0o600);try{await f.writeFile(body);await f.sync();return await readAt(f,0,body.length);}finally{await f.close();}};
 await put('manifest.json',manifestBytes);
 const rows=new Map<string,any[]>();let count=0;
 for(const t of manifest.tables){
  const body=await put(tablePath(t.name),await contentOf(file,entries.get(tablePath(t.name))!,backupLimits.rowBytes));if(body.length!==t.bytes||sha256(body)!==t.sha256)bad('BACKUP_TABLE_CHANGED');
  const lines=t.bytes?body.toString('utf8').split('\n'):[];if(lines.length!==t.rows)bad('BACKUP_TABLE_CHANGED');options.visit?.(t.name,lines);let parsed:any[]=[];try{parsed=lines.map(v=>JSON.parse(v));}catch{bad('BACKUP_TABLE_CHANGED');}
  if(parsed.some(r=>Object.hasOwn(r,'project_id')&&r.project_id!==null&&r.project_id!==manifest.projectId))bad('BACKUP_OTHER_PROJECT');rows.set(t.name,parsed);count+=t.rows;
 }
 const listed=new Map(manifest.files.map(f=>[f.artifactId,f])),skipped=new Set(manifest.skippedFiles.map(f=>f.artifactId)),stored=new Map<string,any>((rows.get('artifacts')??[]).map(r=>[r.id,r]));
 for(const id of stored.keys())if(!listed.has(id)&&!skipped.has(id))bad('BACKUP_ORIGINAL_MISSING');
 for(const f of manifest.files){const r=stored.get(f.artifactId);if(!r||r.content_hash!==f.sha256||Number(r.bytes)!==f.bytes)bad('BACKUP_ORIGINAL_CHANGED');const body=await put(filePath(f.artifactId),await contentOf(file,entries.get(filePath(f.artifactId))!,backupLimits.fileBytes));if(body.length!==f.bytes||sha256(body)!==f.sha256)bad('BACKUP_ORIGINAL_CHANGED');}
 // 만들 때 DB에 있던 참조를 그대로 다시 맞춰 본다. 백업에 넣지 않은 표를 가리키는 참조는 manifest의 links에 없다.
 let checkedLinks=0;for(const l of manifest.links){const parent=rows.get(l.parent),child=rows.get(l.table);if(!parent||!child)bad('BACKUP_MANIFEST_INVALID');const keys=new Set(parent!.map(r=>JSON.stringify(l.parentColumns.map(k=>r[k]))));for(const r of child!){const v=l.columns.map(k=>r[k]);if(v.some(x=>x===null||x===undefined))continue;if(!keys.has(JSON.stringify(v)))bad('BACKUP_LINK_BROKEN');checkedLinks++;}}
 const documents:BackupReport['documents']=[];
 for(const v of rows.get('document_versions')??[]){
  const formRef={id:v.form_definition_id,version:v.form_version,contentHash:v.form_hash};if(sha256(Buffer.from(canonicalJson({title:v.title,formRef,stageNodeRef:v.stage_ref_json,content:v.content_json})))!==v.content_hash)bad('BACKUP_DOCUMENT_CHANGED');
  const body=listed.get(v.body_artifact_id);documents.push({id:v.document_id,title:v.title,version:v.version,artifactId:v.body_artifact_id,readable:!!body});
 }
 documents.sort((a,b)=>a.title.localeCompare(b.title,'ko')||a.id.localeCompare(b.id)||a.version-b.version);
 if(root)for(const d of documents){const f=listed.get(d.artifactId);if(f&&/^text\//.test(f.mediaType))await put(`문서/${safeName(d.title)}-${d.version}판-${d.id.slice(0,8)}.md`,await contentOf(file,entries.get(filePath(d.artifactId))!,backupLimits.fileBytes));}
 return{manifest,manifestHash,rows:count,checkedLinks,documents};
}
