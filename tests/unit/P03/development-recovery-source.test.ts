import assert from 'node:assert/strict';
import {existsSync,lstatSync,mkdirSync,readFileSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';

function r0PowerShell(body:string){
 const load=`$ErrorActionPreference='Stop';$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$t,[ref]$e);if($e.Count){throw 'PS_PARSE_FAILED'};foreach($f in $ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -like '*DevelopmentRecoveryR0*'},$true)){. ([scriptblock]::Create($f.Extent.Text))};`;
 return JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',load+body],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
}

test('R1 role-3 metadata parser accepts only the exact embedded resource in a managed AMD64 DLL',{skip:process.platform!=='win32'},()=>{
 const command=`$ErrorActionPreference='Stop';$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'PS_PARSE_FAILED'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Assert-DevelopmentRecoveryQaRole3Metadata'},$true)
if(!$fn){throw 'ROLE3_READER_MISSING'}
. ([scriptblock]::Create($fn.Extent.Text))
$commit='a'*40
function New-Image([int]$Role=3,[string]$Revision=$commit,[int]$DeclaredLength=41,[int]$Rows=1,[switch]$Linked,[uint32]$Offset=0,[switch]$X86,[switch]$ShortBody){
 $m=[Reflection.Metadata.Ecma335.MetadataBuilder]::new();$name=$m.GetOrAddString('memory-fixture')
 $nilString=[Reflection.Metadata.StringHandle]::new();$nilGuid=[Reflection.Metadata.GuidHandle]::new();$nilBlob=[Reflection.Metadata.BlobHandle]::new()
 $null=$m.AddModule(0,$name,$m.GetOrAddGuid([guid]::NewGuid()),$nilGuid,$nilGuid)
 $null=$m.AddAssembly($name,[version]'1.0.0.0',$nilString,$nilBlob,0,0)
 $implementation=[Reflection.Metadata.EntityHandle]::new()
 if($Linked){
  $null=$m.AddAssemblyFile($m.GetOrAddString('never-read.bin'),$nilBlob,$false)
  $implementation=[Reflection.Metadata.Ecma335.MetadataTokens]::EntityHandle(0x26000001)
 }
 for($i=0;$i -lt $Rows;$i++){
  $null=$m.AddManifestResource([Reflection.ManifestResourceAttributes]::Private,$m.GetOrAddString('Anvil.Qa.Build.V1'),$implementation,$Offset)
 }
 $resources=[Reflection.Metadata.BlobBuilder]::new()
 $resources.WriteInt32($DeclaredLength);$resources.WriteByte([byte]$Role)
 if(!$ShortBody){$resources.WriteBytes([Text.Encoding]::ASCII.GetBytes($Revision))}
 $machine=if($X86){[Reflection.PortableExecutable.Machine]::I386}else{[Reflection.PortableExecutable.Machine]::Amd64}
 $header=[Reflection.PortableExecutable.PEHeaderBuilder]::new($machine)
 $builder=[Reflection.PortableExecutable.ManagedPEBuilder]::new($header,[Reflection.Metadata.Ecma335.MetadataRootBuilder]::new($m),[Reflection.Metadata.BlobBuilder]::new(),$null,$resources)
 $out=[Reflection.Metadata.BlobBuilder]::new();$null=$builder.Serialize($out);return ,$out.ToArray()
}
$good=New-Image
$valid=$true;try{Assert-DevelopmentRecoveryQaRole3Metadata $good $commit}catch{$valid=$false}
$stream=[IO.MemoryStream]::new($good,$false);$pe=[Reflection.PortableExecutable.PEReader]::new($stream)
try{$cor=$pe.PEHeaders.CorHeaderStartOffset;$coff=$pe.PEHeaders.CoffHeaderStartOffset}finally{$pe.Dispose();$stream.Dispose()}
$outside=$good.Clone();[BitConverter]::GetBytes([int]0x7fff0000).CopyTo($outside,$cor+28)
$exe=$good.Clone();$exe[$coff+19]=[byte]($exe[$coff+19] -band 0xdf)
$broken=@((New-Image -Role 1),(New-Image -Role 2),(New-Image -Revision ('b'*40)),(New-Image -Revision ('A'*40)),(New-Image -DeclaredLength 42),(New-Image -ShortBody),(New-Image -Rows 0),(New-Image -Rows 2),(New-Image -Linked),(New-Image -Offset 2048),(New-Image -X86),$outside,$exe,([byte[]]::new(4194305)),([byte[]]@(1,2,3)))
$denied=@(foreach($bytes in $broken){try{Assert-DevelopmentRecoveryQaRole3Metadata $bytes $commit;$false}catch{$_.Exception.Message -ceq 'DEVELOPMENT_RECOVERY_QA_ASSEMBLY_INVALID'}})
@{valid=$valid;denied=$denied}|ConvertTo-Json -Compress`;
 const received=JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
 assert.deepEqual(received,{valid:true,denied:Array(15).fill(true)});
});

test('R1 role-3 loader checks the same digest-verified bytes before loading, behind the original guard',()=>{
 const src=readFileSync('scripts/development-recovery-host.ps1','utf8');
 const loader=src.slice(src.indexOf('function New-DevelopmentRecoveryQaHostFromAssembly('),src.indexOf('function New-DevelopmentRecoveryQaStandaloneLauncherFromAssembly('));
 assert.match(loader,/\{\s*#[^\n]+\s*throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'/);
 assert.match(loader,/if\(\$actual -cne \$ExpectedAssemblySha256\)[^\n]+\s*if\(\$CaseId -ceq 'PARTIAL_PIN_FAILURE'\)\{Assert-DevelopmentRecoveryQaRole3Metadata \$bytes \$Commit\}\s*#[^\n]+\s*\$assembly=\[Reflection\.Assembly\]::Load\(\$bytes\)/);
});

test('R1 JOB_MEMBERSHIP 최종 snapshot은 원 run·commit과 종료·회수 관측을 함께 요구한다',{skip:process.platform!=='win32'},()=>{
 const command=`$ErrorActionPreference='Stop';$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'PS_PARSE_FAILED'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Read-DevelopmentRecoveryQaJobMembershipSnapshot'},$true)
if(!$fn){throw 'JOB_MEMBERSHIP_READER_MISSING'}
. ([scriptblock]::Create($fn.Extent.Text))
$run='r1-job-source';$commit='a'*40;$snapshot=[string[][]]::new(9)
$snapshot[0]=@('JOB_MEMBERSHIP',$run,$commit,'QA_MEMBERSHIP_RECORDED_NOT_OS_VALIDATED','NOT_STARTED','NOT_OS_VALIDATED','NOT_ACCEPTANCE')
$snapshot[1]=@();$snapshot[2]=@();$snapshot[3]=@()
$snapshot[4]=@('QA_ORIGINAL_JOB_MEMBERSHIP_OBSERVED_NOT_OS_VALIDATED','QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED','QA_OWN_HANDLES_CLOSED_NOT_OS_VALIDATED')
$snapshot[5]=@('NOT_OBSERVED','CHILD_PIN_LIFETIME_NOT_VERIFIED')
$snapshot[6]=@('JOB_TERMINATION_124_REQUESTED_ORIGINAL_EXIT_OBSERVED','JOB_FALLBACK_REQUESTED','00000000','NOT_OBSERVED')
$snapshot[7]=@('LEGACY_FIXED_SLEEP_IMAGE_NOT_ACCEPTANCE','NOT_OBSERVED','NOT_OBSERVED','EXTERNAL_ARTIFACT_TRUST_NOT_CONNECTED')
$snapshot[8]=@('G_NOT_CREATED','G_W_CAPTURE_NOT_CONFIRMED','JG_QUERY_COPY_CLOSE_NOT_CONFIRMED','G_BODY_SOURCE_LINKED_NOT_OS_VALIDATED','NOT_OS_VALIDATED')
$positive=Read-DevelopmentRecoveryQaJobMembershipSnapshot $run $commit $snapshot
$unknown=@(
 (Read-DevelopmentRecoveryQaJobMembershipSnapshot $run $commit $null)
 (Read-DevelopmentRecoveryQaJobMembershipSnapshot $run $commit ([object[]]$snapshot[0..7]))
 (Read-DevelopmentRecoveryQaJobMembershipSnapshot 'r1-other' $commit $snapshot)
 (Read-DevelopmentRecoveryQaJobMembershipSnapshot $run ('b'*40) $snapshot)
)
foreach($change in @(@(0,0,'CHILD_PIN_LIFETIME'),@(0,3,'QA_HOST_FLOW_UNCONFIRMED'),@(4,0,'QA_JOB_MEMBERSHIP_UNCONFIRMED'),@(4,1,'QA_EXIT_UNCONFIRMED'),@(4,2,'QA_CLOSE_UNCONFIRMED'),@(6,2,'NOT_OBSERVED'),@(6,3,'0000007c'),@(7,0,'FIXED_C_GW_IMAGE_INTEGRITY_NOT_ACCEPTANCE'),@(8,0,'ORIGINAL_G_CAPTURED_NOT_OS_VALIDATED'))){
 $row=$change[0];$col=$change[1];$copy=$snapshot.Clone();$copy[$row]=$snapshot[$row].Clone();$copy[$row][$col]=$change[2]
 $unknown+=Read-DevelopmentRecoveryQaJobMembershipSnapshot $run $commit $copy
}
$copy=$snapshot.Clone();$copy[2]=@('UNEXPECTED_FIXTURE')
$unknown+=Read-DevelopmentRecoveryQaJobMembershipSnapshot $run $commit $copy
@{positive=$positive;unknown=$unknown}|ConvertTo-Json -Compress`;
 const result=JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
 assert.equal(result.positive,'QA_JOB_MEMBERSHIP_OBSERVATION_RECORDED_NOT_OS_VALIDATED');
 assert.deepEqual(result.unknown,Array(14).fill('QA_JOB_MEMBERSHIP_UNKNOWN'));
});

test('R1 host 소스는 최초 차단을 유지하고 JOB_MEMBERSHIP에 원 최종 Cleanup만 전달한다',()=>{
 const source=readFileSync('scripts/development-recovery-host.ps1','utf8');
 const host=source.slice(source.indexOf('function Invoke-DevelopmentRecoveryQaOwnedHost('));
 assert.match(host,/\{\s*(?:#[^\n]+\s*)?throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'\s*if/);
 assert.match(host,/try\{\$cleanup=\$ownedHost\.Cleanup\(\)\}catch[^\n]+\s*\}\s*if\(\$CaseId -ceq 'JOB_MEMBERSHIP'\)\{\s*if\(\$hostState -ceq 'QA_HOST_RETURNED_NOT_OS_VALIDATED'\)\{\s*\$hostState=Read-DevelopmentRecoveryQaJobMembershipSnapshot \$RunId \$Commit \$cleanup/);
 assert.match(host,/ownedHost=\$ownedHost;observation=\$observation;cleanup=\$cleanup;state=\$hostState;osVerified=\$false;executionAuthorized=\$false/);
});

test('R1 PARTIAL_PIN_FAILURE 최종 snapshot은 원 핸들 회수 확인과 불명을 구분한다',{skip:process.platform!=='win32'},()=>{
 const command=`$ErrorActionPreference='Stop';$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'PS_PARSE_FAILED'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Read-DevelopmentRecoveryQaPartialPinFailureSnapshot'},$true)
if(!$fn){throw 'PARTIAL_PIN_FAILURE_READER_MISSING'}
. ([scriptblock]::Create($fn.Extent.Text))
$run='r1-first-pin';$commit='a'*40;$snapshot=[string[][]]::new(9)
$snapshot[0]=@('PARTIAL_PIN_FAILURE',$run,$commit,'QA_FAILURE_RECEIPT_RECORDED_NOT_OS_VALIDATED','NOT_STARTED','NOT_OS_VALIDATED','NOT_ACCEPTANCE')
$snapshot[1]=@()
$snapshot[2]=@('NOT_ATTEMPTED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED','NOT_APPLICABLE')
$snapshot[3]=@('PARTIAL_PIN_FAILURE','QA_INJECTED_PARTIAL_PIN_FAILURE_NOT_OS_VALIDATED','PARTIAL_ACQUISITION_PRESERVED_UNCONFIRMED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED')
$snapshot[4]=@('NOT_OBSERVED','NOT_OBSERVED','NOT_OBSERVED')
$snapshot[5]=@('NOT_OBSERVED','CHILD_PIN_LIFETIME_NOT_VERIFIED')
$snapshot[6]=@('STOP_NOT_REQUESTED','FALLBACK_NOT_REQUESTED','NOT_OBSERVED','NOT_OBSERVED')
$snapshot[7]=@('FIXED_QA_IMAGES_NOT_CONNECTED','NOT_OBSERVED','NOT_OBSERVED','EXTERNAL_ARTIFACT_TRUST_NOT_CONNECTED')
$snapshot[8]=@('G_NOT_CREATED','G_BODY_NOT_CONNECTED','NOT_OS_VALIDATED')
$positive=Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit $snapshot
$unknown=@(
 (Read-DevelopmentRecoveryQaPartialPinFailureSnapshot 'r1-cross-run' $commit $snapshot)
 (Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run ('b'*40) $snapshot)
 (Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit $null)
 (Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit ([string[][]]$snapshot[0..7]))
)
foreach($change in @(@(0,0,'CLOCK_REVERSED'),@(0,3,'QA_HOST_FLOW_UNCONFIRMED'),@(3,1,'NOT_INJECTED'),@(3,2,'ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED'),@(2,1,'OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED'),@(4,0,'QA_ORIGINAL_JOB_MEMBERSHIP_OBSERVED_NOT_OS_VALIDATED'))){
 $row=$change[0];$col=$change[1];$copy=$snapshot.Clone();$copy[$row]=$snapshot[$row].Clone();$copy[$row][$col]=$change[2]
 $unknown+=Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit $copy
}
$copy=$snapshot.Clone();$copy[2]=$snapshot[2].Clone();$copy[3]=$snapshot[3].Clone()
$copy[2][1]='HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED';$copy[3][3]=$copy[2][1]
$unknown+=Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit $copy
$copy=$snapshot.Clone();$copy[3]=@('PARTIAL_PIN_FAILURE')
$unknown+=Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit $copy
$copy=$snapshot.Clone();$copy[3]=$null
$unknown+=Read-DevelopmentRecoveryQaPartialPinFailureSnapshot $run $commit $copy
@{positive=$positive;unknown=$unknown}|ConvertTo-Json -Compress`;
 const result=JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
 assert.equal(result.positive,'QA_PARTIAL_PIN_FAILURE_CLOSE_OBSERVED_NOT_OS_VALIDATED');
 assert.deepEqual(result.unknown,Array(13).fill('QA_PARTIAL_PIN_FAILURE_UNKNOWN'));
});

test('R1 PARTIAL_PIN_FAILURE 소스는 기존 차단 뒤 원 최종 Cleanup만 검산한다',()=>{
 const source=readFileSync('scripts/development-recovery-host.ps1','utf8');
 const host=source.slice(source.indexOf('function Invoke-DevelopmentRecoveryQaOwnedHost('));
 assert.match(host,/\{\s*(?:#[^\n]+\s*)?throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'\s*if/);
 assert.match(host,/finally\{try\{\$cleanup=\$OwnedHost\.Cleanup\(\)\}catch\{\$returned=\$false\}\}\s*if\(\$returned\)\{\$status=Read-DevelopmentRecoveryQaPartialPinFailureSnapshot \$RunId \$Commit \$cleanup\}/);
 assert.match(host,/ownedHost=\$OwnedHost;observation=\$observation;cleanup=\$cleanup;state=\$status;osVerified=\$false;executionAuthorized=\$false/);
 assert.match(host,/\$registeredPartialPinAdapter=\$null\s*\$registeredNativeFactory=\$null[^\n]*\s*if\([^\n]+throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'/);
 assert.match(host,/Inspect=\{[^\n]+Assert-DevelopmentRecoveryQaRole3Metadata \$Bytes \$ApprovedCommit\}\s*Load=\{param\(\[byte\[\]\]\$Bytes\) \[Reflection\.Assembly\]::Load\(\$Bytes\)\}/);
});

const r1ConsumeSetup=`$ErrorActionPreference='Stop';. ./scripts/development-recovery-os-qa.ps1
$start=[datetimeoffset]'2026-11-29T10:00:00Z';$issued=$start.AddSeconds(-1).ToString('o');$expires=$start.AddSeconds(10).ToString('o')
function New-Fixture([string]$run,[string]$executionId=[guid]::NewGuid().ToString('D'),[string]$decisionId=[guid]::NewGuid().ToString('D')){
 $b=@{mode='R1';caseId='PARTIAL_PIN_FAILURE';runId=$run;commit=('a'*40);executionId=$executionId;codeSha256=('b'*64);artifactSha256=('c'*64);hostId='qa-host-1';ownerSid='S-1-5-21-1234';ownerThreadId='42';issuedAt=$issued;expiresAt=$expires}
 $fields=@('mode','caseId','runId','commit','executionId','codeSha256','artifactSha256','hostId','ownerSid','ownerThreadId','issuedAt','expiresAt')
 $text="ANVIL.R1.PARTIAL_PIN_FAILURE.SIMULATION.V1\`n"+(($fields|ForEach-Object{$b[$_]}) -join "\`n")
 $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($text))).ToLowerInvariant()
 $decision=@{kind='SOURCE_SIMULATION';status='DECISION_MATCHED_SIMULATION';bindingHash=$digest;decisionId=$decisionId}
 $ack=$decision.Clone();$ack.status='CONSUME_ACK_SIMULATION'
 return @{binding=$b;decision=$decision;ack=$ack}
}
function Step($phase,$fixture,$receipt,$now=$start,$mono=100L){
 Invoke-DevelopmentRecoveryQaPartialPinConsumptionSimulation $phase $fixture.binding $receipt $now $mono
}
`;
function r1ConsumePowerShell(body:string){
 return JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',r1ConsumeSetup+body],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
}

test('R1 단회 소비 합성: 원 예약, 중복 진입, ACK 및 재 dot-source 뒤에도 재소비 금지',{skip:process.platform!=='win32'},()=>{
 const actual=r1ConsumePowerShell(`
$f=New-Fixture 'r1-one'
$first=Step BEGIN $f $f.decision
$duplicate=Step BEGIN $f $f.decision
$ack=Step COMPLETE $f $f.ack $start.AddMilliseconds(1) 101
. ./scripts/development-recovery-os-qa.ps1
$reopened=Step BEGIN $f $f.decision
$replayed=Step COMPLETE $f $f.ack
$alias=New-Fixture 'r1-alias' $f.binding.executionId
$sameExecution=Step BEGIN $alias $alias.decision
$alias=New-Fixture 'r1-alias' ([guid]::NewGuid().ToString('D')) $f.decision.decisionId
$sameDecision=Step BEGIN $alias $alias.decision
$f.binding.executionId='00000000-0000-4000-8000-000000000099'
$rebound=Step BEGIN $f $f.decision
@{first=$first;ack=$ack;blocked=@($duplicate.status,$reopened.status,$replayed.status,$sameExecution.status,$sameDecision.status,$rebound.status)}|ConvertTo-Json -Compress`);
 assert.deepEqual(actual,{
  first:{kind:'SOURCE_SIMULATION',status:'RESERVED_SIMULATION',osVerified:false,executionAuthorized:false},
  ack:{kind:'SOURCE_SIMULATION',status:'CONSUME_ACK_RECORDED_SIMULATION',osVerified:false,executionAuthorized:false},
  blocked:Array(6).fill('ALREADY_ATTEMPTED_SIMULATION'),
 });
});

test('R1 단회 소비 합성: 교차·변조 binding이나 불명 ACK·만료·시계 역행을 거절한다',{skip:process.platform!=='win32'},()=>{
 const actual=r1ConsumePowerShell(`
$f=New-Fixture 'r1-cross';$invalid=@()
foreach($key in @('caseId','runId','commit','executionId','codeSha256','artifactSha256','hostId','ownerSid','ownerThreadId','issuedAt','expiresAt')){
 $changed=$f.binding.Clone();$changed[$key]=switch($key){
 'caseId'{'JOB_MEMBERSHIP'} 'runId'{'r1-other'} 'commit'{'d'*40} 'executionId'{'00000000-0000-4000-8000-000000000099'}
 'codeSha256'{'d'*64} 'artifactSha256'{'e'*64} 'hostId'{'qa-host-2'} 'ownerSid'{'S-1-5-21-2345'} 'ownerThreadId'{'43'}
 'issuedAt'{$start.AddSeconds(-2).ToString('o')} 'expiresAt'{$start.AddSeconds(9).ToString('o')}
 }
 $invalid+=(Step BEGIN @{binding=$changed} $f.decision).status
}
$invalid+=(Step BEGIN $f $null).status
$invalid+=(Step BEGIN $f $true).status
$invalid+=(Step BEGIN $f $f.decision $start.AddSeconds(10) 100).status
$unknown=@();$blocked=@()
foreach($name in @('missing','decision','binding','expiry','wall','mono','elapsed')){
 $g=New-Fixture ('r1-'+$name);$d=$g.decision;$ack=$g.ack;$wall=$start;$mono=100L
 (Step BEGIN $g $d).status|Out-Null
 switch($name){
 'missing'{$ack=$null} 'decision'{$ack.decisionId='00000000-0000-4000-8000-000000000099'}
 'binding'{$g.binding.ownerThreadId='43'} 'expiry'{$wall=$start.AddSeconds(10)}
 'wall'{$wall=$start.AddMilliseconds(-1)} 'mono'{$mono=99} 'elapsed'{$mono=10100}
 }
 $unknown+=(Step COMPLETE $g $ack $wall $mono).status
 $blocked+=(Step COMPLETE $g $g.ack).status
 $blocked+=(Step BEGIN $g $d).status
}
@{invalid=$invalid;unknown=$unknown;blocked=$blocked}|ConvertTo-Json -Compress`);
 assert.deepEqual(actual,{invalid:Array(14).fill('REJECTED_SIMULATION'),unknown:Array(7).fill('CONSUME_UNCONFIRMED_SIMULATION'),blocked:Array(14).fill('ALREADY_ATTEMPTED_SIMULATION')});
});

test('R1 signed admission checks separate P-256 signers, canonical scope, and a committed consumption response',{skip:process.platform!=='win32'},()=>{
 const actual=r1ConsumePowerShell(`
$f=New-Fixture 'r1-signed'
$attempt='00000000-0000-4000-8000-000000000091'
$other='00000000-0000-4000-8000-000000000092'
$fields=@('mode','caseId','runId','commit','executionId','codeSha256','artifactSha256','hostId','ownerSid','ownerThreadId','issuedAt','expiresAt')
function Bytes($text){return ,([Text.Encoding]::ASCII.GetBytes($text))}
function Digest([byte[]]$bytes){[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()}
function Sign($key,[byte[]]$bytes){return ,($key.SignData($bytes,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation))}
function Record($fields){return ,(Bytes ($fields -join "\`n"))}
$bindingHash=Digest (Record (@('ANVIL.R1.PARTIAL_PIN_FAILURE.BINDING.V1')+@($fields|ForEach-Object{$f.binding[$_]})))
$curve=[Security.Cryptography.ECCurve+NamedCurves]::nistP256
$issuer=[Security.Cryptography.ECDsa]::Create($curve);$ledger=[Security.Cryptography.ECDsa]::Create($curve)
try{
 $issuerSpki=$issuer.ExportSubjectPublicKeyInfo();$ledgerSpki=$ledger.ExportSubjectPublicKeyInfo()
 $issuerPin=Digest $issuerSpki;$ledgerPin=Digest $ledgerSpki
 $decision=$f.decision.decisionId;$approved=$start.AddMilliseconds(-500).ToString('o');$consumed=$start.ToString('o')
 $approvalFields=@('ANVIL.R1.PARTIAL_PIN_FAILURE.APPROVAL.V1',$decision,$bindingHash,$attempt,$approved)
 $approval=Record $approvalFields;$approvalSig=Sign $issuer $approval
 $receiptFields=@('ANVIL.R1.PARTIAL_PIN_FAILURE.CONSUMPTION.V1',$decision,$bindingHash,(Digest $approval),$attempt,$consumed,'COMMITTED')
 $receipt=Record $receiptFields;$receiptSig=Sign $ledger $receipt
 function Check($b=$f.binding,$a=$approval,$as=$approvalSig,$r=$receipt,$rs=$receiptSig,$when=$start,[string]$pin=$issuerPin,$expectedAttempt=$attempt){
  Test-DevelopmentRecoveryQaPartialPinSignedAdmission $b $expectedAttempt $when $a $as $r $rs $issuerSpki $pin $ledgerSpki $ledgerPin
 }
 $valid=Check
 $changed=$approval.Clone();$changed[1]=[byte]($changed[1] -bxor 1)
 $wrongCase=$f.binding.Clone();$wrongCase.caseId='JOB_MEMBERSHIP'
 $wrongArtifact=$f.binding.Clone();$wrongArtifact.artifactSha256='d'*64
 $wrongHost=$f.binding.Clone();$wrongHost.hostId='qa-host-2'
 $invalid=@((Check -as (Sign $ledger $approval)),(Check -rs (Sign $issuer $receipt)),(Check -a $changed),(Check -b $wrongCase),(Check -b $wrongArtifact),
            (Check -b $wrongHost),(Check -r $null),(Check -when $start.AddSeconds(10)),(Check -pin ('0'*64)),(Check -expectedAttempt $other),
            (Check -as ([byte[]]::new(65))),(Check -r ([byte[]]::new(513))))
 foreach($change in @(@(0,'ANVIL.R1.PARTIAL_PIN_FAILURE.APPROVAL.V1'),@(1,$other),@(2,('0'*64)),@(3,('0'*64)),@(4,$other),
                     @(5,$start.AddMilliseconds(-501).ToString('o')),@(5,$start.AddMilliseconds(1).ToString('o')),@(6,'UNKNOWN'),@(6,"COMMITTED\`n"))){
  $row=$receiptFields.Clone();$row[$change[0]]=$change[1];$raw=Record $row
  $invalid+=Check -r $raw -rs (Sign $ledger $raw)
 }
 $row=$approvalFields.Clone();$row[0]='ANVIL.R1.PARTIAL_PIN_FAILURE.CONSUMPTION.V1';$raw=Record $row
 $linked=$receiptFields.Clone();$linked[3]=Digest $raw;$linkedRaw=Record $linked
 $invalid+=Check -a $raw -as (Sign $issuer $raw) -r $linkedRaw -rs (Sign $ledger $linkedRaw)
 $invalid+=Test-DevelopmentRecoveryQaPartialPinSignedAdmission $f.binding $attempt $start $approval $approvalSig $receipt (Sign $issuer $receipt) $issuerSpki $issuerPin $issuerSpki $issuerPin
 $trailing=[byte[]]($issuerSpki+[byte]0)
 $invalid+=Test-DevelopmentRecoveryQaPartialPinSignedAdmission $f.binding $attempt $start $approval $approvalSig $receipt $receiptSig $trailing (Digest $trailing) $ledgerSpki $ledgerPin
 @{valid=$valid;invalid=$invalid}|ConvertTo-Json -Compress
}finally{$issuer.Dispose();$ledger.Dispose()}
`);
 const noEffects={kind:'SIGNED_ADMISSION_SOURCE_ONLY',osVerified:false,executionAuthorized:false};
 assert.deepEqual(actual.valid,{...noEffects,status:'SIGNED_PAIR_MATCHED_SOURCE_ONLY'});
 assert.deepEqual(actual.invalid,Array.from({length:24},()=>({...noEffects,status:'SIGNED_ADMISSION_REJECTED'})));
});

test('R1 protected caller orders signed approval, one consume, private-byte inspection, and original-owner cleanup',{skip:process.platform!=='win32'},()=>{
 const result=r1ConsumePowerShell(`
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'PS_PARSE_FAILED'}
foreach($name in @('Invoke-DevelopmentRecoveryQaPartialPinPipeline','Invoke-DevelopmentRecoveryQaOriginalLifecycle','Read-DevelopmentRecoveryQaPartialPinFailureSnapshot')){
 $fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true)
 if(!$fn){throw ('PIPELINE_FUNCTION_MISSING:'+ $name)}
 . ([scriptblock]::Create($fn.Extent.Text))
}
function Bytes($s){return ,([Text.Encoding]::ASCII.GetBytes($s))}
function Hash([byte[]]$b){[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($b)).ToLowerInvariant()}
function Sign($key,[byte[]]$b){return ,($key.SignData($b,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation))}
$issuer=[Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
$ledger=[Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
try{
 $results=@{}
 foreach($mode in @('ok','tamper','missing','unknown','duplicate','reenter','replace','inspect-mutation','expired','revoked','load','factory','execute','close')){
  $events=[Collections.Generic.List[string]]::new()
  $f=New-Fixture 'r1-pipeline'
  $dll=[byte[]]@(1,2,3);$f.binding.artifactSha256=Hash $dll
  $attempt='00000000-0000-4000-8000-000000000091';$decision=$f.decision.decisionId
  $facts=Read-DevelopmentRecoveryQaPartialPinBindingFields $f.binding $start
  $hash=Hash (Bytes ("ANVIL.R1.PARTIAL_PIN_FAILURE.BINDING.V1\`n"+$facts.fields))
  $time=$start.ToString('o')
  $approval=Bytes (@('ANVIL.R1.PARTIAL_PIN_FAILURE.APPROVAL.V1',$decision,$hash,$attempt,$time) -join "\`n")
  $status=if($mode -ceq 'unknown'){'UNKNOWN'}elseif($mode -ceq 'duplicate'){'ALREADY_CONSUMED'}else{'COMMITTED'}
  $receipt=Bytes (@('ANVIL.R1.PARTIAL_PIN_FAILURE.CONSUMPTION.V1',$decision,$hash,(Hash $approval),$attempt,$time,$status) -join "\`n")
  $context=@{binding=$f.binding;attempt=$attempt;approval=$approval;approvalSignature=(Sign $issuer $approval);issuerSpki=$issuer.ExportSubjectPublicKeyInfo();ledgerSpki=$ledger.ExportSubjectPublicKeyInfo()}
  $context.issuerPin=Hash $context.issuerSpki;$context.ledgerPin=Hash $context.ledgerSpki
  if($mode -ceq 'tamper'){$approval[1]=0}
  $state=@{}
  $image=[object]::new()
  $owner=[pscustomobject]@{}
  $owner|Add-Member ScriptMethod Execute { $events.Add('execute');if($mode -ceq 'execute'){throw 'TEST_EXECUTE'} }
  $owner|Add-Member ScriptMethod Cleanup {
   $events.Add('cleanup')
   if($mode -ceq 'close'){throw 'TEST_CLOSE'}
   $snapshot=[string[][]]::new(9);$closed='HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED'
   $snapshot[0]=@('PARTIAL_PIN_FAILURE',$f.binding.runId,$f.binding.commit,'QA_FAILURE_RECEIPT_RECORDED_NOT_OS_VALIDATED','NOT_STARTED','NOT_OS_VALIDATED','NOT_ACCEPTANCE')
   $snapshot[1]=@();$snapshot[2]=@('NOT_ATTEMPTED',$closed,'NOT_APPLICABLE')
   $snapshot[3]=@('PARTIAL_PIN_FAILURE','QA_INJECTED_PARTIAL_PIN_FAILURE_NOT_OS_VALIDATED','PARTIAL_ACQUISITION_PRESERVED_UNCONFIRMED',$closed)
   $snapshot[4]=@('NOT_OBSERVED','NOT_OBSERVED','NOT_OBSERVED');$snapshot[5]=@('NOT_OBSERVED','CHILD_PIN_LIFETIME_NOT_VERIFIED')
   $snapshot[6]=@('STOP_NOT_REQUESTED','FALLBACK_NOT_REQUESTED','NOT_OBSERVED','NOT_OBSERVED')
   $snapshot[7]=@('FIXED_QA_IMAGES_NOT_CONNECTED','NOT_OBSERVED','NOT_OBSERVED','EXTERNAL_ARTIFACT_TRUST_NOT_CONNECTED')
   $snapshot[8]=@('G_NOT_CREATED','G_BODY_NOT_CONNECTED','NOT_OS_VALIDATED')
   return ,$snapshot
  }
  $ports=@{
   Current={if($events.Contains('inspect')){if($mode -ceq 'revoked'){throw 'REVOKED'};if($mode -ceq 'expired'){return $start.AddSeconds(10)}};return $start}
   Consume={param($a,$sig,$id,$attemptId)
    if((Hash $a) -cne (Hash $approval) -or $id -cne $decision -or $attemptId -cne $attempt){throw 'WRONG_REQUEST'}
    $events.Add('consume')
    if($mode -ceq 'reenter'){
     $nested=Invoke-DevelopmentRecoveryQaPartialPinPipeline $context $ports $state
     $events.Add($nested.state)
    }
    if($mode -ceq 'missing'){return};return @{bytes=$receipt;signature=(Sign $ledger $receipt)}
   }
   ReadArtifact={$events.Add('read');if($mode -ceq 'replace'){$dll[0]=9};return ,$dll}
   Inspect={param($bytes,$commit)if((Hash $bytes) -cne $f.binding.artifactSha256 -or $commit -cne $f.binding.commit){throw 'WRONG_BYTES'};$events.Add('inspect');if($mode -ceq 'inspect-mutation'){$bytes[0]=9}}
   Load={param($bytes)if((Hash $bytes) -cne $f.binding.artifactSha256){throw 'REPLACED'};$events.Add('load');if($mode -ceq 'load'){throw 'TEST_LOAD'};return $image}
   Create={param($loaded,$run,$commit,$from,$to)if(![object]::ReferenceEquals($loaded,$image) -or $run -cne $f.binding.runId){throw 'WRONG_OWNER'};$events.Add('factory');if($mode -ceq 'factory'){throw 'TEST_FACTORY'};return $owner}
  }
  $out=Invoke-DevelopmentRecoveryQaPartialPinPipeline $context $ports $state
  $again=Invoke-DevelopmentRecoveryQaPartialPinPipeline $context $ports $state
  $results[$mode]=@{events=@($events);status=$out.state;repeat=$again.state;image=[object]::ReferenceEquals($state.image,$image);owner=[object]::ReferenceEquals($state.ownedHost,$owner);authorized=$out.executionAuthorized;verified=$out.osVerified}
 }
 $results|ConvertTo-Json -Depth 5 -Compress
}finally{$issuer.Dispose();$ledger.Dispose()}
`);
 const expected=(events:string[],status:string,image=false,owner=false)=>({
  events,status,repeat:'QA_PARTIAL_PIN_ATTEMPT_ALREADY_STARTED',image,owner,authorized:false,verified:false,
 });
 const prefix=['consume','read','inspect'];
 const lifecycle=[...prefix,'load','factory','execute','cleanup'];
 assert.deepEqual(result.ok,expected(lifecycle,'QA_PARTIAL_PIN_FAILURE_CLOSE_OBSERVED_NOT_OS_VALIDATED',true,true));
 assert.deepEqual(result.reenter,expected(['consume','QA_PARTIAL_PIN_ATTEMPT_ALREADY_STARTED',...lifecycle.slice(1)],'QA_PARTIAL_PIN_FAILURE_CLOSE_OBSERVED_NOT_OS_VALIDATED',true,true));
 assert.deepEqual(result.tamper,expected([],'QA_PARTIAL_PIN_APPROVAL_REJECTED'));
 for(const mode of ['missing','unknown','duplicate'])assert.deepEqual(result[mode],expected(['consume'],'QA_PARTIAL_PIN_CONSUMPTION_UNCONFIRMED'));
 assert.deepEqual(result.replace,expected(['consume','read'],'QA_PARTIAL_PIN_ARTIFACT_REJECTED'));
 assert.deepEqual(result['inspect-mutation'],expected(prefix,'QA_PARTIAL_PIN_ARTIFACT_REJECTED'));
 for(const mode of ['expired','revoked'])assert.deepEqual(result[mode],expected(prefix,'QA_PARTIAL_PIN_CURRENTNESS_UNCONFIRMED'));
 assert.deepEqual(result.load,expected([...prefix,'load'],'QA_PARTIAL_PIN_HOST_UNCONFIRMED'));
 assert.deepEqual(result.factory,expected([...prefix,'load','factory'],'QA_PARTIAL_PIN_HOST_UNCONFIRMED',true));
 for(const mode of ['execute','close'])assert.deepEqual(result[mode],expected(lifecycle,'QA_PARTIAL_PIN_FAILURE_UNKNOWN',true,true));
});

function r1FileWorker(run:string,decisionId:string){
 const script=r1ConsumeSetup+`
$f=New-Fixture '${run}' ([guid]::NewGuid().ToString('D')) '${decisionId}'
[Console]::WriteLine('READY');[Console]::Out.Flush()
if([Console]::ReadLine() -cne 'GO'){exit 2}
Invoke-DevelopmentRecoveryQaPartialPinFileConsumptionSimulation $f.binding $f.decision $start 100 | ConvertTo-Json -Compress`;
 const child=spawn('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:15000});
 let stdout='',stderr='',signalReady!:()=>void;
 const ready=new Promise<void>(resolve=>{signalReady=resolve;});
 child.stdout.setEncoding('utf8').on('data',chunk=>{stdout+=chunk;if(/^READY\r?\n/.test(stdout))signalReady();});
 child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
 child.stdin.on('error',()=>{}); // Process exit is reported by done, not EPIPE.
 const done=new Promise<{code:number|null;stderr:string;stdout:string}>(resolve=>{
  child.on('error',error=>{stderr+=String(error);});
  child.once('close',code=>resolve({code,stderr,stdout}));
 });
 return {ready:Promise.race([ready,done.then(value=>{throw Error(`worker exited before release: ${JSON.stringify(value)}`);})]),
  release:()=>child.stdin.end('GO\n'),stopWaiting:()=>child.stdin.end(),done};
}

test('R1 Temp 원장: 결정 ID 하나는 다른 run의 두 PowerShell 프로세스 사이에서도 한 번만 기록된다',{skip:process.platform!=='win32'},async()=>{
 const root=join(process.env.LOCALAPPDATA!,'Temp','opencode','anvil-n4-r1-consume-20261129-94d6c1');
 const decision='00000000-0000-4000-8000-000000000081',broken='00000000-0000-4000-8000-000000000082';
 const path=join(root,decision+'.consumed.simulation'),brokenPath=join(root,broken+'.consumed.simulation');
 assert(!existsSync(root));
 const unavailable=r1ConsumePowerShell(`
$f=New-Fixture 'r1-no-root'
$first=Invoke-DevelopmentRecoveryQaPartialPinFileConsumptionSimulation $f.binding $f.decision $start 100
$again=Invoke-DevelopmentRecoveryQaPartialPinFileConsumptionSimulation $f.binding $f.decision $start 100
@($first.status,$again.status)|ConvertTo-Json -Compress`);
 assert.deepEqual(unavailable,['FILE_CONSUME_UNCONFIRMED_SIMULATION','ALREADY_ATTEMPTED_SIMULATION']);
 assert(!existsSync(root));
 mkdirSync(root); // Non-recursive and exclusive: never adopt an existing directory.
 const workers:ReturnType<typeof r1FileWorker>[]=[];
 const start=(run:string,id:string)=>{const worker=r1FileWorker(run,id);workers.push(worker);return worker;};
 const result=async(worker:ReturnType<typeof r1FileWorker>)=>{
  const received=await worker.done;
  assert.equal(received.code,0,received.stderr);
  const value=JSON.parse(received.stdout.replace(/^READY\r?\n/,''));
  assert.equal(value.osVerified,false);assert.equal(value.executionAuthorized,false);
  return value.status;
 };
 try{
  const first=start('r1-file-first',decision),second=start('r1-file-second',decision);
  await Promise.all([first.ready,second.ready]);
  first.release();second.release();
  assert.deepEqual((await Promise.all([result(first),result(second)])).sort(),['DECISION_SLOT_OCCUPIED_SIMULATION','FILE_CONSUME_RECORDED_SIMULATION']);
  const saved=readFileSync(path,'utf8');
  assert.match(saved,new RegExp(`^ANVIL\\.R1\\.CONSUMED\\.SIMULATION\\.V1\\n${decision}\\n[a-f0-9]{64}\\n$`));
  const retry=start('r1-file-restart',decision);await retry.ready;retry.release();
  assert.equal(await result(retry),'DECISION_SLOT_OCCUPIED_SIMULATION');assert.equal(readFileSync(path,'utf8'),saved);

  writeFileSync(brokenPath,'interrupted\n',{flag:'wx'});
  const corrupt=start('r1-file-corrupt',broken);await corrupt.ready;corrupt.release();
  assert.equal(await result(corrupt),'DECISION_SLOT_OCCUPIED_SIMULATION');
  assert.equal(readFileSync(brokenPath,'utf8'),'interrupted\n');
 }finally{
  for(const worker of workers)worker.stopWaiting();
  await Promise.all(workers.map(worker=>worker.done));
  assert(!lstatSync(root).isSymbolicLink());
  for(const file of [path,brokenPath])if(existsSync(file)){assert(lstatSync(file).isFile());unlinkSync(file);}
  rmdirSync(root);
 }
 assert(!existsSync(root));
});

test('R0 진입은 raw source나 caller 자료로 첫 I/O 전 고정 차단을 해제하지 않는다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$script:io=0;function Get-Item {$script:io++;throw 'IO_MUST_NOT_RUN'};$blocked=$false;try{Invoke-DevelopmentRecoveryR0CompileSource -GitSourceBytes ([byte[]]@(1,2,3))|Out-Null}catch{$blocked=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_R0_NOT_AUTHORIZED'};@{blocked=$blocked;io=$script:io;loaded=$null -ne ('DevelopmentRecoveryQaHost' -as [type])}|ConvertTo-Json -Compress`);
 assert.deepEqual(actual,{blocked:true,io:0,loaded:false});
});

test('R0 예산은 compiler 480초·전체600초와 UTC/단조 역행을 실제 소비한다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$start=[datetimeoffset]'2026-10-25T00:00:00Z';$s=New-DevelopmentRecoveryR0Budget $start 100;$a=Get-DevelopmentRecoveryR0Budget $s $start.AddMilliseconds(479999) 480099;$b=Get-DevelopmentRecoveryR0Budget $s $start.AddMilliseconds(480000) 480100;$c=Get-DevelopmentRecoveryR0Budget $s $start.AddMilliseconds(600000) 600100;$bad=0;foreach($pair in @(@($start.AddMilliseconds(599999),600101),@($start.AddMilliseconds(600001),600099))){try{Get-DevelopmentRecoveryR0Budget $s $pair[0] $pair[1]|Out-Null}catch{$bad++}};@{before=$a.compilerRemainingMs;compiler=$b.compilerRemainingMs;cleanup=$b.totalRemainingMs;end=$c.totalRemainingMs;bad=$bad}|ConvertTo-Json -Compress`);
 assert.deepEqual(actual,{before:1,compiler:0,cleanup:120000,end:0,bad:2});
});

test('R0 read fault 회수는 원 확보·기존 요청·종료 관측을 소비하고 EOF와 보존을 섞지 않는다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$results=@();foreach($case in @(@{name='captured';captured=$true;requested=$false;exited=$false;deadline=$null},@{name='startUnknown';captured=$false;requested=$false;exited=$false;deadline=$null},@{name='alreadyRequested';captured=$true;requested=$true;exited=$false;deadline=16000L},@{name='exitObserved';captured=$true;requested=$false;exited=$true;deadline=$null})){$s=@{killAttempted=$case.requested;exitObserved=$case.exited;terminationDeadlineMono=$case.deadline;cleanup='PRESERVED_UNCONFIRMED';stdoutEof=$false;stderrEof=$false;readFault=$true};$requests=0;$a=Get-DevelopmentRecoveryR0FailureAction $s $case.captured 1000 120000;if($a.requestTermination){$requests++};$results+=@{name=$case.name;requests=$requests;observe=$a.observe;preserve=$a.preserve;stdout=$s.stdoutEof;stderr=$s.stderrEof;deadline=$s.terminationDeadlineMono;cleanup=$s.cleanup}};$results|ConvertTo-Json -Depth 4 -Compress`);
 assert.deepEqual(actual,[
  {name:'captured',requests:1,observe:true,preserve:true,stdout:false,stderr:false,deadline:16000,cleanup:'PRESERVED_UNCONFIRMED'},
  {name:'startUnknown',requests:0,observe:false,preserve:true,stdout:false,stderr:false,deadline:null,cleanup:'PRESERVED_UNCONFIRMED'},
  {name:'alreadyRequested',requests:0,observe:true,preserve:true,stdout:false,stderr:false,deadline:16000,cleanup:'PRESERVED_UNCONFIRMED'},
  {name:'exitObserved',requests:0,observe:false,preserve:true,stdout:false,stderr:false,deadline:null,cleanup:'PRESERVED_UNCONFIRMED'},
 ]);
});

test('R0 read fault 회수는 최대15초·남은 전체예산을 연장하지 않고 중복 종료를 요청하지 않는다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$s=@{killAttempted=$false;exitObserved=$false;terminationDeadlineMono=$null;cleanup='PRESERVED_UNCONFIRMED';stdoutEof=$false;stderrEof=$false};$requests=0;$seen=@();foreach($now in @(1000L,1001L,15999L,16000L,17000L)){$a=Get-DevelopmentRecoveryR0FailureAction $s $true $now 100000;if($a.requestTermination){$requests++};$seen+=@{observe=$a.observe;wait=$a.waitMs}};$short=@{killAttempted=$false;exitObserved=$false;terminationDeadlineMono=$null;cleanup='PRESERVED_UNCONFIRMED';stdoutEof=$false;stderrEof=$false};$first=Get-DevelopmentRecoveryR0FailureAction $short $true 1000 3000;$end=Get-DevelopmentRecoveryR0FailureAction $short $true 4000 0;@{requests=$requests;deadline=$s.terminationDeadlineMono;seen=$seen;shortDeadline=$short.terminationDeadlineMono;shortRequest=$first.requestTermination;expiredRequest=$end.requestTermination;expiredObserve=$end.observe;stdout=$s.stdoutEof;stderr=$s.stderrEof;preserve=$end.preserve}|ConvertTo-Json -Depth 4 -Compress`);
 assert.deepEqual(actual,{requests:1,deadline:16000,seen:[{observe:true,wait:10},{observe:true,wait:10},{observe:true,wait:1},{observe:false,wait:0},{observe:false,wait:0}],shortDeadline:4000,shortRequest:true,expiredRequest:false,expiredObserve:false,stdout:false,stderr:false,preserve:true});
});

test('R0 진단은 분할 stream의 ID/줄번호만 남기고 긴 비밀본문도 유한 메모리로 drain한다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$s=New-DevelopmentRecoveryR0DiagnosticState;$a=[Text.Encoding]::UTF8.GetBytes('source.cs(12,4): error CS1002: PRIVATE_SECRET');Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stdout' $a 0 17;Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stdout' $a 17 ($a.Length-17);$tail=[Text.Encoding]::UTF8.GetBytes(([string][char]10)+('PRIVATE_SECRET'*800)+([string][char]10));Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stdout' $tail 0 $tail.Length;Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stdout';Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stderr';$r=ConvertTo-DevelopmentRecoveryR0Diagnostics $s 1 20 'COMPILE_FAILED' 'PRESERVED_UNCONFIRMED';$json=$r.json;@{id=$r.value.entries[0].errorId;line=$r.value.entries[0].line;secret=$json.Contains('PRIVATE_SECRET');bytes=$r.value.stdout.bytes;lines=$r.value.stdout.lines;oversize=$r.value.stdout.oversizeLines;size=[Text.Encoding]::UTF8.GetByteCount($json);hash=$r.value.stdout.sha256;stderr=$r.value.stderr.sha256}|ConvertTo-Json -Compress`);
 assert.equal(actual.id,'CS1002');assert.equal(actual.line,12);assert.equal(actual.secret,false);assert.equal(actual.lines,2);assert.equal(actual.oversize,1);assert.ok(actual.size<=65536);assert.match(actual.hash,/^[A-F0-9]{64}$/);assert.equal(actual.stderr,'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855');assert.ok(actual.bytes>1024);
});

test('R0 locale 진단은 한글·영문·분할 UTF8에서 CS ID와 줄번호만 같은 방식으로 추출한다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$results=@();foreach($case in @(@{prefix='error';split=$false},@{prefix='warning';split=$false},@{prefix='오류';split=$false},@{prefix='오류';split=$true})){$s=New-DevelopmentRecoveryR0DiagnosticState;$bytes=[Text.Encoding]::UTF8.GetBytes('source.cs(12,4): '+$case.prefix+' CS1002: PRIVATE_SECRET'+([string][char]10));if($case.split){for($i=0;$i -lt $bytes.Length;$i++){Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stderr' $bytes $i 1}}else{Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stderr' $bytes 0 $bytes.Length};Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stdout';Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stderr';$r=ConvertTo-DevelopmentRecoveryR0Diagnostics $s 7 30 'COMPILE_FAILED' 'PRESERVED_UNCONFIRMED';$results+=@{id=$r.value.entries[0].errorId;line=$r.value.entries[0].line;count=$r.value.entries.Count;bytes=$r.value.stderr.bytes;lines=$r.value.stderr.lines;secret=$r.json.Contains('PRIVATE_SECRET');path=$r.json.Contains('source.cs');truncated=$r.value.truncated;exit=$r.value.exitCode;cleanup=$r.value.cleanup;authorized=$r.value.executionAuthorized}};$results|ConvertTo-Json -Depth 4 -Compress`);
 const expected=(bytes:number)=>({id:'CS1002',line:12,count:1,bytes,lines:1,secret:false,path:false,truncated:false,exit:7,cleanup:'PRESERVED_UNCONFIRMED',authorized:false});
 assert.deepEqual(actual,[expected(46),expected(48),expected(47),expected(47)]);
});

test('R0 locale 진단은 1024바이트를 넘는 한글 비밀문장도 초과표식과 ID만 보관하고 끝까지 drain한다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$s=New-DevelopmentRecoveryR0DiagnosticState;$bytes=[Text.Encoding]::UTF8.GetBytes('source.cs(99): 오류 CS1002: '+('비밀_PRIVATE_SECRET'*1000)+([string][char]10));Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stderr' $bytes 0 15;Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stderr' $bytes 15 ($bytes.Length-15);Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stdout';Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stderr';$r=ConvertTo-DevelopmentRecoveryR0Diagnostics $s 7 40 'COMPILE_FAILED' 'PRESERVED_UNCONFIRMED';@{id=$r.value.entries[0].errorId;line=$r.value.entries[0].line;entryOversize=$r.value.entries[0].oversize;oversizeLines=$r.value.stderr.oversizeLines;truncated=$r.value.truncated;bytes=$r.value.stderr.bytes;lines=$r.value.stderr.lines;secret=$r.json.Contains('PRIVATE_SECRET');path=$r.json.Contains('source.cs');hash=$r.value.stderr.sha256;size=[Text.Encoding]::UTF8.GetByteCount($r.json);jsonLines=$r.json.Split([char]10).Length;exit=$r.value.exitCode;cleanup=$r.value.cleanup}|ConvertTo-Json -Compress`);
 assert.equal(actual.id,'CS1002');assert.equal(actual.line,99);assert.equal(actual.entryOversize,true);assert.equal(actual.oversizeLines,1);assert.equal(actual.truncated,true);assert.ok(actual.bytes>20000);assert.equal(actual.lines,1);assert.equal(actual.secret,false);assert.equal(actual.path,false);assert.match(actual.hash,/^[A-F0-9]{64}$/);assert.ok(actual.size<=65536);assert.ok(actual.jsonLines<=256);assert.equal(actual.exit,7);assert.equal(actual.cleanup,'PRESERVED_UNCONFIRMED');
});

test('R0 제한 초과 뒤에도 두 stream byte/hash를 보존하고 원문과 초과행을 저장하지 않는다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$s=New-DevelopmentRecoveryR0DiagnosticState;$a=[Text.Encoding]::UTF8.GetBytes('x.cs(2): warning CS0168: SECRET'+([string][char]10));for($i=0;$i -lt 300;$i++){Add-DevelopmentRecoveryR0DiagnosticBytes $s 'stderr' $a 0 $a.Length};Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stdout';Complete-DevelopmentRecoveryR0DiagnosticStream $s 'stderr';$r=ConvertTo-DevelopmentRecoveryR0Diagnostics $s 0 50 'COMPILE_RETURNED_NOT_OS_VALIDATED' 'PRESERVED_UNCONFIRMED';@{count=$r.value.entries.Count;omitted=$r.value.omittedRecords;bytes=$r.value.stderr.bytes;lines=$r.value.stderr.lines;secret=$r.json.Contains('SECRET');size=[Text.Encoding]::UTF8.GetByteCount($r.json);newline=($r.json.Split([char]10).Length)}|ConvertTo-Json -Compress`);
 assert.equal(actual.count,200);assert.equal(actual.omitted,100);assert.equal(actual.lines,300);assert.equal(actual.secret,false);assert.ok(actual.bytes>9000);assert.ok(actual.size<=65536);assert.ok(actual.newline<=256);
});

test('R0 불명 보관함은 재 dot-source 후에도 원 one-shot을 다시 열지 않는다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`. ./scripts/development-recovery-host.ps1;$original=$script:DevelopmentRecoveryR0Retain;& $script:DevelopmentRecoveryR0Retain 'BEGIN' $null;& $script:DevelopmentRecoveryR0Retain 'RETAIN' ([pscustomobject]@{kind='PURE_RETENTION_TEST'});. ./scripts/development-recovery-host.ps1;$blocked=$false;try{& $script:DevelopmentRecoveryR0Retain 'BEGIN' $null}catch{$blocked=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_R0_ALREADY_ATTEMPTED'};@{same=[object]::ReferenceEquals($original,$script:DevelopmentRecoveryR0Retain);blocked=$blocked}|ConvertTo-Json -Compress`);
 assert.deepEqual(actual,{same:true,blocked:true});
});

test('R0 raw 바이트는 고정 크기라도 SHA256/Gitblob 불일치면 원문 출력 없이 거절한다',{skip:process.platform!=='win32'},()=>{
 const actual=r0PowerShell(`$bad=0;foreach($bytes in @(([byte[]]::new(3)),([byte[]]::new(96953)))){try{Copy-DevelopmentRecoveryR0Source $bytes|Out-Null}catch{if($_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_R0_SOURCE_INVALID'){$bad++}}};@{bad=$bad}|ConvertTo-Json -Compress`);
 assert.deepEqual(actual,{bad:2});
});

test('R0 실제 I/O helper는 고정 차단 앞에서 독립 write 진입으로 노출되지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$ErrorActionPreference='Stop';. ./scripts/development-recovery-host.ps1;$names=@('Get-DevelopmentRecoveryR0PathObservation','Assert-DevelopmentRecoveryR0PathObservation','Get-DevelopmentRecoveryR0StreamDigest','Write-DevelopmentRecoveryR0OwnedDiagnostics');$exposed=0;foreach($name in $names){if(Get-Command $name -CommandType Function -ErrorAction Ignore){$exposed++}};@{exposed=$exposed}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{exposed:0});
});

function simulationFixture(){
 const start=Date.parse('2026-10-25T00:00:00Z'),events:string[]=[];
 const clock={wall:start,mono:0};
 const request={mode:'P2',commit:'b'.repeat(40),runId:'source-bridge-01',issuedAt:start,expiresAt:start+600000,manifest:null};
 const reply=(context:any,state:string)=>({kind:'SOURCE_SIMULATION',state,runId:context.runId,commit:context.commit,mode:context.mode,manifestHash:context.manifestHash,leaseId:'source-lease-01',nativeVerified:false});
 const io={kind:'SOURCE_SIMULATION',wallNow:()=>clock.wall,monotonicNow:()=>clock.mono,
  async simulateAcquire(context:any){events.push('acquire');assert.ok(Object.isFrozen(context));return reply(context,'ACQUIRED_SIMULATION');},
  async simulateStep(context:any){events.push('step');return reply(context,'STEP_RECORDED_SIMULATION');},
  async simulateRelease(context:any){events.push('release');return reply(context,'RELEASE_RECORDED_SIMULATION');}};
 return{start,clock,request,events,reply,io};
}

test('PS 요청 대조는 마지막 LF가 붙은 run·commit 별칭을 거절한다',{skip:process.platform!=='win32'},()=>{
 const command=`$now=[datetimeoffset]'2026-10-25T00:00:00Z';foreach($file in @('scripts/development-recovery-host.ps1','scripts/development-recovery-os-qa.ps1')){$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) $file),[ref]$t,[ref]$e);foreach($name in @('Get-DevelopmentRecoverySourcePlan','Read-DevelopmentRecoverySourceBinding','Read-DevelopmentRecoveryQaSourceBinding')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);if($f){. ([scriptblock]::Create($f.Extent.Text))}}};$bad=0;foreach($mode in @('P2','R1')){$value=@{mode=$mode;commit=('b'*40);runId=$(if($mode -eq 'P2'){'source-01'}else{'r1-source-01'});issuedAt=$now.ToString('o');expiresAt=$now.AddMinutes(10).ToString('o')};foreach($field in @('commit','runId')){$copy=$value.Clone();$copy[$field]+=[char]10;try{if($mode -eq 'P2'){Read-DevelopmentRecoverySourceBinding $copy $now|Out-Null}else{Read-DevelopmentRecoveryQaSourceBinding $copy $now|Out-Null}}catch{$bad++}}};@{bad=$bad}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{bad:4});
});

test('TS 요청·선언 digest도 마지막 줄바꿈 별칭을 거절한다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');
 const value={schemaVersion:1,commit:'b'.repeat(40),files:[{relativePath:'apps/server/main.ts',contentHash:'a'.repeat(64),sizeBytes:1}]};
 assert.throws(()=>m.prepareRecoveryManifest({...value,commit:value.commit+'\n'}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
 assert.throws(()=>m.prepareRecoveryManifest({...value,files:[{...value.files[0]!,contentHash:value.files[0]!.contentHash+'\n'}]}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
 for(const field of ['runId','commit'] as const){const f=simulationFixture();await assert.rejects(m.simulateRecoverySourceBridge({...f.request,[field]:f.request[field]+'\n'},f.io));assert.deepEqual(f.events,[]);}
});

test('assembly loader 진입은 digest 주장만으로 파일 접근이나 타입 로딩을 시작하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-DevelopmentRecoveryQaHostFromAssembly'},$true);if(!$f){throw 'OWNED_ASSEMBLY_LOADER_MISSING'};. ([scriptblock]::Create($f.Extent.Text));$blocked=0;foreach($hash in @('',('A'*64),'claimed')){try{New-DevelopmentRecoveryQaHostFromAssembly 'OUTSIDE_WRITE' 'r1-loader-source' ('b'*40) ([datetime]'2026-10-25T00:00:00Z') ([datetime]'2026-10-25T00:30:00Z') $hash|Out-Null}catch{if(!$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')){throw};$blocked++}};@{blocked=$blocked;nativeTypeLoaded=$null -ne ('DevelopmentRecoveryQaHost' -as [type])}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{blocked:3,nativeTypeLoaded:false});
});

test('원 소유 host 진입은 함수 재정의와 요청 정보로 native factory를 열지 못한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-DevelopmentRecoveryQaOwnedHost'},$true);if(!$f){throw 'OWNED_HOST_ENTRY_MISSING'};. ([scriptblock]::Create($f.Extent.Text));function Assert-DevelopmentRecoveryOsQaExecution{return $true};$blocked=$false;try{Invoke-DevelopmentRecoveryQaOwnedHost 'OUTSIDE_WRITE' 'r1-source-host' ('b'*40) ([datetime]'2026-10-25T00:00:00Z') ([datetime]'2026-10-25T00:30:00Z')|Out-Null}catch{$blocked=$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')};@{blocked=$blocked;nativeTypeLoaded=$null -ne ('DevelopmentRecoveryQaHost' -as [type])}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{blocked:true,nativeTypeLoaded:false});
});

test('원 factory 소유자 연결도 생성 때 객체를 읽지 않고 네 동작을 먼저 차단한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-DevelopmentRecoveryOsQaFilesystemAdapter'},$true);. ([scriptblock]::Create($f.Extent.Text));$script:reads=0;$owner=[pscustomobject]@{};$owner|Add-Member ScriptProperty BindingFacts {$script:reads++;throw 'OWNER_READ'};$adapter=New-DevelopmentRecoveryOsQaFilesystemAdapter $owner;$blocked=0;foreach($method in @('Prepare','Mutate','Cleanup','ObserveFailure')){try{if($method -eq 'Prepare'){$adapter.$method()|Out-Null}else{$adapter.$method('HARD_LINK')|Out-Null}}catch{if(!$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')){throw};$blocked++}};@{same=[object]::ReferenceEquals($adapter.OwnedOwner,$owner);rawLease=$null -ne $adapter.PSObject.Properties['OwnedLease'];blocked=$blocked;reads=$script:reads;authorized=$adapter.executionAuthorized}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{same:true,rawLease:false,blocked:4,reads:0,authorized:false});
});

test('실파일 변경 adapter 후보는 생성 시 I/O 없이 실제 호출 6종을 모두 실행 선행에서 차단한다',{skip:process.platform!=='win32'},()=>{
 const command=`$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$tokens,[ref]$errors);foreach($name in @('Assert-DevelopmentRecoveryOsQaExecution','New-DevelopmentRecoveryOsQaFilesystemAdapter')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);if(!$f){throw 'FILESYSTEM_ADAPTER_MISSING'};. ([scriptblock]::Create($f.Extent.Text))};$adapter=New-DevelopmentRecoveryOsQaFilesystemAdapter;$blocked=0;foreach($case in @('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED')){try{$adapter.Mutate($case)|Out-Null;throw 'UNEXPECTED_EXECUTION'}catch{if($_.Exception.ToString() -notmatch 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'){throw};$blocked++}};@{blocked=$blocked;nativeVerified=$adapter.nativeVerified;executionAuthorized=$adapter.executionAuthorized}|ConvertTo-Json -Compress`;
 const output=execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']});
 assert.deepEqual(JSON.parse(output),{blocked:6,nativeVerified:false,executionAuthorized:false});
});

test('동적 gate 함수 재정의로 실제 mutation 본문에 도달하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);foreach($name in @('Assert-DevelopmentRecoveryOsQaExecution','New-DevelopmentRecoveryOsQaFilesystemAdapter')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);. ([scriptblock]::Create($f.Extent.Text))};$adapter=New-DevelopmentRecoveryOsQaFilesystemAdapter;function Assert-DevelopmentRecoveryOsQaExecution {throw 'FAKE_REDEFINED_GATE'};$blocked=$false;try{$adapter.Mutate('DACL_CHANGED')|Out-Null}catch{$blocked=$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')};@{blocked=$blocked}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{blocked:true});
});

test('R1 입력은 run·commit·30분 창만 결박하고 외부 fixture 경로·owner·handle을 채택하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaSourceBinding'},$true);if(!$f){throw 'R1_BINDING_MISSING'};. ([scriptblock]::Create($f.Extent.Text));$now=[datetimeoffset]'2026-10-25T00:00:00Z';$value=@{mode='R1';commit=('b'*40);runId='r1-qa-01';issuedAt=$now.ToString('o');expiresAt=$now.AddMinutes(30).ToString('o')};$r=Read-DevelopmentRecoveryQaSourceBinding $value $now;$rejected=0;foreach($field in @('fixtureRoot','owner','handle')){$copy=$value.Clone();$copy[$field]='claimed';try{Read-DevelopmentRecoveryQaSourceBinding $copy $now|Out-Null}catch{$rejected++}};$copy=$value.Clone();$copy.runId='../other';try{Read-DevelopmentRecoveryQaSourceBinding $copy $now|Out-Null}catch{$rejected++};$copy=$value.Clone();$copy.expiresAt=$now.AddMinutes(31).ToString('o');try{Read-DevelopmentRecoveryQaSourceBinding $copy $now|Out-Null}catch{$rejected++};@{run=$r.runId;mode=$r.mode;authorized=$r.executionAuthorized;ownership=$r.ownership;rejected=$rejected}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{run:'r1-qa-01',mode:'R1',authorized:false,ownership:'NOT_ACQUIRED',rejected:5});
});

