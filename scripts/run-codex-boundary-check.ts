import {appendFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkBoundary} from '../apps/connector/runtime/boundary-check.ts';
import {codexRuntime,findCodex} from '../apps/connector/runtime/codex-install.ts';
import {defaultHome,openHome} from '../apps/connector/runtime/connector-home.ts';

export {prepareBoundaryFolders,runBoundaryCheck,type BoundaryAgent} from '../apps/connector/runtime/boundary-check.ts';
/** C2 2단계의 확인을 근거를 남기며 실행한다. 승인받은 뒤에만 실행한다. */
async function main(){
 const args=process.argv.slice(2),option=(name:string,other:string)=>{const at=args.indexOf(name);return at<0?other:args[at+1]!;};
 if(process.platform!=='win32'||args[0]!=='실행')throw Error('사용법: node scripts/run-codex-boundary-check.ts 실행 [--home <폴더>] [--codex <실행 파일>] (Windows, 승인 뒤에만)');
 const home=await openHome(option('--home',defaultHome())),[found]=findCodex(option('--codex','')||undefined);if(!found)throw Error('CODEX_NOT_FOUND');const runtime=await codexRuntime(found,home.helpers.run.sourceSha256),root=join('D:\\tmp\\anvil-c2-boundary',new Date().toISOString().replace(/[:.]/g,'-'));
 const report=await checkBoundary(home,{executable:found.path,runtime,root,stateDirectory:home.runDirectory,codexRoot:home.codexRoot,record:v=>appendFileSync(join(root,'messages.jsonl'),JSON.stringify(v)+'\n')});
 writeFileSync(join(root,'report.json'),JSON.stringify({runtime,...report},null,1)+'\n');console.log(JSON.stringify(report,null,1));
 console.log(report.stop?'판정: 멈춤. C2를 진행하지 않고 보고해야 합니다.':report.outsideRead==='BLOCKED'?'판정: 통과. 토큰을 보관할 수 있습니다.':'판정: 폴더 밖 읽기가 막히지 않았습니다. 토큰을 보관하지 않습니다.');console.log('근거 폴더: '+root);if(report.stop)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main().catch((e:Error)=>{console.error('중단: '+e.message);process.exitCode=1;});
