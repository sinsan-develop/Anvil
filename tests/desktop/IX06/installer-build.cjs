'use strict';
// 시험용 Windows 계정에서 개발 설치 파일을 만든다. 저장소 사본의 도구를 그대로 쓰고 필요한 계획 파일만 만든다.
// 사용: node <사본>/tests/desktop/IX06/installer-build.cjs <새 결과 폴더> <git.exe>
// Git for Windows의 git.exe는 하드링크라 도구가 거절한다. 일반 파일로 복사한 것을 넘긴다.
const fs=require('node:fs');const path=require('node:path');const {createRequire}=require('node:module');const {execFileSync,spawnSync}=require('node:child_process');
const repoRoot=path.resolve(__dirname,'../../..'),desktop=path.join(repoRoot,'apps','desktop'),resourceRoot=process.argv[2],git=process.argv[3];
const make=require(path.join(desktop,'scripts','make-installer-development.cjs')),verify=require(path.join(desktop,'scripts','verify-installer-development.cjs')),sdk=require(path.join(desktop,'scripts','verify-sdk.cjs')),hardening=require(path.join(desktop,'scripts','verify-package-hardening.cjs'));
(async()=>{
 if(!resourceRoot||path.resolve(resourceRoot)!==resourceRoot)throw Error('결과 폴더의 절대 경로가 필요합니다.');
 const sha=file=>verify.digest(fs.readFileSync(file)),ports=make.nativePorts(),req=createRequire(path.join(desktop,'package.json'));
 await ports.verifyIsolation({repoRoot,resourceRoot});
 const entry=req.resolve('electron-winstaller'),root=path.dirname(path.dirname(entry)),inner=createRequire(entry);
 const tools={nuget:path.join(root,'vendor','nuget.exe'),squirrel:path.join(root,'vendor','Squirrel.exe'),'winstaller-template':path.join(root,'template.nuspectemplate'),'winstaller-loading-gif':path.join(root,'resources','install-spinner.gif'),'winstaller-package':path.join(root,'package.json'),'winstaller-entry':entry,'lodash-entry':inner.resolve('lodash'),'asar-entry':inner.resolve('@electron/asar')};
 for(const leaf of ['7z-x64.dll','7z-x64.exe','candle.exe','candle.exe.config','darice.cub','light.exe','light.exe.config','Microsoft.Deployment.Resources.dll','Microsoft.Deployment.WindowsInstaller.dll','rcedit.exe','Setup.exe','signtool.exe','Squirrel.com','StubExecutable.exe','template.wxs','wconsole.dll','winterop.dll','wix.dll','WixNetFxExtension.dll','WriteZipToSetup.exe'])tools['squirrel-vendor.'+leaf]=path.join(root,'vendor',leaf);
 const rows=[...(await hardening.hardeningRuntimeFiles(repoRoot)).map(f=>[f.label,f.path]),...Object.entries(tools)],seen=new Set(),toolFiles=[];
 for(const [label,file] of rows){if(seen.has(file.toLowerCase()))throw Error('같은 파일이 두 번 있습니다: '+label);seen.add(file.toLowerCase());toolFiles.push({path:file,sha256:sha(file),label});}
 const cliPackage=ports.resolveCli(),core=ports.resolveCore(cliPackage),cli=JSON.parse(fs.readFileSync(cliPackage,'utf8'));
 const sources=make.SOURCE_FILES.map(p=>({path:p,sha256:sha(path.join(repoRoot,...p.split('/')))})),sourceCommit=execFileSync(git,['rev-parse','HEAD'],{cwd:repoRoot,encoding:'utf8'}).trim();
 const now=Date.now(),startedAt=new Date(now).toISOString(),expiresAt=new Date(now+make.MAX_MS).toISOString(),owner=ports.identity();fs.mkdirSync(resourceRoot);
 fs.writeFileSync(path.join(resourceRoot,'owner.json'),JSON.stringify({schemaVersion:1,kind:'ANVIL_INSTALLER_DEVELOPMENT_OWNER_V1',root:resourceRoot,owner,sourceCommit,startedAt,expiresAt,sourceFingerprint:verify.digest(JSON.stringify(sources))}),{flag:'wx'});
 const plan={action:'make-development',repoRoot,resourceRoot,outputRoot:path.join(resourceRoot,'output'),tmpRoot:path.join(resourceRoot,'tmp'),sourceCommit,sources,owner,ownerHash:sha(path.join(resourceRoot,'owner.json')),startedAt,expiresAt,nodeHash:sha(make.NODE),gitTool:{path:git,sha256:sha(git),label:'git'},cliPackageHash:sha(cliPackage),cliEntryHash:sha(path.resolve(path.dirname(cliPackage),cli.bin['electron-forge'])),coreEntryHash:sha(core.entry),corePackageHash:sha(core.packagePath),lockHash:sha(path.join(desktop,'package-lock.json')),sdkZipHash:sdk.ZIP_HASH,toolFiles};
 const file=path.join(resourceRoot,'installer-development-plan.json');fs.writeFileSync(file,JSON.stringify(plan),{flag:'wx'});
 const r=spawnSync(make.NODE,[path.join(desktop,'scripts','make-installer-development.cjs'),'--make-development',file],{cwd:desktop,encoding:'utf8',windowsHide:true});
 if(r.status!==0){console.error(r.stdout.slice(0,2000),r.stderr.slice(0,2000));process.exitCode=1;return;}
 const manifest=path.join(resourceRoot,'installer-development-manifest.json');console.log(JSON.stringify({manifestSha256:sha(manifest),artifacts:JSON.parse(fs.readFileSync(manifest,'utf8')).artifacts}));
})().catch(error=>{console.error(error.message);process.exitCode=1;});