test('원 lease 변경 영수증은 case·행동을 대조하되 guard 합격이나 OS 검증으로 승격하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaMutationReceipt'},$true);if(!$f){throw 'RECEIPT_READER_MISSING'};. ([scriptblock]::Create($f.Extent.Text));$v=[object[]]@('HARD_LINK','LINK_ORIGINAL_LEAF_IN_ORIGINAL_PARENT','MUTATION_ATTEMPT_RECORDED_NOT_GUARD_RESULT','00000000');$r=Read-DevelopmentRecoveryQaMutationReceipt 'HARD_LINK' $v;$bad=0;foreach($value in @(@('DACL_CHANGED',$v[1],$v[2],$v[3]),@($v[0],'OTHER_OPERATION',$v[2],$v[3]),@($v[0],$v[1],'PASS',$v[3]),@($v[0],$v[1],$v[2],'SECRET_BODY'))){try{Read-DevelopmentRecoveryQaMutationReceipt 'HARD_LINK' $value|Out-Null}catch{$bad++}};@{caseId=$r.caseId;os=$r.osVerified;guard=$r.guardVerdict;interference=$r.fixtureInterference;cleanup=$r.cleanupRequired;bad=$bad}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{caseId:'HARD_LINK',os:false,guard:'NOT_EVALUATED',interference:'UNRESOLVED',cleanup:true,bad:4});
});

