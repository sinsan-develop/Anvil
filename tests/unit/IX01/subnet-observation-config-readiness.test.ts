import test from 'node:test';
import {windowsTest} from '../../support/windows-test.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync,execFileSync} from 'node:child_process';
import {readSubnetWindowsConfigDiagnosticResult} from '../../../scripts/qa-ix01-subnet-observation-windows-readiness-result.ts';
const base=new URL('../../../',import.meta.url);
const paths=['scripts/qa-ix01-subnet-observation-windows-readiness.ps1','scripts/qa-ix01-subnet-observation-alias-config.ps1','scripts/qa-ix01-subnet-observation-config-readiness.ps1'];
const historicHead='1b5232a7f83ab190b3ae7649196f198d0b7469aa';
const historicPins=['6847d094d436d246983a8ea353c0705541b4fd4c312f596ab78b5ff3efea8cc3','eb0b94496e2c28c8c0193c2904cf3477d07b9a18540a673b9739c7d446cdd488','5d2b8d4442b7a4b8c3f7c98baa0b1c114ba20178cde7c5a411572d79d3aef8cc'];
const diagnosticSourceHash='30ece222c2f5f194e8bd3de5f952b012c5fdcfddaca4fe3a42e9a5d6e448dbef';
const diagnosticBinding={attemptId:'11111111-1111-4111-8111-111111111111',approvalHash:'a'.repeat(64),planHash:'b'.repeat(64),sourceHash:diagnosticSourceHash,issuedAt:1800000000000,expiresAt:1800000060000};
function decodedWire(row:{wire:string},coverage:'BOTH_CONFIGS'|'PARTIAL'){
 const bytes=Buffer.from(row.wire,'base64'),before=Buffer.from(bytes);
 const decoded=readSubnetWindowsConfigDiagnosticResult(bytes,diagnosticBinding);
 assert.deepEqual(bytes,before);assert.equal(decoded.status,'COMPARISON_ONLY');
 if(decoded.status!=='COMPARISON_ONLY')throw new Error('DIAGNOSTIC_WIRE_REJECTED');
 assert.equal(decoded.readiness,'UNCONFIRMED');assert.equal(decoded.coverage,coverage);
 assert.equal(decoded.outputSha256,createHash('sha256').update(bytes).digest('hex'));
 return decoded;
}
function historicSource(path:string){
 const bytes=execFileSync('git',['cat-file','blob',`${historicHead}:${path}`],{cwd:base,windowsHide:true,maxBuffer:65536});
 assert.equal(createHash('sha256').update(bytes).digest('hex'),historicPins[paths.indexOf(path)]);return bytes;
}
const original=readFileSync(new URL('tests/unit/IX01/subnet-observation-windows-readiness.test.ts',base),'utf8');
const fixture=original.split('const fixture=String.raw`')[1]!.split('`;')[0]!;
function ram(body:string,historic=false){
 const source=paths.map(p=>historic?historicSource(p).toString('utf8'):readFileSync(new URL(p,base),'utf8')).join('\n')+(historic?'':'\n'+readFileSync(new URL('scripts/qa-ix01-subnet-observation-identity-path.ps1',base),'utf8'));
 const script=`$ErrorActionPreference='Stop'
$source=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(source).toString('base64')}'))
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count -ne 0){throw 'SOURCE_PARSE'}
if(@($ast.EndBlock.Statements | Where-Object {$_ -isnot [Management.Automation.Language.FunctionDefinitionAst]}).Count -ne 0){throw 'AUTO_ENTRY'}
. ([scriptblock]::Create($source))
${fixture}
$oldObserve=$ports.Observe;$oldOpen=$ports.Open;$scope=[Collections.Generic.List[string]]::new()
$ports.Observe={param($path,$dir,$leaf) if($path -cnotin @('C:\\Users\\cyhuh\\.ssh\\config','C:\\ProgramData\\ssh\\ssh_config') -or $dir -or $leaf){throw 'OUT_OF_SCOPE'};$scope.Add($path);&$oldObserve $path $dir $leaf}
$ports.Open={param($path) if($path -cnotin @('C:\\Users\\cyhuh\\.ssh\\config','C:\\ProgramData\\ssh\\ssh_config')){throw 'OUT_OF_SCOPE'};&$oldOpen $path}
${body}`;
 const r=spawnSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command','$s=[Console]::In.ReadToEnd(); & ([scriptblock]::Create($s))'],{input:script,encoding:'utf8',timeout:20000,maxBuffer:32768,windowsHide:true});
 assert.equal(r.error,undefined);assert.equal(r.status,0,`RAM PowerShell exit ${r.status}`);return JSON.parse(r.stdout.trim());
}
windowsTest('IX01 config readiness: 두 고정 config만 원 metadata/close·alias 결박, 4KiB 한 줄',()=>{
 const r=ram(String.raw`
$line=Invoke-Ix01ConfigReadiness $binding $ports
@{result=($line|ConvertFrom-Json -AsHashtable);wire=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line+[char]10));opens=$state.opens;closes=$state.closes;scopeCount=$scope.Count}|ConvertTo-Json -Depth 12 -Compress
`);
 assert.equal(r.result.code,'CONFIG_INSPECTION_COLLECTED');assert.equal(r.result.readiness,'UNCONFIRMED');assert.equal(r.result.alias.status,'ALIAS_SUBSET');assert.equal(r.result.alias.userKind,'NON_ROOT_LITERAL');
 assert.deepEqual(r.result.files.map((x:any)=>[x.role,x.state]),[['USER_CONFIG','PRESENT'],['SYSTEM_CONFIG','ABSENT']]);assert.equal(r.opens,1);assert.equal(r.closes,1);assert.equal(r.scopeCount,5);
 const wire=Buffer.from(r.wire,'base64');assert(wire.length<=4096);assert.equal(wire.at(-1),10);assert.equal(wire.toString('utf8').split('\n').length,2);assert(!JSON.stringify(r.result).includes('example.invalid'));assert(!JSON.stringify(r.result).includes('fixture'));assert(!JSON.stringify(r.result).includes('C:\\'));
 assert.equal(r.result.binding.attemptId,'11111111-1111-4111-8111-111111111111');
});
windowsTest('IX01 config readiness: 새 closure Windows/인용/tilde와 USER 불명 뒤 SYSTEM0',()=>{
 const rows=ram(String.raw`
$out=@();foreach($path in @('C:\PRIVATE\id','D:/PRIVATE/id','"C:\PRIVATE USER\id"','"C:/PRIVATE USER/id"','~/.ssh/id','"~/.ssh/PRIVATE KEY"','~/.ssh/%h',('C:/$'+'{HOME}/id'),'\\PRIVATE_SERVER\PRIVATE\id','PRIVATE/id','"C:\PRIVATE\ KEY"')){
 $data=[Text.Encoding]::UTF8.GetBytes('IdentityFile '+$path);$state.opens=0;$state.closes=0;$scope.Clear()
 $line=Invoke-Ix01ConfigReadiness $binding $ports
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:\ProgramData\ssh\ssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 rows.forEach((r:any,i:number)=>{assert.equal(r.result.code,i<6?'CONFIG_INSPECTION_COLLECTED':'UNKNOWN');assert.equal(r.opens,1);assert.equal(r.closes,1);if(i>=6){assert.equal(r.system,0);assert.equal(r.result.reason,'PATH_UNCONFIRMED');assert.deepEqual(r.result.diagnostic,{role:'USER_CONFIG',line:1});assert(!Object.hasOwn(r.result,'alias'));}});
 assert(!JSON.stringify(rows).includes('PRIVATE'));assert(!JSON.stringify(rows).includes('HOME'));
});
windowsTest('IX01 config readiness: 첫 파일 불명/시간/부분 읽기 뒤 system0·원 close1',()=>{
 const rows=ram(String.raw`
$out=@();foreach($mode in @('access','link','foreign-write','changed','deadline','open','read','close','step-time','include','short')){
 $state.mode=$mode;$state.wall=$binding.issuedAt;$state.mono=1L;$state.opens=0;$state.closes=0;$state.observes=0;$scope.Clear()
 $q=$ports.Clone();if($mode -eq 'include'){$data=[Text.Encoding]::UTF8.GetBytes('Include PRIVATE')};if($mode -eq 'short'){$q.Read={param($s,$b,$n) return 0}}
 $line=Invoke-Ix01ConfigReadiness $binding $q
 $out+=@{mode=$mode;result=($line|ConvertFrom-Json -AsHashtable);opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:ProgramDatasshssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 for(const r of rows){assert.equal(r.result.code,'UNKNOWN',r.mode);assert.equal(r.system,0,r.mode);assert(r.opens<=1);assert.equal(r.closes,r.opens-(r.mode==='open'?1:0));assert(!Object.hasOwn(r.result,'alias'));assert(!JSON.stringify(r.result).includes('PRIVATE'));if(r.mode==='include')assert.deepEqual(r.result.diagnostic,{role:'USER_CONFIG',line:1});}
});
windowsTest('IX01 config readiness: 두 PRESENT 첫 값 결합·system 행의 제한 진단',()=>{
 const rows=ram(String.raw`
$baseObserve=$ports.Observe;$baseOpen=$ports.Open
$ports.Observe={param($path,$dir,$leaf)
 $v=&$baseObserve $path $dir $leaf
 if($path -ceq 'C:\ProgramData\ssh\ssh_config'){$v.state='PRESENT';$v.owner='S-1-5-18';$v.rules=@(@{sid='S-1-5-18';allow=$true;rights=2032127L});$v.length=[long]$systemData.Length}
 return $v
}
$ports.Open={param($path) if($path -ceq 'C:\ProgramData\ssh\ssh_config'){$state.opens++;return [IO.MemoryStream]::new($systemData)};return &$baseOpen $path}
$out=@();foreach($setting in @('User root','IdentityFile ~/.ssh/second')){
 $systemData=[Text.Encoding]::UTF8.GetBytes($setting);$state.opens=0;$state.closes=0
 $line=Invoke-Ix01ConfigReadiness $binding $ports
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);opens=$state.opens;closes=$state.closes}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 assert.equal(rows[0].result.code,'CONFIG_INSPECTION_COLLECTED');assert.equal(rows[0].result.alias.userKind,'NON_ROOT_LITERAL');assert.equal(rows[0].result.files[1].state,'PRESENT');
 assert.equal(rows[1].result.code,'UNKNOWN');assert.equal(rows[1].result.reason,'IDENTITY_SET_UNCONFIRMED');assert.deepEqual(rows[1].result.diagnostic,{role:'SYSTEM_CONFIG',line:1});assert(!Object.hasOwn(rows[1].result,'alias'));
 for(const r of rows){assert.equal(r.opens,2);assert.equal(r.closes,2);assert(!JSON.stringify(r.result).includes('second'));}
});
windowsTest('IX01 config readiness: 잘못된 결박은 read0, 복사/close 지연 및 60초 초과는 후속0',()=>{
 const rows=ram(String.raw`
$out=@();foreach($mode in @('binding','window','mutate','close-late','short-window')){
 $state.wall=1800000000000L;$state.mono=1L;$state.opens=0;$state.closes=0;$state.observes=0;$scope.Clear()
 $q=$binding.Clone();$p=$ports.Clone();$state.original=$q;$originalClose=$ports.Close
 if($mode -eq 'binding'){$q.extra='PRIVATE'}
 if($mode -eq 'window'){$q.expiresAt++}
 if($mode -eq 'mutate'){$p.Owner={$state.original.planHash='f'*64;$state.original.expiresAt=1L;return $owner}}
 if($mode -eq 'close-late'){$p.Close={param($s) &$originalClose $s;$state.wall+=10001L;$state.mono+=10001L}}
 if($mode -eq 'short-window'){$q.expiresAt=$q.issuedAt+1;$p.Close={param($s) &$originalClose $s;$state.wall++;$state.mono++}}
 $line=Invoke-Ix01ConfigReadiness $q $p
 $out+=@{mode=$mode;result=($line|ConvertFrom-Json -AsHashtable);opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:ProgramDatasshssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 for(const r of rows){assert.equal(r.result.code,r.mode==='mutate'?'CONFIG_INSPECTION_COLLECTED':'UNKNOWN');assert.equal(r.closes,r.opens);if(r.mode==='mutate')assert.equal(r.result.binding.planHash,'b'.repeat(64));else assert.equal(r.system,0);if(['binding','window'].includes(r.mode))assert.equal(r.opens,0);}
});
test('IX01 config readiness source: 두 원 지문·함수 재사용·새 native/8역할 진입0',()=>{
 const hashes=paths.slice(0,2).map(p=>createHash('sha256').update(historicSource(p)).digest('hex'));
 assert.deepEqual(hashes,['6847d094d436d246983a8ea353c0705541b4fd4c312f596ab78b5ff3efea8cc3','eb0b94496e2c28c8c0193c2904cf3477d07b9a18540a673b9739c7d446cdd488']);
 assert.equal(createHash('sha256').update(historicSource(paths[0]!)).digest('hex'),historicPins[0]);
 assert.equal(createHash('sha256').update(readFileSync(new URL('scripts/qa-ix01-subnet-observation-identity-path.ps1',base))).digest('hex'),'5846a8d06aa7caa8453a792df52a37562d2c37f6befe932b3c608c399758e2bc');
 const s=readFileSync(new URL(paths[2]!,base),'utf8');assert(!/Invoke-Ix01WindowsReadiness|New-Ix01WindowsReadinessNativePorts|Get-Item|Get-Acl|Get-Content|Start-Process|File\]::Open/.test(s));
 for(const name of ['Test-Ix01ReadinessObservation','Get-Ix01ReadinessMetadataHash','Test-Ix01ReadinessBudget','Read-Ix01SubnetAliasConfig'])assert(s.includes(name));
});
windowsTest('IX01 config readiness plan: 고정 source3·빈 승인·본문 파싱만, 신규 원 Invoke1',()=>{
 const plan=readFileSync(new URL('docs/work_packages/IX01_WINDOWS_ALIAS_CONFIG_READ_EXECUTION_PLAN.md',base),'utf8');
 const command=plan.split('```powershell\n')[1]!.split('\n```')[0]!;
 for(const p of paths){const b=historicSource(p);assert(command.includes(p));assert(command.includes(createHash('sha256').update(b).digest('hex')));assert(command.includes(`bytes=${b.length}`));}
 assert(command.includes("$approvalId='';$approvalHash='';$planHash='';$attemptId='';$approvalIssuedAtMs='';$approvalDeadlineMs=''"));
 assert(!command.includes('.av3-data/av3-stage'));assert(!command.includes('C:\\Users\\cyhuh\\.codex'));
 const r=ram(`
$command=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(command).toString('base64')}'))
$t=$null;$e=$null;$a=[Management.Automation.Language.Parser]::ParseInput($command,[ref]$t,[ref]$e)
$calls=@($a.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -ceq 'Invoke-Ix01ConfigReadiness'},$true))
@{errors=$e.Count;calls=$calls.Count;opens=$state.opens;observes=$state.observes}|ConvertTo-Json -Compress
`);
 assert.deepEqual(r,{errors:0,calls:1,opens:0,observes:0});
});
windowsTest('IX01 config readiness historical: 소진 1b5232a7 원 closure의 tilde 성공/drive 거절 유지',()=>{
 const rows=ram(String.raw`
$out=@();foreach($path in @('~/.ssh/id','C:\PRIVATE\id')){
 $data=[Text.Encoding]::UTF8.GetBytes('IdentityFile '+$path);$state.opens=0;$state.closes=0;$scope.Clear()
 $line=Invoke-Ix01ConfigReadiness $binding $ports
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:\ProgramData\ssh\ssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`,true);
 assert.equal(rows[0].result.code,'CONFIG_INSPECTION_COLLECTED');assert.equal(rows[1].result.code,'UNKNOWN');assert.equal(rows[1].result.reason,'PATH_UNCONFIRMED');assert.equal(rows[1].system,0);
 for(const r of rows){assert.equal(r.opens,1);assert.equal(r.closes,1);}
});

const twoConfigFixture=String.raw`
$binding.sourceHash='30ece222c2f5f194e8bd3de5f952b012c5fdcfddaca4fe3a42e9a5d6e448dbef'
$baseObserve=$ports.Observe;$baseOpen=$ports.Open
$ports.Observe={param($path,$dir,$leaf)
 $v=&$baseObserve $path $dir $leaf
 if($path -ceq 'C:\ProgramData\ssh\ssh_config'){$v.state='PRESENT';$v.owner='S-1-5-18';$v.rules=@(@{sid='S-1-5-18';allow=$true;rights=2032127L});$v.length=[long]$systemData.Length}
 return $v
}
$ports.Open={param($path) if($path -ceq 'C:\ProgramData\ssh\ssh_config'){$state.opens++;return [IO.MemoryStream]::new($systemData)};return &$baseOpen $path}
`;
windowsTest('IX01 config diagnostic: 일반 미지원은 두 파일 각1회 결합, 기본 엄격 중단은 보존',()=>{
 const rows=ram(twoConfigFixture+String.raw`
$data=[Text.Encoding]::UTF8.GetBytes("Host WSL-server
PRIVATEUSER PRIVATE_VALUE
ServerAliveInterval 30")
$systemData=[Text.Encoding]::UTF8.GetBytes("Host other
PRIVATESYSTEM PRIVATE_VALUE
Host WSL-server
LogLevel ERROR")
$out=@();foreach($diagnostic in @($false,$true)){
 $state.opens=0;$state.closes=0;$scope.Clear()
 $line=Invoke-Ix01ConfigReadiness $binding $ports -DiagnosticOnly:$diagnostic
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);wire=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line+[char]10));opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:\ProgramData\ssh\ssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 assert.equal(rows[0].result.code,'UNKNOWN');assert.equal(rows[0].result.reason,'UNSUPPORTED_DIRECTIVE');assert.equal(rows[0].system,0);assert.equal(rows[0].opens,1);
 const r=rows[1];assert.equal(r.result.code,'UNKNOWN');assert.equal(r.result.readiness,'UNCONFIRMED');assert.equal(r.opens,2);assert.equal(r.closes,2);assert.equal(r.system,3);
 assert.deepEqual(r.result.alias.diagnostics,[{role:'USER_CONFIG',line:2,code:'UNSUPPORTED_DIRECTIVE',applicable:true},{role:'USER_CONFIG',line:3,code:'CARRIER_FIXED_SERVER_ALIVE_INTERVAL',applicable:true},{role:'SYSTEM_CONFIG',line:2,code:'UNSUPPORTED_DIRECTIVE',applicable:false},{role:'SYSTEM_CONFIG',line:4,code:'CARRIER_FIXED_LOG_LEVEL',applicable:true}]);
 assert.deepEqual(decodedWire(r,'BOTH_CONFIGS').diagnostics,r.result.alias.diagnostics);
 assert.equal(r.result.alias.additional,false);assert.equal(r.result.alias.status,'UNKNOWN');assert.deepEqual(r.result.files.map((f:any)=>f.text),['DIAGNOSTIC_ONLY','DIAGNOSTIC_ONLY']);
 const wire=Buffer.from(r.wire,'base64');assert(wire.length<=4096);assert.equal(wire.toString().split('\n').length,2);assert(!wire.toString().includes('PRIVATE'));assert(!wire.toString().includes('C:\\'));
});

windowsTest('IX01 config diagnostic: HARD stop까지 수거하고 USER 중단 뒤 SYSTEM0',()=>{
 const rows=ram(twoConfigFixture+String.raw`
$out=@();foreach($stop in @('Include PRIVATE_PATH','Match exec PRIVATE_COMMAND','ProxyCommand PRIVATE_COMMAND','IdentityFile PRIVATE_PATH')){
 $data=[Text.Encoding]::UTF8.GetBytes("Host WSL-server
PRIVATEFIRST PRIVATE_VALUE
"+$stop+"
PRIVATELATER PRIVATE_VALUE")
 $systemData=[Text.Encoding]::UTF8.GetBytes('PRIVATESYSTEM PRIVATE_VALUE');$state.opens=0;$state.closes=0;$scope.Clear()
 $line=Invoke-Ix01ConfigReadiness $binding $ports -DiagnosticOnly
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);wire=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line+[char]10));opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:\ProgramData\ssh\ssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 rows.forEach((r:any,i:number)=>{assert.deepEqual(decodedWire(r,'PARTIAL').stop,{code:r.result.reason,role:'USER_CONFIG',line:3});assert.equal(r.result.code,'UNKNOWN');assert.equal(r.result.readiness,'UNCONFIRMED');assert.equal(r.result.reason,['INCLUDE_UNCONFIRMED','MATCH_UNCONFIRMED','EFFECT_UNCONFIRMED','PATH_UNCONFIRMED'][i]);assert.equal(r.result.alias.role,'USER_CONFIG');assert.equal(r.result.alias.line,3);assert.equal(r.result.alias.diagnostics.length,1);assert.equal(r.opens,1);assert.equal(r.closes,1);assert.equal(r.system,0);});assert(!JSON.stringify(rows).includes('PRIVATE'));
});
windowsTest('IX01 config diagnostic: 전역16개/추가 여부, SYSTEM HARD와 carrier 분류는 권위0',()=>{
 const rows=ram(twoConfigFixture+String.raw`
$out=@();foreach($mode in @('bounded','hard','fixed')){
 $data=[Text.Encoding]::UTF8.GetBytes($(if($mode -eq 'fixed'){"ServerAliveInterval 15
ServerAliveCountMax 1
LogLevel ERROR"}else{(('PRIVATEKEY PRIVATE_VALUE'+[char]10)*18)}))
 $systemData=[Text.Encoding]::UTF8.GetBytes($(if($mode -eq 'hard'){'Include PRIVATE_PATH'}elseif($mode -eq 'fixed'){'# PRIVATE_COMMENT'}else{'PRIVATESYSTEM PRIVATE_VALUE'}))
 $state.opens=0;$state.closes=0;$scope.Clear()
 $line=Invoke-Ix01ConfigReadiness $binding $ports -DiagnosticOnly
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);wire=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line+[char]10));bytes=[Text.Encoding]::UTF8.GetByteCount($line)+1;opens=$state.opens;closes=$state.closes}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 rows.forEach((r:any,i:number)=>decodedWire(r,i===1?'PARTIAL':'BOTH_CONFIGS'));
 for(const r of rows){assert(r.bytes<=4096);assert.equal(r.opens,2);assert.equal(r.closes,2);assert.equal(r.result.readiness,'UNCONFIRMED');}
 assert.equal(rows[0].result.alias.diagnostics.length,16);assert.equal(rows[0].result.alias.additional,true);assert.equal(rows[0].result.code,'UNKNOWN');
 assert.equal(rows[1].result.alias.diagnostics.length,16);assert.equal(rows[1].result.alias.additional,true);assert.equal(rows[1].result.reason,'INCLUDE_UNCONFIRMED');assert.equal(rows[1].result.alias.role,'SYSTEM_CONFIG');assert.equal(rows[1].result.alias.line,1);
 assert.equal(rows[2].result.code,'CONFIG_DIAGNOSTIC_COLLECTED');assert.equal(rows[2].result.alias.status,'COMPARISON_ONLY');assert.equal(rows[2].result.alias.additional,false);assert.deepEqual(rows[2].result.alias.diagnostics.map((v:any)=>v.code),['CARRIER_FIXED_SERVER_ALIVE_INTERVAL','CARRIER_FIXED_SERVER_ALIVE_COUNT_MAX','CARRIER_FIXED_LOG_LEVEL']);assert(!JSON.stringify(rows).includes('PRIVATE'));
});
windowsTest('IX01 config diagnostic: 불명 metadata/기한/close 후 읽기0 및 원 바이트 소거',()=>{
 const rows=ram(String.raw`
$out=@();foreach($mode in @('access','changed','deadline','step-time','read','close')){
 $state.mode=$mode;$state.wall=$binding.issuedAt;$state.mono=1L;$state.opens=0;$state.closes=0;$state.observes=0;$scope.Clear()
 $data=[Text.Encoding]::UTF8.GetBytes('PRIVATEKEY PRIVATE_VALUE')
 $line=Invoke-Ix01ConfigReadiness $binding $ports -DiagnosticOnly
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);wire=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line+[char]10));opens=$state.opens;closes=$state.closes;system=@($scope|Where-Object {$_ -ceq 'C:\ProgramData\ssh\ssh_config'}).Count}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 for(const r of rows){assert.equal(r.result.code,'UNKNOWN');assert.equal(r.result.readiness,'UNCONFIRMED');assert.equal(r.system,0);assert.equal(r.closes,r.opens);assert(!Object.hasOwn(r.result,'alias'));}assert(!JSON.stringify(rows).includes('PRIVATE'));
 const erased=ram(twoConfigFixture+String.raw`
$data=[Text.Encoding]::UTF8.GetBytes('PRIVATEKEY PRIVATE_VALUE');$systemData=[Text.Encoding]::UTF8.GetBytes('PRIVATEOTHER PRIVATE_VALUE')
$parser=(Get-Command Read-Ix01SubnetAliasConfig).ScriptBlock;$seen=[Collections.Generic.List[object]]::new()
function Read-Ix01SubnetAliasConfig($UserBytes,$SystemBytes,[switch]$ClassifyIdentityPaths,[switch]$DiagnosticOnly){
 if($null -ne $UserBytes){$seen.Add($UserBytes)};if($null -ne $SystemBytes){$seen.Add($SystemBytes)}
 & $parser -UserBytes $UserBytes -SystemBytes $SystemBytes -ClassifyIdentityPaths:$ClassifyIdentityPaths -DiagnosticOnly:$DiagnosticOnly
}
$line=Invoke-Ix01ConfigReadiness $binding $ports -DiagnosticOnly
@{code=($line|ConvertFrom-Json).code;seen=$seen.Count;nonzero=@($seen|ForEach-Object {$_}|Where-Object {$_ -ne 0}).Count;opens=$state.opens;closes=$state.closes}|ConvertTo-Json -Compress
`);
 assert.deepEqual(erased,{code:'UNKNOWN',seen:3,nonzero:0,opens:2,closes:2});
});

windowsTest('IX01 config diagnostic: SYSTEM read/close·최종 기한 불명은 USER 부분 진단을 성공으로 승격하지 않는다',()=>{
 const rows=ram(twoConfigFixture+String.raw`
$data=[Text.Encoding]::UTF8.GetBytes('PRIVATEUSER PRIVATE_VALUE');$systemData=[Text.Encoding]::UTF8.GetBytes('PRIVATESYSTEM PRIVATE_VALUE')
$open=$ports.Open;$read=$ports.Read;$close=$ports.Close
$out=@();foreach($mode in @('system-read','system-close','final-deadline')){
 $state.wall=$binding.issuedAt;$state.mono=1L;$state.opens=0;$state.closes=0;$scope.Clear();$p=$ports.Clone();$box=@{stream=$null}
 $p.Open={param($path) $s=&$open $path;if($path -ceq 'C:\ProgramData\ssh\ssh_config'){$box.stream=$s};return $s}
 $p.Read={param($s,$b,$n) if($mode -eq 'system-read' -and [object]::ReferenceEquals($s,$box.stream)){throw 'PRIVATE_READ'};return &$read $s $b $n}
 $p.Close={param($s) &$close $s;if([object]::ReferenceEquals($s,$box.stream)){if($mode -eq 'system-close'){throw 'PRIVATE_CLOSE'};if($mode -eq 'final-deadline'){$state.wall+=60001L;$state.mono+=60001L}}}
 $line=Invoke-Ix01ConfigReadiness $binding $p -DiagnosticOnly
 $out+=@{result=($line|ConvertFrom-Json -AsHashtable);wire=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line+[char]10));opens=$state.opens;closes=$state.closes}
};ConvertTo-Json -InputObject $out -Depth 12 -Compress
`);
 rows.forEach((r:any,i:number)=>{assert.equal(decodedWire(r,'PARTIAL').reason,r.result.reason);assert.equal(r.result.code,'UNKNOWN');assert.equal(r.result.readiness,'UNCONFIRMED');assert.equal(r.result.reason,['READ_UNCONFIRMED','CLOSE_UNCONFIRMED','WINDOW_EXPIRED'][i]);assert.equal(r.result.alias.diagnostics.length,1);assert.equal(r.result.alias.diagnostics[0].role,'USER_CONFIG');assert.equal(r.opens,2);assert.equal(r.closes,2);});assert(!JSON.stringify(rows).includes('PRIVATE'));
});


windowsTest('IX01 conditional resumption: 부모 본문 exact 치환·4 pin·빈 승인·단회 진단 AST만 검산',()=>{
 const parent=readFileSync(new URL('docs/work_packages/IX01_WINDOWS_FINAL_READINESS_EXECUTION_PLAN.md',base),'utf8');
 assert.equal(createHash('sha256').update(parent).digest('hex'),'44ed1b9a16471e91c334530815db23ba27643adcb6d5360a77559b28772978d7');
 const document=readFileSync(new URL('docs/work_packages/IX01_CONDITIONAL_RESUMPTION_PLAN.md',base),'utf8');
 const command=document.split('```powershell\n')[1]!.split('```')[0]!;
 let expected=parent.split('```powershell\n')[1]!.split('```')[0]!;
 for(const [from,to] of [
  ['bytes=8309','bytes=10415'],
  ['d972a785a99cc8c883b15ab716b8d939241e5e5663f56d67d73581ff0c15e09b','d65f57c7d3b46ac813151bcfe8792492f35dde8a4a5afad59a5b396ed06bcdbb'],
  ['qa-ix01-subnet-observation-windows-final-readiness.ps1','qa-ix01-subnet-observation-config-readiness.ps1'],
  ['bytes=523','bytes=10009'],
  ['ad2254c843f97ff420eee2d35cf6968783f199694ee5b6404bdde69dd74cd3d8',diagnosticSourceHash],
  ['Invoke-Ix01WindowsFinalReadiness','Invoke-Ix01ConfigReadiness'],
  ['$candidate=Invoke-Ix01ConfigReadiness -Binding $binding -Ports $ports','$candidate=Invoke-Ix01ConfigReadiness -Binding $binding -Ports $ports -DiagnosticOnly'],
  ["'COMPARISON_ONLY'","'CONFIG_DIAGNOSTIC_COLLECTED'"],
 ] as const){assert(expected.includes(from));expected=expected.replaceAll(from,to);}
 assert.equal(command,expected);assert.equal(Buffer.byteLength(command),5460);assert(!command.includes('\r'));
 assert.equal(createHash('sha256').update(command).digest('hex'),'357f720a88251869b322cf2015ec9bff03b0142c51dda4472d18cf2ed1c1619e');
 assert(command.includes("$approvalId='';$approvalHash='';$planHash='';$attemptId='';$approvalIssuedAtMs='';$approvalDeadlineMs=''"));
 assert(command.indexOf("throw 'UNBOUND'")<command.indexOf('[IO.File]::Open'));
 const decoder=readFileSync(new URL('scripts/qa-ix01-subnet-observation-windows-readiness-result.ts',base));
 assert.equal(createHash('sha256').update(decoder).digest('hex'),'8214ac2a43116108b231de15b7a8116397d2dec72385123634460767533632c0');
 const pins=[...command.matchAll(/path='([^']+)';bytes=(\d+);hash='([a-f0-9]{64})'/g)];assert.equal(pins.length,4);
 for(const pin of pins){const bytes=readFileSync(new URL(pin[1]!,base));assert.equal(bytes.length,Number(pin[2]));assert.equal(createHash('sha256').update(bytes).digest('hex'),pin[3]);}
 const r=ram(`
$command=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(command).toString('base64')}'))
$t=$null;$e=$null;$a=[Management.Automation.Language.Parser]::ParseInput($command,[ref]$t,[ref]$e)
$calls=@($a.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -ceq 'Invoke-Ix01ConfigReadiness'},$true))
@{errors=$e.Count;calls=$calls.Count;diagnostic=@($calls[0].CommandElements|Where-Object {$_ -is [Management.Automation.Language.CommandParameterAst] -and $_.ParameterName -ceq 'DiagnosticOnly'}).Count;opens=$state.opens;observes=$state.observes}|ConvertTo-Json -Compress
`);
 assert.deepEqual(r,{errors:0,calls:1,diagnostic:1,opens:0,observes:0});
});
