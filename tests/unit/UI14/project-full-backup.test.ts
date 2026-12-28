import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {changeSummary,createBackup,prepareBackup,readBackups} from '../../../apps/web/src/features/backups/full-backup-api.ts';

const compiler=await createServer({configFile:fileURLToPath(new URL('../../../apps/web/vite.config.ts',import.meta.url)),configLoader:'runner',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},logLevel:'silent'});after(async()=>{await compiler.close();});
const {ProjectFullBackupPanel,BackupItemView}=await compiler.ssrLoadModule('/src/features/backups/ProjectFullBackupPanel.tsx');
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,session={user:{id:id(1),displayName:'나'},clientId:id(3),csrfToken:'a'.repeat(43)} as any,pid=id(9);
const item={ref:{id:id(5),version:1,contentHash:'b'.repeat(64)},createdAt:'2026-12-25T01:00:00.000Z',bytes:2_500_000,rows:120,files:4,documents:3,skippedFiles:0,checkedLinks:77,available:true};
const answer=(command:any,over:any={})=>Response.json({commandId:command.commandId,projectId:pid,status:'APPLIED',data:{ref:item.ref,status:'BACKUP_VERIFIED'},...over});

test('열기만 하면 아무것도 보내지 않고, 만들기 전에 비밀번호를 받는다',()=>{
 const html=renderToStaticMarkup(createElement(ProjectFullBackupPanel,{client:new Proxy({},{get(){throw Error('확인 전 요청 금지');}}),session,projectId:pid,onSession(){},onAuthenticationLost(){}}));
 assert.match(html,/전체 백업/);assert.match(html,/type="password"/);assert.match(html,/<button disabled=""[^>]*>백업 만들기/);assert.match(renderToStaticMarkup(createElement(ProjectFullBackupPanel,{client:{},session,projectId:null})),/프로젝트를 선택/);
});
test('파일이 없는 백업은 성공으로 보이지 않고 내려받기도 없다',()=>{
 const show=(v:any)=>renderToStaticMarkup(createElement(BackupItemView,{item:{...item,...v},projectId:pid,busy:false,onCheck(){}}));
 assert.match(show({}),/href="\/api\/v1\/projects\/[^"]+\/full-backups\/[^"]+\/file"/);assert.match(show({}),/2\.4MB/);assert.match(show({available:false}),/파일을 찾을 수 없습니다/);assert.doesNotMatch(show({available:false}),/내려받기/);assert.match(show({skippedFiles:2}),/원본 2개는 넣지 않았습니다/);
});
test('답을 받지 못하면 같은 명령으로 다시 보내고, 형식이 다른 성공은 믿지 않는다',async()=>{
 const sent:any[]=[];let lost=true;const client=new ApiClient(async(_u:any,init:any)=>{const c=JSON.parse(init.body);sent.push(c);if(lost){lost=false;throw Error('끊김');}return answer(c);});
 const command=prepareBackup(pid,session,4);await assert.rejects(createBackup(client,session,command),(e:any)=>e.code==='CONNECTION_LOST');assert.deepEqual(await createBackup(client,session,command),item.ref);assert.deepEqual(sent[0],sent[1]);assert.equal(sent[0].operation,'createProjectBackup');
 await assert.rejects(createBackup(new ApiClient(async(_u:any,init:any)=>answer(JSON.parse(init.body),{data:{ref:item.ref,status:'STORED'}})),session,command),(e:any)=>e.code==='RESPONSE_INVALID');
 await assert.rejects(readBackups(new ApiClient(async()=>Response.json({projectId:id(8),configured:true,items:[item]})),pid),(e:any)=>e.code==='RESPONSE_INVALID');
});
test('백업 뒤 달라진 것은 사람이 아는 묶음으로 알리고 자동으로 쌓이는 기록은 세지 않는다',()=>{
 assert.deepEqual(changeSummary([{table:'document_versions',added:1,gone:0},{table:'documents',added:1,gone:1},{table:'agent_missions',added:2,gone:0},{table:'commands',added:9,gone:0},{table:'audit_events',added:9,gone:0}]),['문서','임무']);
});