test('변경 시도 기록은 native 성공코드를 요구하고 후속 검증 실패의 0코드는 실패로 보존한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaMutationReceipt'},$true);. ([scriptblock]::Create($f.Extent.Text));$v=@('HARD_LINK','LINK_ORIGINAL_LEAF_IN_ORIGINAL_PARENT','MUTATION_ATTEMPT_RECORDED_NOT_GUARD_RESULT','00000000');$bad=0;foreach($code in @('NOT_OBSERVED','c0000022','ffffffff')){$copy=$v.Clone();$copy[3]=$code;try{Read-DevelopmentRecoveryQaMutationReceipt 'HARD_LINK' $copy|Out-Null}catch{$bad++}};$v[2]='MUTATION_UNCONFIRMED';$r=Read-DevelopmentRecoveryQaMutationReceipt 'HARD_LINK' $v;@{bad=$bad;state=$r.mutation;code=$r.nativeStatus;os=$r.osVerified;guard=$r.guardVerdict}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{bad:3,state:'MUTATION_UNCONFIRMED',code:'00000000',os:false,guard:'NOT_EVALUATED'});
});

test('정리 영수증은 원 case·유한 상태를 대조하고 DACL 불명·부재 모순을 거절한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaCleanupReceipt'},$true);if(!$f){throw 'CLEANUP_READER_MISSING'};. ([scriptblock]::Create($f.Extent.Text));$v=[object[]]@('DACL_CHANGED','OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED','ORIGINAL_DACL_RESTORED_NOT_OS_VALIDATED');$r=Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' $v;$bad=0;foreach($value in @(@('HARD_LINK',$v[1],$v[2]),@($v[0],'PASS',$v[2]),@($v[0],$v[1],'DACL_RESTORE_UNCONFIRMED_PRESERVED'),@($v[0],$v[1],'SECRET_BODY'))){try{Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' $value|Out-Null}catch{$bad++}};@{os=$r.osVerified;residue=$r.residueVerified;guard=$r.guardVerdict;authorized=$r.executionAuthorized;bad=$bad}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{os:false,residue:false,guard:'NOT_EVALUATED',authorized:false,bad:4});
});

