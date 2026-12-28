import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {connectorHelpers,helperCompileOptions,helperSourceSha256} from '../apps/connector/runtime/connector-helpers.ts';

/** 다른 PC에 놓을 프로그램. 서버가 설치 파일에 넣는다. */
export interface ConnectorBundle{schemaVersion:1;/** 서버의 실행 설정과 같아야 연결된다. */helperSourceSha256:string;version:string;files:Record<string,string>;install:string;uninstall:string}
const root=new URL('../',import.meta.url);

/** 연결 프로그램과 의존 코드를 파일 하나로 묶고 도우미 소스와 함께 JSON 하나에 담는다. */
export async function buildConnector(out:string):Promise<void>{
 const made=await build({configFile:false,root:fileURLToPath(root),logLevel:'warn',ssr:{noExternal:true},build:{ssr:'apps/connector/runtime/connector.ts',write:false,target:'node24',minify:false,rollupOptions:{output:{codeSplitting:false,entryFileNames:'connector.mjs'}}}});
 const output=!Array.isArray(made)&&'output'in made?made.output:[];if(output.length!==1||output[0]!.type!=='chunk')throw Error('CONNECTOR_BUNDLE_NOT_SINGLE');
 const files:Record<string,string>={'runtime/connector.mjs':output[0]!.code};
 for(const name of Object.keys(connectorHelpers))files[`native/${name}.cs`]=await readFile(new URL(`apps/connector/native/${name}.cs`,root),'utf8');
 const text=(path:string)=>readFile(new URL(path,root),'utf8');
 const bundle:ConnectorBundle={schemaVersion:1,version:JSON.parse(await text('package.json')).version,install:await text('apps/connector/setup/install.ps1'),uninstall:await text('apps/connector/setup/uninstall.ps1'),helperSourceSha256:helperSourceSha256(files['native/CodexRunHost.cs']!,helperCompileOptions('CodexRunHost')),files};
 await mkdir(dirname(out),{recursive:true});await writeFile(out,JSON.stringify(bundle));
}
if(import.meta.main)await buildConnector(fileURLToPath(new URL('apps/connector/dist/bundle.json',root)));
