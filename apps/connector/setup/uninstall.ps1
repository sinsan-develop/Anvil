param([string]$Json,[string]$Local=[Environment]::GetFolderPath('LocalApplicationData'),[string]$Desktop=[Environment]::GetFolderPath('Desktop'),[string]$Registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',[switch]$NoStart)
$ErrorActionPreference='Stop'
$root=Join-Path $Local 'Programs\AnvilConnector'
function Say($text){Write-Host "  $text"}
# 모든 프로세스의 위치를 읽으면 몇 초가 걸려, 이 폴더에 있는 프로그램 이름만 본다.
function Get-Open{Get-Process -Name node,codex*,rg -ErrorAction SilentlyContinue|Where-Object{try{$_.Path -and $_.Path.StartsWith("$root\",[StringComparison]::OrdinalIgnoreCase)}catch{$false}}}
$lock=New-Object Threading.Mutex($false,'Local\AnvilConnectorSetup');$held=$false
try{
 try{$held=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$held=$true}
 if(!$held){throw '이미 설치하거나 제거하고 있습니다. 그 창이 끝난 뒤 다시 실행해 주세요.'}
 if(Get-Open){Say '"Anvil PC 연결" 창을 닫아 주세요. 닫으면 이어서 제거합니다.';while(Get-Open){Start-Sleep -Seconds 1}}
 # 이 폴더의 프로그램을 여는 아이콘만 지운다.
 $icon=Join-Path $Desktop 'Anvil PC 연결.cmd'
 if((Test-Path -LiteralPath $icon) -and [IO.File]::ReadAllText($icon).Contains("$root\app\".Replace('%','%%'))){Remove-Item -LiteralPath $icon -Force}
 for($n=0;Test-Path -LiteralPath $root;$n++){try{Remove-Item -LiteralPath $root -Recurse -Force}catch{if($n -ge 20){throw "파일을 쓰는 프로그램이 있어 다 지우지 못했습니다: $root"};Start-Sleep -Milliseconds 500}}
 # 파일을 다 지운 뒤에 목록에서 뺀다. 그래야 도중에 멈춰도 다시 제거할 수 있다.
 if(Test-Path -LiteralPath "$Registry\AnvilConnector"){Remove-Item -LiteralPath "$Registry\AnvilConnector" -Recurse -Force}
 Say '프로그램을 제거했습니다.'
 Say '이 PC의 등록 키는 암호화된 채 남아 있습니다. Anvil 화면에서 이 PC의 신뢰를 해제해야 연결이 완전히 끝납니다.'
}catch{
 Write-Host '';Say $_.Exception.Message;Say '제거를 끝내지 못했습니다.';exit 1
}finally{if($held){$lock.ReleaseMutex()};$lock.Dispose()}
exit 0