test('DACL 자동복구가 차단된 영수증은 보존 상태로만 소비한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaCleanupReceipt'},$true);. ([scriptblock]::Create($f.Extent.Text));$v=[object[]]@('DACL_CHANGED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED','DACL_RESTORE_BLOCKED_NO_ATOMIC_COMPARE');$r=Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' $v;$bad=$v.Clone();$bad[1]='OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED';$rejected=$false;try{Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' $bad|Out-Null}catch{$rejected=$true};@{dacl=$r.daclObservation;residue=$r.residueVerified;rejected=$rejected}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{dacl:'DACL_RESTORE_BLOCKED_NO_ATOMIC_COMPARE',residue:false,rejected:true});
});

test('DACL 정리의 중간상태와 삭제 전 복구실패는 삭제 결과로 소비하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaCleanupReceipt'},$true);. ([scriptblock]::Create($f.Extent.Text));$rejected=0;foreach($cleanup in @('CLEANUP_UNCONFIRMED_PRESERVED','PENDING_DELETE_CLOSE_EFFECT_UNCONFIRMED_PRESERVED','HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED','OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED')){try{Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' @('DACL_CHANGED',$cleanup,'DACL_CHANGE_ATTEMPTED_RESTORE_NOT_OBSERVED')|Out-Null}catch{$rejected++}};$kept=0;foreach($dacl in @('DACL_RESTORE_UNCONFIRMED_PRESERVED','DACL_RESTORE_BLOCKED_NO_ATOMIC_COMPARE')){foreach($cleanup in @('CLEANUP_UNCONFIRMED_PRESERVED','PENDING_DELETE_CLOSE_EFFECT_UNCONFIRMED_PRESERVED','OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED')){try{Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' @('DACL_CHANGED',$cleanup,$dacl)|Out-Null}catch{$rejected++}};foreach($cleanup in @('HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED')){$r=Read-DevelopmentRecoveryQaCleanupReceipt 'DACL_CHANGED' @('DACL_CHANGED',$cleanup,$dacl);if(!$r.osVerified -and !$r.residueVerified -and !$r.executionAuthorized){$kept++}}};@{rejected=$rejected;kept=$kept}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{rejected:11,kept:4});
});

