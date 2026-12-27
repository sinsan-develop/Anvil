'use strict';
const path=require('node:path');
/** 설치 프로그램은 설치·업데이트·제거 때 앱을 이 신호와 함께 잠깐 실행한다. 신호는 첫 인수로만 온다. @param {readonly string[]} argv @returns {string|null} */
function installerEvent(argv){return /^--squirrel-(install|updated|uninstall|obsolete)$/.exec(argv[1]??'')?.[1]??null;}
/** @typedef {{once:(name:'error'|'close',listener:()=>void)=>unknown}} Child */
/** @param {{app:Pick<import('electron').App,'quit'|'requestSingleInstanceLock'>&{on:(name:'second-instance',listener:()=>void)=>unknown},argv:readonly string[],execPath:string,spawn:(file:string,args:string[],options:{windowsHide:boolean,stdio:'ignore'})=>Child,open:()=>Promise<{show:()=>void}>}} ports */
async function start({app,argv,execPath,spawn,open}){
 const event=installerEvent(argv);
 if(event){
  // 바로 가기를 만들지 못해도 설치·제거를 붙잡지 않는다.
  if(event!=='obsolete')await new Promise(resolve=>{const child=spawn(path.join(path.dirname(execPath),'..','Update.exe'),[event==='uninstall'?'--removeShortcut':'--createShortcut',path.basename(execPath)],{windowsHide:true,stdio:'ignore'});child.once('error',()=>resolve(null));child.once('close',()=>resolve(null));});
  app.quit();return;
 }
 if(!app.requestSingleInstanceLock()){app.quit();return;}
 /** @type {{show:()=>void}|null} */let shell=null;app.on('second-instance',()=>shell?.show());
 shell=await open();shell.show();
}
module.exports={installerEvent,start};
