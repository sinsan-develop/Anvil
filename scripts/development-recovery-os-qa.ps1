param([switch]$Plan)
$ErrorActionPreference='Stop'
# 시험 코드 준비만 승인됐다. 실제 공격 fixture·Job·handle·process를 만들지 않는다.
function Get-DevelopmentRecoveryOsQaPlan {
 return @{
  root='D:\Project\Anvil\.av3-data\development-recovery-bootstrap-20261025-01\os-qa'
  maxFiles=64;maxBytes=8388608;maxWindowMs=1800000;maxProcesses=2;maxProcessMs=60000
  cases=@('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED','WINDOW_EXPIRED','CLOCK_REVERSED','PARTIAL_PIN_FAILURE','GUARDIAN_LOST','CHILD_PIN_LIFETIME','JOB_MEMBERSHIP','BREAKAWAY_DENIED','CLEANUP_UNKNOWN')
  compiled=$false;osVerified=$false;executionAuthorized=$false
 }
}
function Assert-DevelopmentRecoveryOsQaExecution {
 # 외부 실행 승인을 읽거나 발급하지 않는다. 실 adapter 등록/OS 검수 전에는 항상 거절한다.
 throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'
}
function Read-DevelopmentRecoveryQaSourceBinding([hashtable]$Value,[datetimeoffset]$Now) {
 $keys=@('mode','commit','runId','issuedAt','expiresAt')
 if(!$Value -or $Value.Count -ne 5 -or @($Value.Keys|Where-Object{$_ -cnotin $keys}).Count){throw 'DEVELOPMENT_RECOVERY_QA_BINDING_INVALID'}
 foreach($key in $keys){if($Value[$key] -isnot [string]){throw 'DEVELOPMENT_RECOVERY_QA_BINDING_INVALID'}}
 $from=[datetimeoffset]::MinValue;$until=[datetimeoffset]::MinValue
 if($Value.mode -cne 'R1' -or $Value.commit -cnotmatch '\A[a-f0-9]{40}\z' -or $Value.runId -cnotmatch '\Ar1-[a-z0-9][a-z0-9-]{0,47}\z' -or
  ![datetimeoffset]::TryParseExact($Value.issuedAt,'o',[cultureinfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$from) -or
  ![datetimeoffset]::TryParseExact($Value.expiresAt,'o',[cultureinfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$until) -or
  $until -le $from -or ($until-$from).TotalMilliseconds -gt 1800000 -or $Now -lt $from -or $Now -ge $until){throw 'DEVELOPMENT_RECOVERY_QA_BINDING_INVALID'}
 # 입력은 대상/기한 선언일 뿐 원 handle 소유권·외부 실행 승인을 증명하지 않는다.
 return @{mode='R1';commit=$Value.commit;runId=$Value.runId;issuedAt=$from.ToString('o');expiresAt=$until.ToString('o');ownership='NOT_ACQUIRED';executionAuthorized=$false}
}

function Read-DevelopmentRecoveryQaPartialPinBindingFields([hashtable]$Value,[datetimeoffset]$Now) {
 $fields=@('mode','caseId','runId','commit','executionId','codeSha256','artifactSha256','hostId','ownerSid','ownerThreadId','issuedAt','expiresAt')
 if(!$Value -or $Value.Count -ne $fields.Count -or $Now.Offset -ne [timespan]::Zero -or @($Value.Keys|Where-Object{$_ -cnotin $fields}).Count){return}
 $snapshot=@{}
 foreach($key in $fields){
  $field=$Value[$key]
  if($field -isnot [string] -or $field.Length -gt 128){return}
  $snapshot[$key]=$field
 }
 if($snapshot.caseId -cne 'PARTIAL_PIN_FAILURE' -or $snapshot.executionId -cnotmatch '\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z' -or
    $snapshot.codeSha256 -cnotmatch '\A[a-f0-9]{64}\z' -or $snapshot.artifactSha256 -cnotmatch '\A[a-f0-9]{64}\z' -or
    $snapshot.hostId -cnotmatch '\A[a-z0-9][a-z0-9._-]{0,63}\z' -or $snapshot.ownerSid -cnotmatch '\AS-1-(?:0|[1-9][0-9]{0,14})(?:-(?:0|[1-9][0-9]{0,9})){1,15}\z' -or
    $snapshot.ownerThreadId -cnotmatch '\A[1-9][0-9]{0,9}\z' -or [long]$snapshot.ownerThreadId -gt [int]::MaxValue){return}
 try{
  $base=Read-DevelopmentRecoveryQaSourceBinding @{
   mode=$snapshot.mode;commit=$snapshot.commit;runId=$snapshot.runId;issuedAt=$snapshot.issuedAt;expiresAt=$snapshot.expiresAt
  } $Now
 }catch{return}
 if($base.issuedAt -cne $snapshot.issuedAt -or $base.expiresAt -cne $snapshot.expiresAt -or
    !$base.issuedAt.EndsWith('+00:00') -or !$base.expiresAt.EndsWith('+00:00')){return}
 return @{fields=(($fields|ForEach-Object{$snapshot[$_]}) -join "`n");executionId=$snapshot.executionId;runId=$base.runId
          issuedAt=[datetimeoffset]$base.issuedAt;expiresAt=[datetimeoffset]$base.expiresAt}
}
function Read-DevelopmentRecoveryQaPartialPinSimulationBinding([hashtable]$Value,[datetimeoffset]$Now) {
 $binding=Read-DevelopmentRecoveryQaPartialPinBindingFields $Value $Now
 if($null -eq $binding){return}
 $text="ANVIL.R1.PARTIAL_PIN_FAILURE.SIMULATION.V1`n"+$binding.fields
 $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($text))).ToLowerInvariant()
 return @{hash=$hash;executionId=$binding.executionId;runId=$binding.runId;expiresAt=$binding.expiresAt}
}