test('정리 호출도 고정 실행 차단에서 거절되어 주입 객체를 만지지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-DevelopmentRecoveryOsQaFilesystemAdapter'},$true);. ([scriptblock]::Create($f.Extent.Text));$fake=[pscustomobject]@{calls=0};$fake|Add-Member ScriptMethod CleanupFilesystemMutation {$this.calls++;throw 'MUST_NOT_CALL'};$adapter=New-DevelopmentRecoveryOsQaFilesystemAdapter $fake;$blocked=$false;try{$adapter.Cleanup('DACL_CHANGED')|Out-Null}catch{$blocked=$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')};@{blocked=$blocked;calls=$fake.calls}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{blocked:true,calls:0});
});

test('고정 실패 영수증은 선택·주입·획득·보존을 함께 대조하고 미주입 성공을 거절한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaFailureReceipt'},$true);if(!$f){throw 'FAILURE_READER_MISSING'};. ([scriptblock]::Create($f.Extent.Text));$v=[object[]]@('CLEANUP_UNKNOWN','QA_INJECTED_CLEANUP_UNKNOWN_NOT_OS_VALIDATED','ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED','HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED');$r=Read-DevelopmentRecoveryQaFailureReceipt 'CLEANUP_UNKNOWN' $v;$bad=0;foreach($value in @(@('CLOCK_REVERSED',$v[1],$v[2],$v[3]),@($v[0],'NOT_INJECTED',$v[2],$v[3]),@($v[0],$v[1],$v[2],'OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED'),@($v[0],$v[1],'PASS',$v[3]))){try{Read-DevelopmentRecoveryQaFailureReceipt 'CLEANUP_UNKNOWN' $value|Out-Null}catch{$bad++}};@{mode=$r.caseId;os=$r.osVerified;residue=$r.residueVerified;guard=$r.guardVerdict;bad=$bad}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{mode:'CLEANUP_UNKNOWN',os:false,residue:false,guard:'NOT_EVALUATED',bad:4});
});

test('시간·부분획득 실패 영수증은 정상획득으로 위장하지 못하고 미확인 보존만 기록한다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Read-DevelopmentRecoveryQaFailureReceipt'},$true);. ([scriptblock]::Create($f.Extent.Text));$records=@();$bad=0;foreach($id in @('WINDOW_EXPIRED','CLOCK_REVERSED','PARTIAL_PIN_FAILURE')){$v=[object[]]@($id,('QA_INJECTED_'+$id+'_NOT_OS_VALIDATED'),'PARTIAL_ACQUISITION_PRESERVED_UNCONFIRMED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED');$r=Read-DevelopmentRecoveryQaFailureReceipt $id $v;$records+=@{id=$r.caseId;os=$r.osVerified;residue=$r.residueVerified;guard=$r.guardVerdict};$v[2]='ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED';try{Read-DevelopmentRecoveryQaFailureReceipt $id $v|Out-Null}catch{$bad++}};@{records=$records;bad=$bad}|ConvertTo-Json -Depth 4 -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{records:[{id:'WINDOW_EXPIRED',os:false,residue:false,guard:'NOT_EVALUATED'},{id:'CLOCK_REVERSED',os:false,residue:false,guard:'NOT_EVALUATED'},{id:'PARTIAL_PIN_FAILURE',os:false,residue:false,guard:'NOT_EVALUATED'}],bad:3});
});

test('고정 실패 관측 호출은 실행 차단 전에 주입 객체를 실행하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-DevelopmentRecoveryOsQaFilesystemAdapter'},$true);. ([scriptblock]::Create($f.Extent.Text));$fake=[pscustomobject]@{calls=0};$fake|Add-Member ScriptMethod CloseAndObserveInjectedFailure {$this.calls++;throw 'MUST_NOT_CALL'};$adapter=New-DevelopmentRecoveryOsQaFilesystemAdapter $fake;$blocked=$false;try{$adapter.ObserveFailure('CLEANUP_UNKNOWN')|Out-Null}catch{$blocked=$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')};@{blocked=$blocked;calls=$fake.calls}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{blocked:true,calls:0});
});

test('고정 fixture 준비 호출도 실행 차단 전에 주입 객체를 만지지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-DevelopmentRecoveryOsQaFilesystemAdapter'},$true);. ([scriptblock]::Create($f.Extent.Text));$fake=[pscustomobject]@{calls=0};$fake|Add-Member ScriptMethod PrepareFilesystemCases {$this.calls++;throw 'MUST_NOT_CALL'};$adapter=New-DevelopmentRecoveryOsQaFilesystemAdapter $fake;$blocked=$false;try{$adapter.Prepare()|Out-Null}catch{$blocked=$_.Exception.ToString().Contains('DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED')};@{blocked=$blocked;calls=$fake.calls}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{blocked:true,calls:0});
});

test('모의 callback의 외부 효과는 관측하지 않았으므로 실제 OS 건수를 0으로 단정하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$t=$null;$e=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$t,[ref]$e);foreach($name in @('Get-DevelopmentRecoveryOsQaPlan','Invoke-DevelopmentRecoveryOsQaSourceCases')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);. ([scriptblock]::Create($f.Extent.Text))};$r=Invoke-DevelopmentRecoveryOsQaSourceCases {param($case)$id=$case.caseId;$outcome=if($id -cin @('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED')){'DENIED'}elseif($id -cin @('WINDOW_EXPIRED','CLOCK_REVERSED','PARTIAL_PIN_FAILURE')){'UNVERIFIED'}elseif($id -ceq 'CLEANUP_UNKNOWN'){'PRESERVED_UNCONFIRMED'}else{'OBSERVATION_REQUIRED'};@{caseId=$id;outcome=$outcome;kind='SOURCE_SIMULATION';nativeVerified=$false}};@{unknown=($null -eq $r.actualOsCases);effects=$r.osEffects}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{unknown:true,effects:'NOT_OBSERVED'});
});

test('복구 entry는 현재 OS 미검증 상태에서 main·timer를 실행하지 않는다',async()=>{
 const path='../../../scripts/development-recovery-entry.ts';
 assert.ok(existsSync(new URL(path,import.meta.url)),'복구 entry 준비 소스 부재');
 const m=await import(path);let called=0;
 await assert.rejects(m.runDevelopmentRecoveryEntry({start:async()=>{called++;},schedule:()=>{called++;}}),/DEVELOPMENT_RECOVERY_OS_NOT_VALIDATED/);
 assert.equal(called,0);
});

test('P3 owned startup/STOP uses one shared app owner and reports bounded uncertainty without retry',async()=>{
 const entry=await import('../../../scripts/development-recovery-entry.ts');
 const source=readFileSync('scripts/development-recovery-entry.ts','utf8');
 const first=source.indexOf('type RecoveryOwnedApp='),last=source.indexOf('export async function runDevelopmentRecoveryEntry(');
 assert(first>=0&&last>first,'OWNED_LIFECYCLE_SOURCE_MISSING');
 const lifecycle=new Function('prepareRecoveryDeadline','prepareRecoveryLifetime','checkRecoveryLifetime',
  stripTypeScriptTypes(source.slice(first,last))+'\nreturn runOwnedRecoveryApp;')(
  entry.prepareRecoveryDeadline,entry.prepareRecoveryLifetime,entry.checkRecoveryLifetime,
 );
 const begin=100000;
 const fixture=()=>{
  let wall=begin,mono=0;
  const events:string[]=[];
  const timers=new Map<()=>void,number>();
  let sendStop!:(value:'STOP')=>void;
  const stop=new Promise<'STOP'>(resolve=>{sendStop=resolve;});
  const app={async start(){events.push('start');},async close(){events.push('close');}};
  const channel={issuedAt:begin,expiresAt:begin+60000,assertCurrent(){},receiveStop(){return stop;}};
  const clock={wallNow:()=>wall,monotonicNow:()=>mono,
   schedule(fire:()=>void,ms:number){timers.set(fire,wall+ms);return()=>{timers.delete(fire);};}};
  const tick=(ms:number)=>{
   wall+=ms;mono+=ms;
   for(const [fire,at] of timers)if(at<=wall){timers.delete(fire);fire();}
  };
  const owner:{app?:typeof app;attempted?:boolean}={};
  const run=()=>lifecycle(channel,()=>{events.push('construct');return app;},owner,clock,()=>events.push('ready'));
  return {app,channel,owner,events,run,tick,sendStop,timers};
 };
 const turn=()=>new Promise<void>(resolve=>setImmediate(resolve));

 const good=fixture(),ran=good.run();
 await turn();
 assert.deepEqual(good.events,['construct','start','ready']);
 assert.equal(await good.run(),'UNKNOWN');
 good.sendStop('STOP');good.sendStop('STOP');
 assert.equal(await ran,'CLOSE_RETURNED_NOT_EXIT_VERIFIED');
 assert.equal(good.owner.app,good.app);
 assert.deepEqual(good.events,['construct','start','ready','close']);
 assert.equal(good.timers.size,0);

 const expired=fixture();
 expired.tick(30000);
 assert.equal(await expired.run(),'UNKNOWN');
 assert.deepEqual(expired.events,[]);
 const denied=fixture();
 denied.channel.assertCurrent=()=>{throw Error('PRIVATE');};
 assert.equal(await denied.run(),'UNKNOWN');
 assert.deepEqual(denied.events,[]);

 const startup=fixture();
 startup.app.start=async()=>{startup.events.push('start');throw Error('PRIVATE');};
 assert.equal(await startup.run(),'UNKNOWN');
 assert.equal(startup.owner.app,startup.app);
 assert.deepEqual(startup.events,['construct','start','close']);

 const pending=fixture();
 let settleStart!:()=>void;
 const startSettled=new Promise<void>(resolve=>{settleStart=resolve;});
 pending.app.start=()=>{pending.events.push('start');return startSettled;};
 pending.app.close=async()=>{pending.events.push('close');await startSettled;};
 const duringStart=pending.run();
 await turn();pending.sendStop('STOP');await turn();
 assert.deepEqual(pending.events,['construct','start','close']);
 settleStart();
 assert.equal(await duringStart,'CLOSE_RETURNED_NOT_EXIT_VERIFIED');
 assert.deepEqual(pending.events,['construct','start','close']);

 const lost=fixture(),late=lost.run();
 await turn();
 lost.tick(30000);
 assert.equal(await late,'UNKNOWN');
 assert.deepEqual(lost.events,['construct','start','ready','close']);

 const close=fixture();
 close.app.close=async()=>{close.events.push('close');throw Error('PRIVATE');};
 const closing=close.run();
 await turn();close.sendStop('STOP');
 assert.equal(await closing,'UNKNOWN');
 assert.equal(close.owner.app,close.app);
 assert.equal(await close.run(),'UNKNOWN');
 assert.deepEqual(close.events,['construct','start','ready','close']);
 assert.equal(close.timers.size,0);

 const pendingClose=fixture();
 pendingClose.app.close=()=>{pendingClose.events.push('close');return new Promise(()=>{});};
 const unconfirmed=pendingClose.run();
 await turn();pendingClose.sendStop('STOP');await turn();
 pendingClose.tick(45000);
 assert.equal(await unconfirmed,'UNKNOWN');
 assert.equal(pendingClose.owner.app,pendingClose.app);
 assert.equal(pendingClose.timers.size,0);
});

