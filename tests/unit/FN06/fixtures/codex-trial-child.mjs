// CodexTrialHost 시험용 합성 프로그램. 실제 Codex가 아니다.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const mode=process.argv[2],say=v=>process.stdout.write(JSON.stringify(v)+'\n');
const sleeper=(detached=false)=>spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true,detached});
if(mode==='burst'){
 let failed=0,started=0;const kids=[];
 for(let n=0;n<40;n++){let c;try{c=spawn('C:\\Windows\\System32\\ping.exe',['-n','30','127.0.0.1'],{stdio:'ignore',windowsHide:true});}catch{failed++;continue;}kids.push(c);await new Promise(ok=>{c.on('error',()=>{failed++;ok();});c.on('spawn',()=>{started++;ok();});});}
 say({started,failed});
}
// Node는 끝날 때 자기 하위 프로세스를 함께 끝내므로 분리해서 띄운다.
if(mode==='orphan'){const c=sleeper(true);c.on('spawn',()=>{say({child:c.pid});process.exit(0);});}
if(mode==='tree'){const c=sleeper();c.on('spawn',()=>say({self:process.pid,child:c.pid}));}
if(mode==='echo'){process.stderr.write('synthetic stderr\n');say({ready:true,args:process.argv.slice(3),token:process.env.ACCESS_TOKEN??null,cwd:process.cwd()});}
createInterface({input:process.stdin}).on('line',line=>say({echo:JSON.parse(line)})).on('close',()=>{if(mode==='echo')process.exit(0);});