function Test-DevelopmentRecoveryQaPinnedP256Signature([byte[]]$Bytes,[byte[]]$Signature,[byte[]]$Spki,[string]$Pin) {
 if($Spki.Length -ne 91 -or $Signature.Length -ne 64 -or $Pin -cnotmatch '\A[a-f0-9]{64}\z'){return $false}
 # Canonical DER SPKI: id-ecPublicKey, prime256v1, uncompressed point. No alternate encoding or trailing data.
 if([Convert]::ToHexString($Spki,0,27) -cne '3059301306072A8648CE3D020106082A8648CE3D03010703420004' -or
    [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Spki)).ToLowerInvariant() -cne $Pin){return $false}
 $point=[Security.Cryptography.ECPoint]::new()
 $point.X=[byte[]]$Spki[27..58];$point.Y=[byte[]]$Spki[59..90]
 $parameters=[Security.Cryptography.ECParameters]::new()
 $parameters.Curve=[Security.Cryptography.ECCurve+NamedCurves]::nistP256
 $parameters.Q=$point
 $key=[Security.Cryptography.ECDsa]::Create($parameters)
 try{return $key.VerifyData($Bytes,$Signature,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)}
 finally{$key.Dispose()}
}

function Read-DevelopmentRecoveryQaPartialPinSignedApproval(
 [hashtable]$Binding,[string]$ExpectedAttempt,[datetimeoffset]$Now,[byte[]]$Approval,[byte[]]$Signature,[byte[]]$IssuerSpki,[string]$IssuerPin
) {
 $idPattern='\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z'
 if($ExpectedAttempt -cnotmatch $idPattern -or !$Approval -or $Approval.Length -gt 512 -or $Signature.Length -ne 64 -or $IssuerSpki.Length -ne 91){return}
 try{
  $bindingFacts=Read-DevelopmentRecoveryQaPartialPinBindingFields $Binding $Now
  if($null -eq $bindingFacts){return}
  $approvalBytes=[byte[]]$Approval.Clone();$signatureBytes=[byte[]]$Signature.Clone()
  $ascii=[Text.Encoding]::ASCII
  $bindingText="ANVIL.R1.PARTIAL_PIN_FAILURE.BINDING.V1`n"+$bindingFacts.fields
  $bindingHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($ascii.GetBytes($bindingText))).ToLowerInvariant()
  $approvalHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($approvalBytes)).ToLowerInvariant()
  $a=$ascii.GetString($approvalBytes).Split("`n")
  if($a.Length -ne 5 -or $a[0] -cne 'ANVIL.R1.PARTIAL_PIN_FAILURE.APPROVAL.V1' -or $a[1] -cnotmatch $idPattern -or
     $a[2] -cne $bindingHash -or $a[3] -cne $ExpectedAttempt){return}
  $approved=[datetimeoffset]::MinValue
  if(![datetimeoffset]::TryParseExact($a[4],'o',[cultureinfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$approved) -or
     $a[4] -cne $approved.ToUniversalTime().ToString('o',[cultureinfo]::InvariantCulture) -or
     $approved -lt $bindingFacts.issuedAt -or $approved -gt $Now){return}
  if(!(Test-DevelopmentRecoveryQaPinnedP256Signature $approvalBytes $signatureBytes ($IssuerSpki.Clone()) $IssuerPin)){return}
  return @{bytes=$approvalBytes;signature=$signatureBytes;hash=$approvalHash;bindingHash=$bindingHash;decisionId=$a[1];
          attempt=$ExpectedAttempt;approvedAt=$approved;expiresAt=$bindingFacts.expiresAt;issuerPin=$IssuerPin}
 }catch{return}
}