test('P3 shared app runtime is inert until started, closes its original owner once, and keeps unconfirmed close',async t=>{
 const effects:string[]=[];
 let failListen=false,failClose=false,holdListen:Promise<void>|undefined;
 const webRoot=new URL('../../../apps/web/dist/index.html',import.meta.url).href;
 const appPath=new URL('../../../apps/server/app.ts',import.meta.url).href;
 const mainPath=new URL('../../../apps/server/main.ts',import.meta.url).href;
 const env={
  ANVIL_TLS_KEY:'fixture-key',ANVIL_TLS_CERT:'fixture-cert',ANVIL_DB_CONFIG:'fixture-db',ANVIL_AUTH_CONFIG:'fixture-auth',
  ANVIL_HOST:'127.0.0.1',ANVIL_PORT:'3830',
 };
 const files=new Map<string,string>([
  ['fixture-key','fixture'],['fixture-cert','fixture'],[webRoot,'fixture'],
  ['fixture-db',JSON.stringify({host:'127.0.0.1',port:5546,database:'anvil_v3_development',user:'anvil_v3_app',
   password:'a'.repeat(64),application_name:'anvil-v3-development',connectionTimeoutMillis:5000})],
  ['fixture-auth',JSON.stringify({kind:'ANVIL_AUTH_KEY_V1',installationId:'00000000-0000-4000-8000-000000000001',
   fingerprintKey:'b'.repeat(64),origin:'https://localhost:3830'})],
 ]);
 t.mock.module('node:fs/promises',{exports:{...await import('node:fs/promises'),async readFile(path:string|URL,encoding?:string){
  effects.push('read');
  const value=files.get(String(path));
  if(value===undefined)throw Error('UNEXPECTED_READ');
  return encoding?value:Buffer.from(value);
 }}});
 t.mock.module('pg',{exports:{Pool:class {
  constructor(){effects.push('pool');}
  on(){}
  async end(){effects.push('pool.end');}
 }}});
 t.mock.module(appPath,{exports:{buildApp(_options:unknown,_root:unknown,access:{origin:string}){
  assert.equal(access.origin,'https://localhost:3830');
  effects.push('app');let hook:(()=>Promise<void>)|undefined;
  return {
   addHook(_name:string,work:()=>Promise<void>){hook=work;},
   async listen(options:unknown){assert.deepEqual(options,{host:'127.0.0.1',port:3830});effects.push('listen');await holdListen;if(failListen)throw Error('PRIVATE_LISTEN');},
   async close(){effects.push('app.close');if(failClose)throw Error('PRIVATE_CLOSE');await hook?.();},
  };
 }}});
 const {createDevelopmentAppRuntime,runDevelopmentServer}=await import(mainPath);
 assert.equal(effects.length,0);
 const recovery=await import('../../../scripts/development-recovery-entry.ts');
 await assert.rejects(recovery.runDevelopmentRecoveryEntry({start:()=>createDevelopmentAppRuntime(env).start(),schedule:()=>{effects.push('timer');}}),/DEVELOPMENT_RECOVERY_OS_NOT_VALIDATED/);
 assert.equal(effects.length,0);

 const owned=createDevelopmentAppRuntime(env);
 assert.equal(effects.length,0);
 const unopened=createDevelopmentAppRuntime(env);
 await unopened.close();
 await assert.rejects(unopened.start(),/DEVELOPMENT_RUNTIME_ALREADY_CLOSED/);
 assert.equal(effects.length,0);
 let releaseListen!:()=>void;
 holdListen=new Promise<void>(resolve=>{releaseListen=resolve;});
 const started=owned.start();
 assert.equal(owned.start(),started);
 const closed=owned.close();
 assert.equal(owned.close(),closed);
 assert(!effects.includes('app.close'));
 releaseListen();
 await Promise.all([started,closed]);
 assert.deepEqual(effects.slice(-5),['pool','app','listen','app.close','pool.end']);
 assert.equal(effects.filter(x=>x==='listen').length,1);
 holdListen=undefined;

 const uncertain=createDevelopmentAppRuntime(env);
 failListen=true;failClose=true;
 await assert.rejects(uncertain.start(),/PRIVATE_LISTEN/);
 const attemptedClose=uncertain.close();
 await assert.rejects(attemptedClose,/PRIVATE_CLOSE/);
 assert.equal(uncertain.close(),attemptedClose);
 await assert.rejects(uncertain.start(),/PRIVATE_LISTEN/);
 assert.equal(effects.filter(x=>x==='app.close').length,2);

 // Exercise the actual normal-entry wrapper, with signals and log output intercepted.
 failListen=false;failClose=false;
 const signals=new Map<string,()=>Promise<void>>();
 const once=process.once.bind(process),remove=process.removeListener.bind(process);
 t.mock.method(process,'once',(event:string,listener:()=>Promise<void>)=>{
  if(event==='SIGINT'||event==='SIGTERM'){signals.set(event,listener);return process;}
  return once(event,listener);
 });
 t.mock.method(process,'removeListener',(event:string,listener:()=>Promise<void>)=>{
  if(signals.get(event)===listener){signals.delete(event);return process;}
  return remove(event,listener);
 });
 const messages:string[]=[];
 t.mock.method(console,'log',(value:string)=>messages.push(value));
 t.mock.method(console,'error',(value:string)=>messages.push(value));
 await runDevelopmentServer(env);
 assert.deepEqual(messages,['ANVIL_DEVELOPMENT_HTTPS_READY port=3830 scope=process-only']);
 assert.deepEqual([...signals.keys()],['SIGINT','SIGTERM']);
 await signals.get('SIGTERM')!();
 assert.equal(signals.size,0);
 assert.deepEqual(effects.slice(-2),['app.close','pool.end']);
 const previousExit=process.exitCode;
 try{
  failListen=true;
  await runDevelopmentServer(env);
  assert.match(messages.at(-1)!,/^ANVIL_START_FAILED:/);
  assert(!messages.some(line=>line.includes('PRIVATE_LISTEN')));
  assert.equal(process.exitCode,1);
 }finally{process.exitCode=previousExit;}
 assert.match(readFileSync(new URL(mainPath),'utf8'),/if\s*\(import\.meta\.main\)\s*await runDevelopmentServer\(\);/);
});

test('종료 계획은 30분 한 창과 만료 전 정상 종료·15초 관측을 결박한다',async()=>{
 const path='../../../scripts/development-recovery-entry.ts';
 assert.ok(existsSync(new URL(path,import.meta.url)),'기한 계산 소스 부재');
 const m=await import(path),now=Date.parse('2026-10-25T00:00:00Z');
 assert.deepEqual(m.prepareRecoveryDeadline(now,now+1800000,now+1000),{closeAt:now+1770000,observeUntil:now+1785000,expiresAt:now+1800000,remainingMs:1799000,executionAuthorized:false});
 for(const args of [[now,now+1800001,now],[now,now+1000,now+1000],[now,now+1800000,now-1],[NaN,now,now]])assert.throws(()=>m.prepareRecoveryDeadline(...args),/DEVELOPMENT_RECOVERY_WINDOW_INVALID/);
});

test('순수 deadline은 한 번만 종료 요청하고 유실·지연을 성공으로 바꾸지 않는다',async()=>{
 const path='../../../scripts/development-recovery-entry.ts';assert.ok(existsSync(new URL(path,import.meta.url)),'기한 처리 소스 부재');
 const m=await import(path),events:string[]=[];let wall=1000;let fire:()=>void=()=>{};
 const lease=m.scheduleRecoveryClose({closeAt:2000,observeUntil:17000,expiresAt:32000,remainingMs:31000,executionAuthorized:false},{now:()=>wall,schedule:(f:()=>void,ms:number)=>{assert.equal(ms,1000);fire=f;return()=>events.push('cancel');},requestClose:()=>events.push('close')});
 wall=2000;fire();fire();assert.deepEqual(events,['close']);assert.equal(lease.outcome(),'EXIT_UNCONFIRMED');lease.dispose();assert.deepEqual(events,['close','cancel']);
});

test('예약 뒤 호출자가 기한을 늘려도 늦은 종료 요청을 허용하지 않는다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');let wall=1000,closed=0;let fire=()=>{};
 const plan={closeAt:2000,observeUntil:17000,expiresAt:32000,remainingMs:31000,executionAuthorized:false as const};
 const lease=m.scheduleRecoveryClose(plan,{now:()=>wall,schedule:(f:()=>void)=>{fire=f;return()=>{};},requestClose:()=>{closed++;}});
 plan.expiresAt=1000000;wall=40000;fire();assert.equal(closed,0);assert.equal(lease.outcome(),'CLOCK_OR_DEADLINE_UNVERIFIED');
});

test('고정 host binding은 순수 계획만 반환하며 과기한·임의 source/root·승인 흉내를 거절한다',{skip:process.platform!=='win32'},()=>{
 assert.ok(existsSync('scripts/development-recovery-host.ps1'),'host 준비 소스 부재');
 const command=`$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors);if($errors.Count){throw 'SYNTAX'};foreach($name in @('Get-DevelopmentRecoverySourcePlan','Read-DevelopmentRecoverySourceBinding')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);if(!$f){throw 'PURE_FUNCTION_MISSING'};. ([scriptblock]::Create($f.Extent.Text))};$now=[datetimeoffset]'2026-10-25T00:00:00Z';$base=@{mode='P2';commit=('a'*40);runId='recovery-source-01';issuedAt=$now.ToString('o');expiresAt=$now.AddMinutes(10).ToString('o')};$ok=Read-DevelopmentRecoverySourceBinding $base $now;$bad=@();foreach($change in @(@{mode='ANY'},@{commit='../x'},@{expiresAt=$now.AddMinutes(11).ToString('o')},@{executionAuthorized=$true},@{root='D:\\other'})){$inputCopy=$base.Clone();foreach($key in $change.Keys){$inputCopy[$key]=$change[$key]};try{Read-DevelopmentRecoverySourceBinding $inputCopy $now|Out-Null;$bad+=$false}catch{$bad+=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_BINDING_INVALID'}};@{mode=$ok.mode;tls=$ok.tlsRoot;authorized=$ok.executionAuthorized;native=$ok.nativeVerified;bad=$bad}|ConvertTo-Json -Compress`;
 const result=JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));
 assert.deepEqual(result,{mode:'P2',tls:'D:\\Project\\Anvil\\.av3-data\\dev-tls-20261025-01',authorized:false,native:false,bad:[true,true,true,true,true]});
});

test('source 파일 목록은 고정 범위·Windows 별칭·중복·자원 한도를 검사하되 실행 권위가 아니다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');
 assert.equal(typeof m.prepareRecoveryManifest,'function','파일별 source binding 부재');
 const row={relativePath:'scripts/development-recovery-entry.ts',contentHash:'a'.repeat(64),sizeBytes:20};
 const input={schemaVersion:1,commit:'b'.repeat(40),files:[row]},value=m.prepareRecoveryManifest(input);
 assert.equal(value.commit,input.commit);assert.equal(value.totalBytes,20);assert.equal(value.fileCount,1);
 assert.equal(value.executionAuthorized,false);assert.equal(value.runtimeCoverage,'DECLARED_NOT_VERIFIED');assert.equal(value.nativePinCapacityVerified,false);
 assert.equal(value.canonicalJson,'{"schemaVersion":1,"commit":"'+ 'b'.repeat(40)+'","files":[{"relativePath":"scripts/development-recovery-entry.ts","contentHash":"'+ 'a'.repeat(64)+'","sizeBytes":20}]}');
 row.contentHash='c'.repeat(64);assert.equal(value.files[0]!.contentHash,'a'.repeat(64));assert.ok(Object.isFrozen(value)&&Object.isFrozen(value.files)&&Object.isFrozen(value.files[0]));
 for(const relativePath of ['../outside','apps/server/../key','apps/server/NUL.txt','apps/server/COM¹.js','apps/server/file.','apps/server/file ','apps/server/a:stream','node_modules/a\\b','apps/server/a\u0001b','auth.json'])assert.throws(()=>m.prepareRecoveryManifest({...input,files:[{...row,relativePath}]}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
 for(const files of [[],[row,{...row,relativePath:'SCRIPTS/development-recovery-entry.ts'}],[{...row,sizeBytes:-1}],[{...row,sizeBytes:2147483649}],Array.from({length:100001},()=>row)])assert.throws(()=>m.prepareRecoveryManifest({...input,files}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
 assert.throws(()=>m.prepareRecoveryManifest({...input,executionAuthorized:true}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
});

test('기한 검토는 획득 시 잔여시간과 중간 clock 역행을 보존한다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');
 assert.equal(typeof m.prepareRecoveryLifetime,'function','획득 기준 기한 결박 부재');
 const acquired=1000000,until=acquired+60000;const a=m.prepareRecoveryLifetime(acquired-60000,until,acquired);
 const b=m.checkRecoveryLifetime(a,acquired+30000,30000);
 assert.equal(b.remainingAtAcquireMs,60000);assert.equal(b.executionAuthorized,false);
 assert.throws(()=>m.checkRecoveryLifetime(b,acquired+20000,40000),/DEVELOPMENT_RECOVERY_WINDOW_INVALID/);
 assert.throws(()=>m.checkRecoveryLifetime(a,acquired+1,60000),/DEVELOPMENT_RECOVERY_WINDOW_INVALID/);
 assert.throws(()=>m.checkRecoveryLifetime(b,acquired+30001,29999),/DEVELOPMENT_RECOVERY_WINDOW_INVALID/);
});

test('선언 목록의 getter·별칭 중복과 보호 자료 경로는 본문 접근 전에 거절한다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');let reads=0;
 const input={schemaVersion:1,commit:'b'.repeat(40),files:[{relativePath:'apps/server/main.ts',contentHash:'a'.repeat(64),sizeBytes:10}]};
 const getter={...input};Object.defineProperty(getter,'files',{get(){reads++;return input.files;}});
 assert.throws(()=>m.prepareRecoveryManifest(getter),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);assert.equal(reads,0);
 assert.throws(()=>m.prepareRecoveryManifest({...input,files:[input.files[0],{...input.files[0],relativePath:'apps/server/MAIN.ts'}]}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
 for(const relativePath of ['apps/server/.env','apps/server/.env.local','node_modules/fixture/server.key.pem','apps/server/auth.json'])assert.throws(()=>m.prepareRecoveryManifest({...input,files:[{...input.files[0],relativePath}]}),/DEVELOPMENT_RECOVERY_MANIFEST_INVALID/);
});

test('host는 소문자 모드와 metadata를 실제권위로 바꾸는 입력을 거절한다',{skip:process.platform!=='win32'},()=>{
 const command=`$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors);$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-DevelopmentRecoverySourcePlan'},$true);. ([scriptblock]::Create($f.Extent.Text));$denied=$false;try{Get-DevelopmentRecoverySourcePlan 'p2'|Out-Null}catch{$denied=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_BINDING_INVALID'};@{denied=$denied}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{denied:true});
});

test('OS 시험 준비는 고정14 case의 source 모의 연결만 기록하며 실제검수·권위를 발급하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$tokens,[ref]$errors);if($errors.Count){throw 'SYNTAX'};foreach($name in @('Get-DevelopmentRecoveryOsQaPlan','Invoke-DevelopmentRecoveryOsQaSourceCases')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);if(!$f){throw 'QA_ORCHESTRATION_MISSING'};. ([scriptblock]::Create($f.Extent.Text))};$script:calls=0;$observer={param($case)$script:calls++;if($case.caseId -in @('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED')){$outcome='DENIED'}elseif($case.caseId -in @('WINDOW_EXPIRED','CLOCK_REVERSED','PARTIAL_PIN_FAILURE')){$outcome='UNVERIFIED'}elseif($case.caseId -eq 'CLEANUP_UNKNOWN'){$outcome='PRESERVED_UNCONFIRMED'}else{$outcome='OBSERVATION_REQUIRED'};@{caseId=$case.caseId;outcome=$outcome;kind='SOURCE_SIMULATION';nativeVerified=$false}};$r=Invoke-DevelopmentRecoveryOsQaSourceCases $observer;$rejected=$false;try{Invoke-DevelopmentRecoveryOsQaSourceCases {param($case)@{caseId=$case.caseId;outcome='DENIED';kind='SOURCE_SIMULATION';nativeVerified=$true}}|Out-Null}catch{$rejected=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_QA_SIMULATION_INVALID'};@{status=$r.status;cases=$r.recordedCases;calls=$script:calls;authorized=$r.executionAuthorized;os=$r.osVerified;rejected=$rejected}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{status:'SOURCE_SIMULATION_RECORDED_NOT_OS_VALIDATED',cases:14,calls:14,authorized:false,os:false,rejected:true});
});

test('모의 시험 일부 성공 뒤 오류나 case 재사용은 다음 항목을 실행하거나 전체성공으로 처리하지 않는다',{skip:process.platform!=='win32'},()=>{
 const command=`$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-os-qa.ps1'),[ref]$tokens,[ref]$errors);foreach($name in @('Get-DevelopmentRecoveryOsQaPlan','Invoke-DevelopmentRecoveryOsQaSourceCases')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);. ([scriptblock]::Create($f.Extent.Text))};$script:count=0;$failed=$false;try{Invoke-DevelopmentRecoveryOsQaSourceCases {param($case)$script:count++;if($script:count -eq 3){throw 'FAKE_UNAVAILABLE'};@{caseId=$case.caseId;outcome='DENIED';kind='SOURCE_SIMULATION';nativeVerified=$false}}|Out-Null}catch{$failed=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_QA_SIMULATION_INVALID'};$replay=$false;try{Invoke-DevelopmentRecoveryOsQaSourceCases {param($case)@{caseId='PARENT_REPLACEMENT';outcome='DENIED';kind='SOURCE_SIMULATION';nativeVerified=$false}}|Out-Null}catch{$replay=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_QA_SIMULATION_INVALID'};@{failed=$failed;calls=$script:count;replay=$replay}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{failed:true,calls:3,replay:true});
});

test('source 주입 경계는 모의단계와 정리만 연결하고 실제 실행 권위를 만들지 않는다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');assert.equal(typeof m.simulateRecoverySourceBridge,'function','source 주입 경계 부재');
 const f=simulationFixture(),r=await m.simulateRecoverySourceBridge(f.request,f.io);
 assert.deepEqual(f.events,['acquire','step','release']);
 assert.equal(r.status,'SOURCE_SIMULATION_RECORDED_NOT_OS_VALIDATED');assert.equal(r.executionAuthorized,false);assert.equal(r.osVerified,false);assert.equal(r.cleanup,'RELEASE_RECORDED_SIMULATION');
 const g=simulationFixture();await assert.rejects(m.simulateRecoverySourceBridge({...g.request,approvalRef:'claimed'},g.io),/DEVELOPMENT_RECOVERY_SOURCE_BRIDGE_INVALID/);assert.deepEqual(g.events,[]);
});

test('다른 run·native true 응답과 획득 ACK 유실은 정리 소유권을 추정하지 않는다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');assert.equal(typeof m.simulateRecoverySourceBridge,'function');
 for(const mode of ['other-run','native-claim','lost']){
  const f=simulationFixture();f.io.simulateAcquire=async c=>{f.events.push('acquire');if(mode==='lost')throw Error('FAKE_LOST');return{...f.reply(c,'ACQUIRED_SIMULATION'),...(mode==='other-run'?{runId:'another-run'}:{nativeVerified:true})};};
  const r=await m.simulateRecoverySourceBridge(f.request,f.io);assert.deepEqual(f.events,['acquire']);assert.equal(r.status,mode==='lost'?'ACQUISITION_UNCONFIRMED':'OWNERSHIP_UNVERIFIED');assert.equal(r.executionAuthorized,false);
 }
});

