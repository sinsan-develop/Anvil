'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const {start,installerEvent}=require('../../apps/desktop/src/installer-startup.cjs');
const exe='C:\\Users\\qa\\AppData\\Local\\Anvil\\app-0.1.0\\Anvil.exe';
function model({lock=true,update='close'}={}){const log=[],app=new EventEmitter();Object.assign(app,{quit:()=>log.push('quit'),exit:c=>log.push('exit '+c),requestSingleInstanceLock:()=>{log.push('lock');return lock;}});
 const spawn=(file,args,options)=>{log.push([file,args,options]);const child=new EventEmitter();setImmediate(()=>update==='error'?child.emit('error',Error('ENOENT')):child.emit('close',0));return child;};let opened=null;
 return{log,app,ports:argv=>({app,argv:[exe,...argv],execPath:exe,spawn,open:async()=>{log.push('open');return opened={shown:0,show(){this.shown++;}};}}),opened:()=>opened};}
test('설치와 업데이트는 바로 가기를 만들고, 제거는 지우고, 창을 열지 않고 끝난다',async()=>{
 for(const [event,flag] of [['install','--createShortcut'],['updated','--createShortcut'],['uninstall','--removeShortcut']]){const m=model();await start(m.ports(['--squirrel-'+event,'0.1.0']));
  assert.deepEqual(m.log,[['C:\\Users\\qa\\AppData\\Local\\Anvil\\Update.exe',[flag,'Anvil.exe'],{windowsHide:true,stdio:'ignore'}],'quit'],event);}
 const old=model();await start(old.ports(['--squirrel-obsolete','0.1.0']));assert.deepEqual(old.log,['quit']);
});
test('바로 가기를 만들지 못해도 설치를 붙잡지 않고 끝난다',async()=>{const m=model({update:'error'});await start(m.ports(['--squirrel-install','0.1.0']));assert.equal(m.log.at(-1),'quit');assert.equal(m.log.includes('open'),false);});
test('설치 신호는 첫 인수일 때만 알아듣고, 설치 뒤 첫 실행은 평소처럼 창을 연다',async()=>{
 assert.equal(installerEvent([exe,'https://example.test','--squirrel-uninstall']),null);assert.equal(installerEvent([exe,'--squirrel-unknown']),null);
 for(const argv of [[],['--squirrel-firstrun']]){const m=model();await start(m.ports(argv));assert.deepEqual(m.log,['lock','open']);assert.equal(m.opened().shown,1);}
});
test('이미 켜져 있으면 새 창 대신 먼저 켠 창을 다시 보인다',async()=>{
 const second=model({lock:false});await start(second.ports([]));assert.deepEqual(second.log,['lock','quit']);
 const first=model();const starting=start(first.ports([]));first.app.emit('second-instance');await starting;first.app.emit('second-instance');assert.equal(first.opened().shown,2);
});