# The caller retains the original verified approval; this returns evidence correlation, not execution authority.
function Test-DevelopmentRecoveryQaPartialPinSignedConsumption(
 [hashtable]$VerifiedApproval,[datetimeoffset]$Now,[byte[]]$Consumption,[byte[]]$Signature,[byte[]]$LedgerSpki,[string]$LedgerPin
) {
 if(!$VerifiedApproval -or $LedgerPin -ceq $VerifiedApproval.issuerPin -or $Now.Offset -ne [timespan]::Zero -or
    $Now -lt $VerifiedApproval.approvedAt -or $Now -ge $VerifiedApproval.expiresAt -or !$Consumption -or $Consumption.Length -gt 512 -or
    $Signature.Length -ne 64 -or $LedgerSpki.Length -ne 91){return $false}
 try{
  $bytes=[byte[]]$Consumption.Clone()
  $c=[Text.Encoding]::ASCII.GetString($bytes).Split("`n")
  if($c.Length -ne 7 -or $c[0] -cne 'ANVIL.R1.PARTIAL_PIN_FAILURE.CONSUMPTION.V1' -or $c[1] -cne $VerifiedApproval.decisionId -or
     $c[2] -cne $VerifiedApproval.bindingHash -or $c[3] -cne $VerifiedApproval.hash -or $c[4] -cne $VerifiedApproval.attempt -or $c[6] -cne 'COMMITTED'){return $false}
  $consumed=[datetimeoffset]::MinValue
  if(![datetimeoffset]::TryParseExact($c[5],'o',[cultureinfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$consumed) -or
     $c[5] -cne $consumed.ToUniversalTime().ToString('o',[cultureinfo]::InvariantCulture) -or
     $consumed -lt $VerifiedApproval.approvedAt -or $consumed -gt $Now){return $false}
  return Test-DevelopmentRecoveryQaPinnedP256Signature $bytes ($Signature.Clone()) ($LedgerSpki.Clone()) $LedgerPin
 }catch{return $false}
}

function Test-DevelopmentRecoveryQaPartialPinSignedAdmission(
 [hashtable]$Binding,[string]$ExpectedAttempt,[datetimeoffset]$Now,
 [byte[]]$Approval,[byte[]]$ApprovalSignature,[byte[]]$Consumption,[byte[]]$ConsumptionSignature,
 [byte[]]$IssuerSpki,[string]$IssuerPin,[byte[]]$LedgerSpki,[string]$LedgerPin
) {
 $result=@{kind='SIGNED_ADMISSION_SOURCE_ONLY';status='SIGNED_ADMISSION_REJECTED';osVerified=$false;executionAuthorized=$false}
 $verified=Read-DevelopmentRecoveryQaPartialPinSignedApproval $Binding $ExpectedAttempt $Now $Approval $ApprovalSignature $IssuerSpki $IssuerPin
 if(Test-DevelopmentRecoveryQaPartialPinSignedConsumption $verified $Now $Consumption $ConsumptionSignature $LedgerSpki $LedgerPin){
  $result.status='SIGNED_PAIR_MATCHED_SOURCE_ONLY'
 }
 return $result
}

# In-memory exercise only. Reloading this source in the same script scope does not reset a reserved run.
if(!(Get-Variable -Name DevelopmentRecoveryR1Simulation -Scope Script -ErrorAction Ignore)){
 $script:DevelopmentRecoveryR1Simulation=& {
  $state=@{sync=[object]::new();runs=@{};executions=@{};decisions=@{}}
  {
 param([string]$Phase,[hashtable]$Binding,[object]$Receipt,[datetimeoffset]$Now,[long]$MonotonicMs)
 $result=@{kind='SOURCE_SIMULATION';status='REJECTED_SIMULATION';osVerified=$false;executionAuthorized=$false}
 if($Phase -cnotin @('BEGIN','COMPLETE') -or $Binding.runId -isnot [string] -or $Binding.runId -cnotmatch '\Ar1-[a-z0-9][a-z0-9-]{0,47}\z'){return $result}
 [Threading.Monitor]::Enter($state.sync)
 try{
  $run=$state.runs[$Binding.runId]
  if($null -ne $run -and ($Phase -ceq 'BEGIN' -or $run.completed)){
   $result.status='ALREADY_ATTEMPTED_SIMULATION';return $result
  }
  if($Phase -ceq 'COMPLETE'){
   if($null -eq $run){return $result}
   # Consume the only ACK attempt before inspecting it. Unknown never reopens the reservation.
   $run.completed=$true
   $result.status='CONSUME_UNCONFIRMED_SIMULATION'
  }
  $candidate=Read-DevelopmentRecoveryQaPartialPinSimulationBinding $Binding $Now
  if($null -eq $candidate -or $MonotonicMs -lt 0){return $result}
  $receiptKeys=@('kind','status','bindingHash','decisionId')
  if($Receipt -isnot [hashtable] -or $Receipt.Count -ne $receiptKeys.Count -or @($Receipt.Keys|Where-Object{$_ -cnotin $receiptKeys}).Count){return $result}
  foreach($key in $receiptKeys){if($Receipt[$key] -isnot [string]){return $result}}
  $decisionId=$Receipt.decisionId
  if($Receipt.kind -cne 'SOURCE_SIMULATION' -or $Receipt.bindingHash -cne $candidate.hash -or
     $decisionId -cnotmatch '\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z'){return $result}
  if($Phase -ceq 'BEGIN'){
   if($Receipt.status -cne 'DECISION_MATCHED_SIMULATION'){return $result}
   if($state.executions.ContainsKey($candidate.executionId) -or $state.decisions.ContainsKey($decisionId)){
    $result.status='ALREADY_ATTEMPTED_SIMULATION';return $result
   }
   $state.runs[$candidate.runId]=@{hash=$candidate.hash;decisionId=$decisionId;wall=$Now;mono=$MonotonicMs;remaining=($candidate.expiresAt-$Now);completed=$false}
   $state.executions[$candidate.executionId]=$true
   $state.decisions[$decisionId]=$true
   $result.status='RESERVED_SIMULATION'
  }elseif($Receipt.status -ceq 'CONSUME_ACK_SIMULATION' -and $decisionId -ceq $run.decisionId -and $candidate.hash -ceq $run.hash -and
          $Now -ge $run.wall -and $MonotonicMs -ge $run.mono -and ($MonotonicMs-$run.mono) -lt $run.remaining.TotalMilliseconds){
   $result.status='CONSUME_ACK_RECORDED_SIMULATION'
  }
  return $result
 }finally{[Threading.Monitor]::Exit($state.sync)}
  }.GetNewClosure()
 }
}
function Invoke-DevelopmentRecoveryQaPartialPinConsumptionSimulation(
 [string]$Phase,[hashtable]$Binding,[object]$Receipt,[datetimeoffset]$Now,[long]$MonotonicMs=-1
) {
 & $script:DevelopmentRecoveryR1Simulation $Phase $Binding $Receipt $Now $MonotonicMs
}

function Invoke-DevelopmentRecoveryQaPartialPinFileConsumptionSimulation(
 [hashtable]$Binding,[object]$Receipt,[datetimeoffset]$Now,[long]$MonotonicMs=-1
) {
 if($Binding -isnot [hashtable] -or $Receipt -isnot [hashtable]){
  return @{kind='SOURCE_SIMULATION';status='REJECTED_SIMULATION';osVerified=$false;executionAuthorized=$false}
 }
 $bindingSnapshot=$Binding.Clone()
 $receiptSnapshot=$Receipt.Clone()
 $result=Invoke-DevelopmentRecoveryQaPartialPinConsumptionSimulation 'BEGIN' $bindingSnapshot $receiptSnapshot $Now $MonotonicMs
 if($result.status -cne 'RESERVED_SIMULATION'){return $result}
 $result.status='FILE_CONSUME_UNCONFIRMED_SIMULATION'
 # No path override or directory creation. This directory is exclusively provisioned by the test.
 $local=[Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
 if($local -notmatch '\A[A-Za-z]:\\'){return $result}
 $root=Join-Path $local 'Temp\opencode\anvil-n4-r1-consume-20261129-94d6c1'
 try{
  for($dir=[IO.DirectoryInfo]::new($root);$null -ne $dir;$dir=$dir.Parent){
   $attributes=[IO.File]::GetAttributes($dir.FullName)
   if(!($attributes -band [IO.FileAttributes]::Directory) -or ($attributes -band [IO.FileAttributes]::ReparsePoint)){return $result}
  }
  # The slot depends on the decision ID only. Different runs cannot select a different pathname.
  $path=Join-Path $root ($receiptSnapshot.decisionId+'.consumed.simulation')
  $bytes=[Text.Encoding]::ASCII.GetBytes("ANVIL.R1.CONSUMED.SIMULATION.V1`n$($receiptSnapshot.decisionId)`n$($receiptSnapshot.bindingHash)`n")
  try{$stream=[IO.FileStream]::new($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}catch{
   $cause=$_.Exception.GetBaseException()
   if($cause -is [IO.IOException] -and $cause.HResult -in -2147024816,-2147024713){
    # ERROR_FILE_EXISTS/ERROR_ALREADY_EXISTS: never read, replace, or repair the previous marker.
    $result.status='DECISION_SLOT_OCCUPIED_SIMULATION'
   }
   return $result
  }
  try{
   $stream.Write($bytes,0,$bytes.Length)
   $stream.Flush($true)
   $stream.Position=0
   $read=[byte[]]::new($bytes.Length)
   $stream.ReadExactly($read,0,$read.Length)
   if($stream.ReadByte() -ne -1 -or [Convert]::ToHexString($read) -cne [Convert]::ToHexString($bytes)){return $result}
  }finally{$stream.Dispose()}
  $result.status='FILE_CONSUME_RECORDED_SIMULATION'
 }catch{
  # No second open, retry or delete on write, readback or close uncertainty.
 }
 return $result
}

function Read-DevelopmentRecoveryQaMutationReceipt([string]$CaseId,[object]$Value) {
 $operations=@{
  PARENT_REPLACEMENT='RENAME_AND_CREATE_NEW_PARENT';FILE_ID_CHANGED='RENAME_AND_CREATE_NEW_LEAF'
  OUTSIDE_WRITE='WRITE_OWN_UNSELECTED_SENTINEL';HARD_LINK='LINK_ORIGINAL_LEAF_IN_ORIGINAL_PARENT'
  REPARSE_CHILD='SET_RELATIVE_REPARSE_ON_ORIGINAL_SELECTED_DIRECTORY';DACL_CHANGED='CHANGE_ORIGINAL_SYNTHETIC_LEAF_DACL'
 }
 if($CaseId -cnotin $operations.Keys -or $Value -isnot [array] -or $Value.Rank -ne 1 -or $Value.GetLowerBound(0) -ne 0 -or $Value.Length -ne 4){throw 'DEVELOPMENT_RECOVERY_QA_RESULT_UNCONFIRMED'}
 foreach($field in $Value){if($field -isnot [string]){throw 'DEVELOPMENT_RECOVERY_QA_RESULT_UNCONFIRMED'}}
 if($Value[0] -cne $CaseId -or $Value[1] -cne $operations[$CaseId] -or $Value[2] -cnotin @('MUTATION_ATTEMPT_RECORDED_NOT_GUARD_RESULT','MUTATION_UNCONFIRMED') -or $Value[3] -cnotmatch '\A(?:[a-f0-9]{8}|NOT_OBSERVED)\z'){throw 'DEVELOPMENT_RECOVERY_QA_RESULT_UNCONFIRMED'}
 # native 호출 성공 뒤에도 원 identity/close 검증이 실패할 수 있으므로 역방향 승격은 하지 않는다.
 if($Value[2] -ceq 'MUTATION_ATTEMPT_RECORDED_NOT_GUARD_RESULT' -and $Value[3] -cne '00000000'){throw 'DEVELOPMENT_RECOVERY_QA_RESULT_UNCONFIRMED'}
 return @{caseId=$CaseId;operation=$Value[1];mutation=$Value[2];nativeStatus=$Value[3];cleanupRequired=$true;osVerified=$false;guardVerdict='NOT_EVALUATED';fixtureInterference='UNRESOLVED'}
}
function Read-DevelopmentRecoveryQaCleanupReceipt([string]$CaseId,[object]$Value) {
 $cases=@('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED')
 $cleanup=@('CLEANUP_UNCONFIRMED_PRESERVED','PENDING_DELETE_CLOSE_EFFECT_UNCONFIRMED_PRESERVED','HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED','OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED')
 $dacl=@('NOT_APPLICABLE','DACL_RESTORE_UNCONFIRMED_PRESERVED','DACL_RESTORE_BLOCKED_NO_ATOMIC_COMPARE','ORIGINAL_DACL_ALREADY_MATCHED_NOT_OS_VALIDATED','ORIGINAL_DACL_RESTORED_NOT_OS_VALIDATED')
 if($CaseId -cnotin $cases -or $Value -isnot [array] -or $Value.Rank -ne 1 -or $Value.GetLowerBound(0) -ne 0 -or $Value.Length -ne 3){throw 'DEVELOPMENT_RECOVERY_QA_CLEANUP_UNCONFIRMED'}
 foreach($field in $Value){if($field -isnot [string]){throw 'DEVELOPMENT_RECOVERY_QA_CLEANUP_UNCONFIRMED'}}
 if($Value[0] -cne $CaseId -or $Value[1] -cnotin $cleanup -or $Value[2] -cnotin $dacl -or ($CaseId -cne 'DACL_CHANGED' -and $Value[2] -cne 'NOT_APPLICABLE')){throw 'DEVELOPMENT_RECOVERY_QA_CLEANUP_UNCONFIRMED'}
 # 원 복구 검사는 삭제보다 앞이다. 복구 불명/차단은 삭제 없는 close-only 보존 결과만 가능하다.
 if($Value[2] -cin @('DACL_RESTORE_UNCONFIRMED_PRESERVED','DACL_RESTORE_BLOCKED_NO_ATOMIC_COMPARE') -and $Value[1] -cnotin @('HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED','HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED')){throw 'DEVELOPMENT_RECOVERY_QA_CLEANUP_UNCONFIRMED'}
 return @{caseId=$CaseId;cleanupObservation=$Value[1];daclObservation=$Value[2];osVerified=$false;residueVerified=$false;executionAuthorized=$false;guardVerdict='NOT_EVALUATED'}
}
function Read-DevelopmentRecoveryQaFailureReceipt([string]$CaseId,[object]$Value) {
 $cases=@('WINDOW_EXPIRED','CLOCK_REVERSED','PARTIAL_PIN_FAILURE','CLEANUP_UNKNOWN')
 if($CaseId -cnotin $cases -or $Value -isnot [array] -or $Value.Rank -ne 1 -or $Value.GetLowerBound(0) -ne 0 -or $Value.Length -ne 4){throw 'DEVELOPMENT_RECOVERY_QA_FAILURE_UNCONFIRMED'}
 foreach($field in $Value){if($field -isnot [string]){throw 'DEVELOPMENT_RECOVERY_QA_FAILURE_UNCONFIRMED'}}
 if($Value[0] -cne $CaseId -or $Value[1] -cne ('QA_INJECTED_'+$CaseId+'_NOT_OS_VALIDATED')){throw 'DEVELOPMENT_RECOVERY_QA_FAILURE_UNCONFIRMED'}
 if($CaseId -ceq 'CLEANUP_UNKNOWN'){
  if($Value[2] -cne 'ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED' -or $Value[3] -cne 'HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED'){throw 'DEVELOPMENT_RECOVERY_QA_FAILURE_UNCONFIRMED'}
 }elseif($Value[2] -cne 'PARTIAL_ACQUISITION_PRESERVED_UNCONFIRMED' -or $Value[3] -cnotin @('HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED','HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED')){throw 'DEVELOPMENT_RECOVERY_QA_FAILURE_UNCONFIRMED'}
 # 원 assembly/lease provenance는 실 host의 미완료 선행이다. 이 parser는 주장 형식만 대조한다.
 return @{caseId=$CaseId;injectionClaim=$Value[1];acquisitionClaim=$Value[2];cleanupClaim=$Value[3];osVerified=$false;residueVerified=$false;executionAuthorized=$false;guardVerdict='NOT_EVALUATED'}
}
function New-DevelopmentRecoveryOsQaFilesystemAdapter([object]$OwnedOwner) {
 # 생성자는 메모리 객체만 만든다. 실제 assembly 출처/run 결박은 아직 host에 등록되지 않았다.
 $adapter=[pscustomobject]@{kind='OS_FIXTURE_SOURCE_CANDIDATE';OwnedOwner=$OwnedOwner;nativeVerified=$false;executionAuthorized=$false}
 $adapter|Add-Member -MemberType ScriptMethod -Name Prepare -Value {
  throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'
  # 이 wrapper도 assembly/실 소유 provenance를 타입 이름만으로 인증하지 않는다.
  $owner=$this.OwnedOwner
  if(!$owner -or $owner.GetType().FullName -cne 'DevelopmentRecoveryPathGuard+QaFixtureOwner'){throw 'DEVELOPMENT_RECOVERY_QA_ORIGINAL_OWNER_REQUIRED'}
  $claim=$owner.Prepare()
  if($claim -isnot [string] -or $claim -cne 'ORIGINAL_FILESYSTEM_SIX_MATCH_NOT_OS_VALIDATED'){throw 'DEVELOPMENT_RECOVERY_QA_PREPARATION_UNCONFIRMED'}
  return @{preparationClaim=$claim;osVerified=$false;executionAuthorized=$false;fixtureInterference='UNRESOLVED'}
 }
 $adapter|Add-Member -MemberType ScriptMethod -Name Mutate -Value {
  param([string]$CaseId)
  # 함수 이름 재정의로 우회할 수 있는 실행 gate를 사용하지 않는다. 이 본문은 아직 미등록이다.
  throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'
  $cases=@('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED')
  if($CaseId -cnotin $cases){throw 'DEVELOPMENT_RECOVERY_QA_CASE_INVALID'}
  # pathname 연산을 하지 않는다. 타입 이름만으로 출처/승인/소유를 인증하지 않으며 실제 host bridge는 미등록이다.
  $owner=$this.OwnedOwner
  if(!$owner -or $owner.GetType().FullName -cne 'DevelopmentRecoveryPathGuard+QaFixtureOwner'){throw 'DEVELOPMENT_RECOVERY_QA_ORIGINAL_OWNER_REQUIRED'}
  if(@($owner.BindingFacts())[0] -cne $CaseId){throw 'DEVELOPMENT_RECOVERY_QA_CASE_INVALID'}
  $result=$owner.Mutate()
  return Read-DevelopmentRecoveryQaMutationReceipt $CaseId $result
 }
 $adapter|Add-Member -MemberType ScriptMethod -Name Cleanup -Value {
  param([string]$CaseId)
  throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'
  # 타입 이름은 실제 출처·권위 인증이 아니다. 원 lease/host 결박 전에는 위에서 항상 거절한다.
  $owner=$this.OwnedOwner
  if(!$owner -or $owner.GetType().FullName -cne 'DevelopmentRecoveryPathGuard+QaFixtureOwner'){throw 'DEVELOPMENT_RECOVERY_QA_ORIGINAL_OWNER_REQUIRED'}
  if(@($owner.BindingFacts())[0] -cne $CaseId){throw 'DEVELOPMENT_RECOVERY_QA_CASE_INVALID'}
  return Read-DevelopmentRecoveryQaCleanupReceipt $CaseId ($owner.Cleanup())
 }
 $adapter|Add-Member -MemberType ScriptMethod -Name ObserveFailure -Value {
  param([string]$CaseId)
  throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'
  $owner=$this.OwnedOwner
  if(!$owner -or $owner.GetType().FullName -cne 'DevelopmentRecoveryPathGuard+QaFixtureOwner'){throw 'DEVELOPMENT_RECOVERY_QA_ORIGINAL_OWNER_REQUIRED'}
  if(@($owner.BindingFacts())[0] -cne $CaseId){throw 'DEVELOPMENT_RECOVERY_QA_CASE_INVALID'}
  return Read-DevelopmentRecoveryQaFailureReceipt $CaseId ($owner.ObserveFailure())
 }
 return $adapter
}
function Invoke-DevelopmentRecoveryOsQaSourceCases([scriptblock]$ObserveSimulation) {
 if (!$ObserveSimulation) { throw 'DEVELOPMENT_RECOVERY_QA_SIMULATION_INVALID' }
 $plan=Get-DevelopmentRecoveryOsQaPlan
 $records=@()
 foreach($caseId in $plan.cases){
  if($caseId -cin @('PARENT_REPLACEMENT','REPARSE_CHILD','OUTSIDE_WRITE','FILE_ID_CHANGED','HARD_LINK','DACL_CHANGED')){$expected='DENIED'}
  elseif($caseId -cin @('WINDOW_EXPIRED','CLOCK_REVERSED','PARTIAL_PIN_FAILURE')){$expected='UNVERIFIED'}
  elseif($caseId -ceq 'CLEANUP_UNKNOWN'){$expected='PRESERVED_UNCONFIRMED'}
  else{$expected='OBSERVATION_REQUIRED'}
  # 외부 source 시험용 callback뿐이다. 실제 native/fixture adapter를 선택하거나 실행하지 않는다.
  # expected를 observer에게 주지 않으며 원 caseId/기대값은 callback 변조와 별도로 보관한다.
  try{$result=& $ObserveSimulation @{caseId=$caseId;fixtureRoot=(Join-Path $plan.root $caseId);kind='SOURCE_SIMULATION'}}
  catch{throw 'DEVELOPMENT_RECOVERY_QA_SIMULATION_INVALID'}
  $keys=@('caseId','outcome','kind','nativeVerified')
  if($result -isnot [hashtable] -or $result.Count -ne $keys.Count -or @($result.Keys|Where-Object{$_ -cnotin $keys}).Count -or
   $result.caseId -isnot [string] -or $result.caseId -cne $caseId -or $result.outcome -isnot [string] -or $result.outcome -cne $expected -or
   $result.kind -isnot [string] -or $result.kind -cne 'SOURCE_SIMULATION' -or $result.nativeVerified -isnot [bool] -or $result.nativeVerified -ne $false){throw 'DEVELOPMENT_RECOVERY_QA_SIMULATION_INVALID'}
  $records+=@{caseId=$caseId;outcome=$expected;kind='SOURCE_SIMULATION';nativeVerified=$false}
 }
 # callback은 임의 외부 코드다. 이 함수는 그 코드의 OS 효과를 관측하거나 격리하지 않는다.
 return @{status='SOURCE_SIMULATION_RECORDED_NOT_OS_VALIDATED';recordedCases=$records.Count;records=$records;executionAuthorized=$false;osVerified=$false;actualOsCases=$null;osEffects='NOT_OBSERVED'}
}
if($MyInvocation.InvocationName -ne '.'){
 if($Plan){Get-DevelopmentRecoveryOsQaPlan|ConvertTo-Json -Depth 3 -Compress}
 else{throw 'DEVELOPMENT_RECOVERY_OS_QA_NOT_AUTHORIZED'}
}