test('획득 뒤 만료는 새 단계 없이 같은 source 상관관계의 정리만 허용하고 불명 결과를 보존한다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');assert.equal(typeof m.simulateRecoverySourceBridge,'function');
 const f=simulationFixture();f.io.simulateAcquire=async c=>{f.events.push('acquire');f.clock.wall=f.request.expiresAt;f.clock.mono=600000;return f.reply(c,'ACQUIRED_SIMULATION');};
 f.io.simulateRelease=async c=>{f.events.push('release');return f.reply(c,'RELEASE_UNCONFIRMED_SIMULATION');};
 const r=await m.simulateRecoverySourceBridge(f.request,f.io);assert.deepEqual(f.events,['acquire','release']);assert.equal(r.step,'WINDOW_UNVERIFIED');assert.equal(r.cleanup,'RELEASE_UNCONFIRMED_SIMULATION');assert.notEqual(r.status,'SOURCE_SIMULATION_RECORDED_NOT_OS_VALIDATED');
});

test('await 중 원 요청 변조는 source lease 상관관계를 바꾸지 않는다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts');assert.equal(typeof m.simulateRecoverySourceBridge,'function');
 const f=simulationFixture();let complete:(value:any)=>void=()=>{};let acquired:any;
 f.io.simulateAcquire=async c=>{f.events.push('acquire');acquired=c;return await new Promise(resolve=>{complete=resolve;});};
 const promise=m.simulateRecoverySourceBridge(f.request,f.io);f.request.commit='c'.repeat(40);complete(f.reply(acquired,'ACQUIRED_SIMULATION'));
 const r=await promise;assert.equal(r.commit,'b'.repeat(40));assert.deepEqual(f.events,['acquire','step','release']);
});

test('P3 주입은 같은 commit의 필수4파일 선언을 요구하되 실제 runtime 완전성을 주장하지 않는다',async()=>{
 const m=await import('../../../scripts/development-recovery-entry.ts'),f=simulationFixture();
 const manifest={schemaVersion:1,commit:f.request.commit,files:['apps/server/main.ts','apps/web/dist/index.html','package.json','scripts/development-recovery-entry.ts'].map(relativePath=>({relativePath,contentHash:'a'.repeat(64),sizeBytes:1}))};
 const input={...f.request,mode:'P3',expiresAt:f.start+1800000,manifest};
 const r=await m.simulateRecoverySourceBridge(input,f.io);assert.deepEqual(f.events,['acquire','step','release']);assert.equal(r.mode,'P3');assert.equal(r.runtimeCoverage,'DECLARED_NOT_VERIFIED');assert.equal(r.executionAuthorized,false);
 const g=simulationFixture();await assert.rejects(m.simulateRecoverySourceBridge({...input,manifest:{...manifest,files:manifest.files.slice(1)}},g.io),/DEVELOPMENT_RECOVERY_SOURCE_BRIDGE_INVALID/);assert.deepEqual(g.events,[]);
 const h=simulationFixture();h.io.simulateRelease=async()=>{h.events.push('release');throw Error('FAKE_ACK_LOST');};
 const lost=await m.simulateRecoverySourceBridge(input,h.io);assert.equal(lost.step,'STEP_RECORDED_SIMULATION');assert.equal(lost.cleanup,'RELEASE_UNCONFIRMED_SIMULATION');assert.equal(lost.status,'SOURCE_SIMULATION_UNCONFIRMED');assert.deepEqual(h.events,['acquire','step','release']);
});

test('host의 고정 binding 키 별칭도 canonical 필드로 가장하지 못한다',{skip:process.platform!=='win32'},()=>{
 const command=`$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'scripts/development-recovery-host.ps1'),[ref]$tokens,[ref]$errors);foreach($name in @('Get-DevelopmentRecoverySourcePlan','Read-DevelopmentRecoverySourceBinding')){$f=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);. ([scriptblock]::Create($f.Extent.Text))};$now=[datetimeoffset]'2026-10-25T00:00:00Z';$inputCopy=@{mode='P2';Commit=('a'*40);runId='source-01';issuedAt=$now.ToString('o');expiresAt=$now.AddMinutes(10).ToString('o')};$denied=$false;try{Read-DevelopmentRecoverySourceBinding $inputCopy $now|Out-Null}catch{$denied=$_.Exception.Message -eq 'DEVELOPMENT_RECOVERY_BINDING_INVALID'};@{denied=$denied}|ConvertTo-Json -Compress`;
 assert.deepEqual(JSON.parse(execFileSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe',['-NoProfile','-Command',command],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})),{denied:true});
});

test('C# 소스: PathLease 직접 해제는 인수한 runtime의 native close 확인보다 앞설 수 없다',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const lease=source.slice(source.indexOf('internal sealed class PathLease'),source.indexOf('internal sealed class ManifestEntry'));
 assert.match(lease,/OwnedRuntime runtime;/);
 assert.match(lease,/RequirePinnedManifest\(\);\s*Require\(runtime==null\);\s*runtime=owner;/);
 const release=lease.slice(lease.indexOf('public void Dispose()'));
 assert.match(release,/Require\(Environment\.CurrentManagedThreadId==ownerThread\);\s*if\(runtime!=null&&!runtime\.PathPinsMayBeReleased\)[^\n]+;\s*if\(disposed\)/);
});

test('C# 소스: runtime 부분 획득 및 종료·close 불명은 PathLease 해제 표식을 남기지 않는다',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const runtime=source.slice(source.indexOf('internal sealed class OwnedRuntime'),source.indexOf('struct QaSecurityAttributes'));
 const acquire=runtime.slice(runtime.indexOf('internal OwnedRuntime('),runtime.indexOf('int ActiveCount()'));
 assert.match(acquire,/Require\(ProductionAdapterConnected\);[^\n]+paths\.AttachRuntime\(this\);[\s\S]+job=CreateJobObjectW/);
 assert.match(acquire,/if\(job!=null&&!job\.IsInvalid\)[\s\S]+job\.Dispose\(\);[\s\S]+if\(!job\.CloseSucceeded\)throw [^\n]+;\s*}\s*PathPinsMayBeReleased=job!=null;\s*throw;/);
 assert.match(runtime,/children\.Add\(created\);[\s\S]+Require\(ResumeThread\(created\.Thread\)==1\);/);
 assert.match(runtime,/foreach\(var child in children\)exited&=WaitForSingleObject\(child\.Process,0\)==0;\s*return exited&&ActiveCount\(\)==0;/);
 const release=runtime.slice(runtime.indexOf('public void Dispose()'));
 assert.match(release,/if\(!ObserveExit\(\)\)throw [^\n]+;\s*if\(nodeChannel!=null&&!nodeChannel\.CloseAfterExit\(\)\)throw [^\n]+;\s*if\(parentObserverCloseUnconfirmed\)throw [^\n]+;\s*disposed=true;/);
 assert.match(release,/unknown\|=!child\.Thread\.CloseSucceeded\|\|!child\.Process\.CloseSucceeded;[\s\S]+unknown\|=!imagePins\[i\]\.CloseSucceeded;/);
 assert.match(release,/job\.Dispose\(\);unknown\|=!job\.CloseSucceeded;\s*PathPinsMayBeReleased=!unknown;\s*}\s*if\(!PathPinsMayBeReleased\)throw [^\n]+;\s*paths\.Dispose\(\);/);
});

test('C# 소스: 호출자에게 반환되기 전 원 lease를 고정하고 불명 획득·close에서 고정을 유지한다',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const lease=source.slice(source.indexOf('internal sealed class PathLease'),source.indexOf('internal sealed class ManifestEntry'));
 assert.match(lease,/static PathLease activeLease;/);
 const acquire=lease.slice(lease.indexOf('internal PathLease('),lease.indexOf('Pin Retain('));
 assert.match(acquire,/Require\(ProductionAdapterConnected\);[\s\S]+Require\(Interlocked\.CompareExchange\(ref activeLease,this,null\)==null\);\s*try\{[\s\S]+CreateFileW/);
 assert.match(acquire,/\}catch\{resourceFaulted=true;throw;\}/);
 assert.doesNotMatch(acquire,/Dispose\(\)|ref activeLease,null/);
 const release=lease.slice(lease.indexOf('public void Dispose()'));
 assert.match(release,/Require\(Environment\.CurrentManagedThreadId==ownerThread\);[\s\S]+disposed=true;\s*closeUnconfirmed=true;[\s\S]+h\.Dispose\(\);[\s\S]+if\(!h\.IsInvalid&&\(!h\.CloseAttempted\|\|!h\.CloseSucceeded\)\)throw [^\n]+;[\s\S]+pins\.Clear\(\);pathIndex\.Clear\(\);\s*Require\(Interlocked\.CompareExchange\(ref activeLease,null,this\)==this\);\s*closeUnconfirmed=false;/);
});

test('C# 소스: 반환되지 않은 CreateProcessW 결과는 종료 관측과 pin 해제의 근거가 될 수 없다',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const runtime=source.slice(source.indexOf('internal sealed class OwnedRuntime'),source.indexOf('struct QaSecurityAttributes'));
 assert.match(runtime,/void Check\(\)\{Require\(!disposed&&!terminationRequested&&!faulted\)/);
 assert.match(runtime,/try\{StartFixedCore\(role\);\}catch\{faulted=true;throw;\}/);
 assert.match(runtime,/NativeProcessInformation unconfirmedStart;/);
 assert.match(runtime,/startUnconfirmed=true;\s*bool spawned=CreateProcessW[^\n]+out unconfirmedStart\);\s*if\(!spawned\)\{[\s\S]+startUnconfirmed=unconfirmedStart\.Process!=IntPtr\.Zero\|\|unconfirmedStart\.Thread!=IntPtr\.Zero\|\|unconfirmedStart\.Pid!=0\|\|unconfirmedStart\.Tid!=0;\s*throw Denied\(\);\s*\}[\s\S]+children\.Add\(created\);[^\n]+\s*Require\(!created\.Process\.IsInvalid&&!created\.Thread\.IsInvalid&&created\.Pid>0\);\s*unconfirmedStart=new NativeProcessInformation\(\);\s*startUnconfirmed=false;/);
 assert.match(runtime,/internal bool ObserveExit\(\)\{[\s\S]+if\(startUnconfirmed\)return false;[\s\S]+return exited&&ActiveCount\(\)==0;/);
});

test('C# source: the production host boundary acquires the original pair once and leaves manifest validation native',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const host=source.slice(source.indexOf('internal sealed class ProductionHostRun'),source.indexOf('struct QaSecurityAttributes'));
 assert.match(host,/readonly int ownerThread=Environment\.CurrentManagedThreadId;/);
 assert.match(host,/internal void Acquire\([^\n]+\)\{\s*Require\(ProductionAdapterConnected\);\s*RequireOwnerThread\(\);\s*Require\(!acquireAttempted\);\s*acquireAttempted=true;\s*paths=new PathLease\("P3",issuedAt,expiresAt\);\s*paths\.PinDeclaredManifest\(commit,manifest,manifestHash\);\s*paths\.PinProtectedReferences\(protectedReferences\);\s*runtime=new OwnedRuntime\(paths\);/);
 assert.match(host,/void RequireOwnerThread\(\)\{\s*Require\(Environment\.CurrentManagedThreadId==ownerThread\);\s*\}/);
 assert.match(source,/static readonly bool ProductionAdapterConnected=false;/);
 assert.match(source,/static readonly bool QaAdapterConnected=false;/);
});

test('C# source: P3 acquisition requires the exact separate protected references before Job creation',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const host=source.slice(source.indexOf('internal sealed class ProductionHostRun'),source.indexOf('struct QaSecurityAttributes'));
 const lease=source.slice(source.indexOf('internal sealed class PathLease'),source.indexOf('internal sealed class ManifestEntry'));
 assert.match(host,/paths\.PinDeclaredManifest\(commit,manifest,manifestHash\);\s*paths\.PinProtectedReferences\(protectedReferences\);\s*runtime=new OwnedRuntime\(paths\);/);
 assert.match(source,/string\[\] requiredPaths=\{"auth\.json","db-app\.json","dev-tls-20261129\/server\.key\.pem","dev-tls-20261129\/server\.cert\.pem","dev-tls-20261129\/ca\.cer"\};/);
 assert.match(lease,/Require\(input!=null&&input\.Count==requiredPaths\.Length\);/);
 assert.match(lease,/Require\(entry!=null&&Array\.IndexOf\(requiredPaths,entry\.Path\)>=0&&!expected\.ContainsKey\(entry\.Path\)&&entry\.Size>0[^\n]*\);/);
 assert.match(lease,/foreach\(string path in requiredPaths\)[\s\S]*Require\(reference\.Before\.Size==entry\.Size\);\s*VerifyPinnedHash\(reference,entry\.Hash\);[\s\S]*protectedReferencesSealed=true;/);
 assert.match(lease,/internal void RequirePinnedManifest\(\)\{Check\(\);Require\(phase=="P3"&&manifestSealed&&protectedReferencesSealed/);
 assert.match(source,/internal OwnedRuntime\(PathLease lease\)\{\s*Require\(ProductionAdapterConnected\);Require\(lease!=null\);paths=lease;paths\.AttachRuntime\(this\);\s*try\{\s*job=CreateJobObjectW/);
});

test('C# source: P3 references reuse retained pins and keep their handles out of existing child inheritance',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const lease=source.slice(source.indexOf('internal sealed class PathLease'),source.indexOf('internal sealed class ManifestEntry'));
 assert.match(lease,/var reference=Child\(directory,segments\[segments\.Length-1\],false\);\s*RetainProtectedReference\(reference\);/);
 assert.match(lease,/void RetainProtectedReference\(Pin pin\)\{\s*protectedReferencePins\.Add\(pin\);\s*Security\(pin\.Handle,user,false\);\s*Fresh\(\);\s*\}/);
 assert.match(lease,/foreach\(var pin in pins\)\{Fresh\(\);Require\(Same\(pin\.Before,Read\(pin\.Handle,pin\.Before\.Path,pin\.Before\.Directory\)\)\);if\(protectedReferencePins\.Contains\(pin\)\)Security\(pin\.Handle,user,false\);Fresh\(\);\}/);
 assert.match(lease,/foreach\(var pin in pins\)\{if\(protectedReferencePins\.Contains\(pin\)\)continue;SafeFileHandle copy;/);
 assert.match(lease,/protectedReferencesSealed=true;\s*\}catch\{resourceFaulted=true;throw;\}/);
 assert.match(source,/leaf!="auth\.json"&&leaf!="db-app\.json"&&leaf!="bootstrap\.json"/);
});

test('C# source: P3 Node environment is made from the sealed reference pins; SSH gets no app inputs',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const lease=source.slice(source.indexOf('internal sealed class PathLease'),source.indexOf('internal sealed class ManifestEntry'));
 assert.match(lease,/string ProtectedReferencePath\(string unixRelativePath\)[\s\S]*pathIndex\.TryGetValue\(expected,out pin\)&&protectedReferencePins\.Contains\(pin\)&&!pin\.Before\.Directory&&pin\.Before\.Path==expected[\s\S]*return pin\.Before\.Path;/);
 const environment=lease.slice(lease.indexOf('internal byte[] BuildChildEnvironment('),lease.indexOf('internal SafeFileHandle[] DuplicateSelectedPins()'));
 assert.match(environment,/RequirePinnedManifest\(\);\s*Require\(role=="NODE"\|\|role=="TUNNEL"\);/);
 assert.match(environment,/new SortedDictionary<string,string>\(StringComparer\.OrdinalIgnoreCase\)/);
 const node=environment.split('if(role=="NODE"){')[1]?.split('\n   }')[0]??'';
 assert.deepEqual([...node.matchAll(/environment\.Add\("([^"]+)",([^\n;]+)\);/g)].map(match=>[match[1],match[2]]),[
  ['ANVIL_AUTH_CONFIG','ProtectedReferencePath("auth.json")'],
  ['ANVIL_DB_CONFIG','ProtectedReferencePath("db-app.json")'],
  ['ANVIL_HOST','"127.0.0.1"'],
  ['ANVIL_PORT','"3830"'],
  ['ANVIL_TLS_CERT','ProtectedReferencePath("dev-tls-20261129/server.cert.pem")'],
  ['ANVIL_TLS_KEY','ProtectedReferencePath("dev-tls-20261129/server.key.pem")'],
 ]);
 assert.equal((environment.match(/ANVIL_/g)??[]).length,6);
 assert.doesNotMatch(environment,/GetEnvironmentVariable|NODE_OPTIONS|ANVIL_ORIGIN|ANVIL_ARTIFACT_ROOT|ANVIL_EXPORT_ROOT/);
 assert.match(environment,/foreach\(var pair in environment\)block\.Append\(pair\.Key\)\.Append\('='[^;]+\.Append\('\\0'\);\s*block\.Append\('\\0'\);\s*return Encoding\.Unicode\.GetBytes\(block\.ToString\(\)\);/);
});

test('C# source: P3 CreateProcess receives a private Unicode block and frees it after the call and on failure',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const runtime=source.slice(source.indexOf('void StartFixedCore('),source.indexOf('internal bool ObserveExit()'));
 assert.match(runtime,/byte\[\] environmentBytes=paths\.BuildChildEnvironment\(role\);/);
 assert.match(runtime,/environment=Marshal\.AllocHGlobal\(environmentBytes\.Length\);\s*Marshal\.Copy\(environmentBytes,0,environment,environmentBytes\.Length\);/);
 assert.match(runtime,/CreateProcessW\([^\n]+true,0x4u\|0x80000u\|0x8000000u\|0x400u,environment,/);
 assert.match(runtime,/\}finally\{\s*if\(environment!=IntPtr\.Zero\)Marshal\.FreeHGlobal\(environment\);/);
 assert.match(source,/static readonly bool ProductionAdapterConnected=false;/);
});

test('C# source: P3 startup pins only the approved Node 24.22.1 bytes before CreateProcess',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const runtime=source.slice(source.indexOf('internal sealed class OwnedRuntime'),source.indexOf('internal sealed class ProductionHostRun'));
 assert.match(runtime,/string image=role=="NODE"\?@"C:\\Program Files\\nodejs\\node\.exe":@"C:\\Windows\\System32\\OpenSSH\\ssh\.exe";/);
 assert.match(runtime,/string imageHash=role=="NODE"\?"d702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5":"98d447730047f5df91373e852d057928a921c3d1e89938700ab656ba84b19dc8";/);
 assert.match(runtime,/PinImage\(image,imageHash,role=="NODE"\?\(long\?\)93915464:null\);Check\(\);[\s\S]*CreateProcessW\(image,/);
 assert.match(runtime,/Fact before=Read\(at,path,false\);[\s\S]*Require\(!expectedSize\.HasValue\|\|before\.Size==expectedSize\.Value\);[\s\S]*DuplicateHandle\(GetCurrentProcess\(\),at,GetCurrentProcess\(\),out copy,0,false,2\)/);
 assert.match(runtime,/sha\.ComputeHash\(file\)[^\n]*==hash\);\s*Require\(Same\(before,Read\(at,path,false\)\)\);/);
 assert.doesNotMatch(runtime,/9a4eb5f1c29c6a2e93852ead46b999e284a6a5ca8bab4d4e241d587d025a52de/);
 const entry=readFileSync('scripts/development-recovery-entry.ts','utf8');
 assert.match(entry,/function openRegisteredRecoveryParentChannel\(\)[^{]*\{\s*(?:\/\/[^\n]+\s*)+throw Error\('DEVELOPMENT_RECOVERY_OS_NOT_VALIDATED'\);/);
 assert.match(entry,/const channel=openRegisteredRecoveryParentChannel\(\);\s*const result=await runOwnedRecoveryApp\(channel,async\(\)=>\{\s*const \{createDevelopmentAppRuntime\}=await import\('\.\.\/apps\/server\/main\.ts'\);/);
 assert.doesNotMatch(entry,/\bfrom\s*['"][^'"]*main\.ts/);
});

test('C# source: P3 owned pipe opens before Node creation and sends START/STOP only to the original Node peer',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const runtime=source.slice(source.indexOf('internal sealed class OwnedRuntime'),source.indexOf('internal sealed class ProductionHostRun'));
 assert.match(runtime,/if\(role=="NODE"\)\{\s*nodeChannel=new P3OwnedNodeChannel\(paths\);\s*nodeChannel\.Open\(\);\s*\}[\s\S]*CreateProcessW\(image,/);
 assert.match(runtime,/void AssertOriginalNodeChannelPeer\(\)\{\s*AssertOriginalNodeForProbe\(\);\s*uint pid;Require\(GetNamedPipeClientProcessId\(nodeChannel\.Pipe,out pid\)&&pid==originalNode\.Pid\);\s*AssertOriginalNodeForProbe\(\);/);
 assert.match(runtime,/nodeChannel\.Connect\(\);\s*AssertOriginalNodeChannelPeer\(\);\s*nodeChannel\.Expect\("ANVIL_P3_HELLO_V1"\);\s*AssertOriginalNodeChannelPeer\(\);\s*nodeChannel\.Send\(/);
 assert.match(runtime,/nodeStopAttempted=true;\s*AssertOriginalNodeChannelPeer\(\);\s*nodeChannel\.Send\("ANVIL_P3_STOP_V1"\);\s*AssertOriginalNodeChannelPeer\(\);\s*nodeChannel\.Expect\("ANVIL_P3_CLOSE_RETURNED_V1"\)/);
 assert.match(source,/internal void ConnectOwnedNodeChannel\(\)\{\s*RequireOwnerThread\(\);[\s\S]*runtime\.ConnectOriginalNodeChannel\(\);/);
 assert.match(source,/internal void RequestOwnedNodeStop\(\)\{\s*RequireOwnerThread\(\);[\s\S]*runtime\.RequestOriginalNodeStop\(\);/);
});

test('C# source: P3 owner retains pending pipe I/O and refuses to release path pins if channel close is unknown',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const channel=source.slice(source.indexOf('sealed class P3OwnedNodeChannel'),source.indexOf('internal sealed class OwnedRuntime'));
 assert.match(channel,/CreateNamedPipeW\([^\n]+0x3u\|0x40000000u\|0x80000u,0x4u\|0x2u\|0x8u,1,256,256/);
 assert.match(channel,/CancelIoEx\(pipe,overlapped\);[\s\S]*GetOverlappedResult\(pipe,overlapped,out count,false\)/);
 assert.match(channel,/Math\.Min\(5000-clock\.ElapsedMilliseconds,paths\.ChannelRemainingMilliseconds\(deadline\)\)/);
 assert.doesNotMatch(channel,/DisconnectNamedPipe|OpenClient\(|GetEnvironmentVariable|QaReportIo|QaRunBinding/);
 assert.match(channel,/Require\(!pending\);[\s\S]*Marshal\.FreeHGlobal\(data\)/);
 assert.match(source,/if\(!ObserveExit\(\)\)throw [^\n]+;\s*if\(nodeChannel!=null&&!nodeChannel\.CloseAfterExit\(\)\)throw [^\n]+;\s*if\(parentObserverCloseUnconfirmed\)throw [^\n]+;\s*disposed=true;/);
 const entry=readFileSync('scripts/development-recovery-entry.ts','utf8');
 assert.match(entry,/function openRegisteredRecoveryParentChannel\(\)[^{]*\{\s*(?:\/\/[^\n]+\s*)+throw Error\('DEVELOPMENT_RECOVERY_OS_NOT_VALIDATED'\);/);
});

test('P3 Node-API child source binds the pipe to a retained parent and has no JS registration or load fallback',()=>{
 const gyp=JSON.parse(readFileSync('native/p03-recovery-parent/binding.gyp','utf8'));
 assert.deepEqual(gyp.targets[0].sources,['recovery-parent.cc']);
 assert.deepEqual(gyp.targets[0].conditions,[["OS != 'win' or target_arch != 'x64'",{type:'none'}]]);
 const child=readFileSync('native/p03-recovery-parent/recovery-parent.cc','utf8');
 assert.match(child,/bool TakeRegisteredParent\(RegisteredParent&\)[^{]*\{\s*return false;\s*\}/);
 assert.match(child,/GetNamedPipeServerProcessId\([^;]+server\)[^;]+server == parent_\.pid/);
 assert.match(child,/GetProcessId\(parent_\.handle\)[^;]+GetProcessTimes\(parent_\.handle,[^;]+WaitForSingleObject\(parent_\.handle, 0\)/s);
 assert.match(child,/channel\.Open\(retained_registration\)/);
 assert.match(child,/!claimed && TakeRegisteredParent\(retained_registration\)/);
 assert.match(child,/PeerCurrent\(\)[\s\S]+Transfer\(Operation::Write, hello,[\s\S]+Transfer\(Operation::Read,[\s\S]+PEER_START/);
 assert.match(child,/napi_queue_async_work/);
 assert.match(child,/issued == parent_\.issued && expires == parent_\.expires/);
 assert.match(child,/GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS \| GET_MODULE_HANDLE_EX_FLAG_PIN/);
 const parent=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 for(const message of ['ANVIL_P3_HELLO_V1','ANVIL_P3_START_V1|','ANVIL_P3_STOP_V1','ANVIL_P3_CLOSE_RETURNED_V1','anvil-v3-p3-owned-node']){
  assert(child.includes(message)&&parent.includes(message),message);
 }
 assert.match(child,/CancelIoEx\(pipe_, &io_\.overlapped\)[\s\S]*GetOverlappedResult/);
 assert.match(child,/if \(io_\.pending\) return false;/);
 assert.doesNotMatch(child,/\bOpenProcess\b|GetEnvironmentVariable|GetCommandLine|WaitNamedPipe|napi_get_value_(?:int|external|bigint)/);
 const entry=readFileSync('scripts/development-recovery-entry.ts','utf8');
 assert.match(entry,/function openRegisteredRecoveryParentChannel\(\)[^{]*\{\s*(?:\/\/[^\n]+\s*)+throw Error\('DEVELOPMENT_RECOVERY_OS_NOT_VALIDATED'\);/);
 assert.doesNotMatch(entry,/\.node['"]|process\.dlopen/);
});

test('P3 stages an exact parent observer into the original suspended Node without granting child admission',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const runtime=source.slice(source.indexOf('internal sealed class OwnedRuntime'),source.indexOf('internal sealed class ProductionHostRun'));
 assert.match(runtime,/IsProcessInJob\(created\.Process,job,out member\)&&member[\s\S]*created\.Created=begun\.Ticks;\s*if\(role=="NODE"\)StageOriginalParentObserver\(created\);\s*Check\(\);Require\(ResumeThread/);
 const stage=runtime.slice(runtime.indexOf('void StageOriginalParentObserver('),runtime.indexOf('internal void AssertOriginalNodeForProbe()'));
 assert.match(stage,/DuplicateP3ParentIntoChild\(self,self,node\.Process,out childSlot,0x101000u,false,0\)/);
 assert.match(stage,/parentObserverSlot=childSlot;\s*Require\(copied&&childSlot\.ToInt64\(\)>0\);/);
 assert.match(stage,/DuplicateQaFromChild\(node\.Process,parentObserverSlot,self,out rawCopy,0,false,2\)/);
 assert.match(stage,/QaExactProcessAccess\(parentObserverReadback,0x101000u\);[\s\S]*observed\.Ticks==parentCreated/);
 assert.match(stage,/parentObserverReadback\.Dispose\(\);\s*Require\(parentObserverReadback\.CloseAttempted&&parentObserverReadback\.CloseSucceeded\);/);
 assert.match(runtime,/if\(parentObserverCloseUnconfirmed\)throw new InvalidOperationException\("DEVELOPMENT_RECOVERY_PARENT_OBSERVER_CLOSE_UNCONFIRMED"\)/);
 assert.doesNotMatch(stage,/OpenProcess|Environment\.Set|Console\.|CreateProcess/);
 assert.match(readFileSync('native/p03-recovery-parent/recovery-parent.cc','utf8'),/bool TakeRegisteredParent\(RegisteredParent&\)[^{]*\{\s*return false;\s*\}/);
 assert.match(readFileSync('.gitattributes','utf8'),/^\*\.cc text eol=lf$/m);
});

test('C# source: P3 probe reads a bounded CA from the retained pin only while the original Node remains live',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const ca=source.slice(source.indexOf('internal byte[] ReadPinnedProbeCa('),source.indexOf('internal byte[] BuildChildEnvironment('));
 assert.match(ca,/RequirePinnedManifest\(\);[\s\S]*ProtectedReferencePath\("dev-tls-20261129\/ca\.cer"\)/);
 assert.match(ca,/reference\.Before\.Size>0&&reference\.Before\.Size<=65536/);
 assert.match(ca,/DuplicateHandle\(GetCurrentProcess\(\),reference\.Handle,[^\n]+out copy,0,false,2\)/);
 assert.match(ca,/new FileStream\(copy,FileAccess\.Read\)[\s\S]*stream\.Position=0;[\s\S]*stream\.ReadByte\(\)==-1/);
 assert.match(ca,/actual==probeCaHash[\s\S]*Check\(\);\s*return bytes;/);
 assert.doesNotMatch(ca,/File\.Read|new FileStream\([^,]*Path|new FileStream\([^,]*string/);
 const runtime=source.slice(source.indexOf('internal sealed class OwnedRuntime'),source.indexOf('struct QaSecurityAttributes'));
 assert.match(runtime,/created\.Created=begun\.Ticks;\s*if\(role=="NODE"\)StageOriginalParentObserver\(created\);\s*Check\(\);Require\(ResumeThread\(created\.Thread\)==1\);\s*if\(role=="NODE"\)originalNode=created;/);
 assert.match(runtime,/void AssertOriginalNodeForProbe\(\)[\s\S]*Check\(\);[\s\S]*GetProcessId\(node\.Process\)==node\.Pid[\s\S]*IsProcessInJob\(node\.Process,job,out member\)&&member[\s\S]*begun\.Ticks==node\.Created[\s\S]*WaitForSingleObject\(node\.Process,0\)==258/);
 assert.match(runtime,/internal byte\[\] ReadOwnedNodeProbeCa\(\)\{\s*RequireOwnerThread\(\);\s*Require\(runtime!=null&&!startFaulted&&!cleanupRequested&&runtime\.NodeProbeAllowed\);\s*runtime\.AssertOriginalNodeForProbe\(\);\s*byte\[\] bytes=paths\.ReadPinnedProbeCa\(\);\s*runtime\.AssertOriginalNodeForProbe\(\);\s*return bytes;/);
});

test('C# source: P3 checks a unique established reversed TCP tuple against the original Node around a bounded owner-table read',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const method=source.slice(source.indexOf('internal void AssertOriginalNodeProbePeer('),source.indexOf('internal bool ObserveExit()'));
 assert.match(source,/DllImport\("iphlpapi\.dll"\)[^\n]*GetExtendedTcpTable\(/);
 assert.match(method,/AssertOriginalNodeForProbe\(\);[\s\S]*uint size=0;Require\(GetExtendedTcpTable\(IntPtr\.Zero,ref size,false,2,5,0\)==122&&size>=4&&size<=4194304\);/);
 assert.match(method,/GetExtendedTcpTable\(table,ref size,false,2,5,0\)==0&&size>=4&&size<=allocated/);
 assert.match(method,/Require\(count>=0&&count<=\(size-4\)\/24\);/);
 assert.match(method,/Marshal\.ReadInt32\(row,4\)!=loopback\|\|ReadTcpPort\(row,8\)!=serverPort\|\|Marshal\.ReadInt32\(row,12\)!=loopback\|\|ReadTcpPort\(row,16\)!=clientPort/);
 assert.match(method,/matches\+\+;\s*Require\(matches==1&&Marshal\.ReadInt32\(row,0\)==5&&unchecked\(\(uint\)Marshal\.ReadInt32\(row,20\)\)==node\.Pid\);/);
 assert.match(method,/Require\(matches==1\);\s*\}finally\{Marshal\.FreeHGlobal\(table\);\}\s*AssertOriginalNodeForProbe\(\);/);
 assert.doesNotMatch(method,/OpenProcess|GetProcessById/);
 assert.match(source,/internal void AssertOwnedNodeProbePeer\([^\n]+\)\{\s*RequireOwnerThread\(\);\s*Require\(runtime!=null&&!startFaulted&&!cleanupRequested&&runtime\.NodeProbeAllowed\);\s*runtime\.AssertOriginalNodeProbePeer/);
});

test('C# source: the host retains the original pair after partial start, unconfirmed exit, or failed close',()=>{
 const source=readFileSync('scripts/development-recovery-path-guard.cs','utf8');
 const host=source.slice(source.indexOf('internal sealed class ProductionHostRun'),source.indexOf('struct QaSecurityAttributes'));
 assert.match(host,/internal void StartFixed\(string role\)\{\s*RequireOwnerThread\(\);\s*Require\(runtime!=null&&!startFaulted&&!cleanupRequested\);\s*try\{runtime\.StartFixed\(role\);\}catch\{startFaulted=true;throw;\}/);
 assert.match(host,/internal string TryReleaseAfterExit\(\)\{\s*RequireOwnerThread\(\);\s*Require\(acquireAttempted\);\s*cleanupRequested=true;/);
 assert.match(host,/if\(runtime==null\)return "ACQUISITION_UNCONFIRMED";\s*if\(closeAttempted\)return "CLOSE_UNCONFIRMED";/);
 assert.match(host,/try\{if\(!runtime\.ObserveExit\(\)\)return "EXIT_UNCONFIRMED";\}\s*catch\{return "EXIT_UNCONFIRMED";\}/);
 assert.match(host,/closeAttempted=true;\s*try\{runtime\.Dispose\(\);\}\s*catch\{return "CLOSE_UNCONFIRMED";\}\s*runtime=null;\s*paths=null;\s*released=true;\s*return "RELEASED";/);
 assert.doesNotMatch(host,/RequestOwnedForceAndObserve|TerminateOwnedJobCore/);
});
