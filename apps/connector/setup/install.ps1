param([string]$Json,[string]$Local=[Environment]::GetFolderPath('LocalApplicationData'),[string]$Desktop=[Environment]::GetFolderPath('Desktop'),[string]$Registry='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',[switch]$NoStart)
$ErrorActionPreference='Stop'
$root=Join-Path $Local 'Programs\AnvilConnector';$app="$root\app";$downloads="$root\downloads";$system="$env:SystemRoot\System32"
function Say($text){Write-Host "  $text"}
function Get-Sha($path){$file=[IO.File]::OpenRead($path);try{[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($file)).Replace('-','').ToLower()}finally{$file.Dispose()}}
function Test-Sha($path,$sha){(Test-Path -LiteralPath $path) -and (Get-Sha $path) -eq $sha}
function Remove-Folder($path){if(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path -Recurse -Force}}
# 방금 만든 폴더는 백신이 잠시 붙잡을 수 있다.
function Move-Folder($from,$to){for($n=0;;$n++){try{[IO.Directory]::Move($from,$to);return}catch{if($n -ge 20){throw};Start-Sleep -Milliseconds 500}}}
function Switch-Folder($new,$to){
 $old="$to.old";Remove-Folder $old
 if(Test-Path -LiteralPath $to){Move-Folder $to $old}
 try{Move-Folder $new $to}catch{if(Test-Path -LiteralPath $old){Move-Folder $old $to};throw}
 Remove-Folder $old
}
# 모든 프로세스의 위치를 읽으면 몇 초가 걸려, 이 폴더에 있는 프로그램 이름만 본다.
function Get-Open{Get-Process -Name node,codex*,rg -ErrorAction SilentlyContinue|Where-Object{try{$_.Path -and $_.Path.StartsWith("$root\",[StringComparison]::OrdinalIgnoreCase)}catch{$false}}}
function Assert-Space($package){
 $need=$package.bytes+$package.installedBytes+100MB;$free=(New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($root))).AvailableFreeSpace
 if($free -lt $need){throw "디스크 공간이 모자랍니다. $([Math]::Ceiling(($need-$free)/1MB))MB를 더 비운 뒤 다시 실행해 주세요."}
}
# 이름은 해시다. 한글 경로를 넘기지 않도록 그 폴더에서 실행한다.
function Get-Package($package,$name){
 $done="$downloads\$($package.sha256)";$part="$done.part";[void][IO.Directory]::CreateDirectory($downloads)
 if(Test-Sha $done $package.sha256){return $done}
 if(!(Test-Sha $part $package.sha256)){
  Say "$name $($package.version)을 내려받습니다. 약 $([Math]::Ceiling($package.bytes/1000000))MB"
  Push-Location -LiteralPath $downloads
  try{& "$system\curl.exe" -fL --progress-bar --retry 2 --connect-timeout 20 -C - -o "$($package.sha256).part" $package.url|Out-Host;$code=$LASTEXITCODE}finally{Pop-Location}
  # 이어 받을 수 없는 조각이면 다음에는 처음부터 받는다.
  if($code -in 22,33,36){Remove-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue}
  if($code -eq 23){throw '내려받은 파일을 저장하지 못했습니다. 디스크 공간을 확인하고 다시 실행해 주세요.'}
  if($code){throw "$name 을(를) 내려받지 못했습니다. 인터넷 연결을 확인하고 다시 실행해 주세요. (curl $code)"}
  if(!(Test-Sha $part $package.sha256)){Remove-Item -LiteralPath $part -Force;throw "받은 $name 파일이 Anvil이 확인한 것과 다릅니다. 쓰지 않고 지웠습니다. 다시 실행해도 같으면 관리자에게 알려 주세요."}
 }
 if(Test-Path -LiteralPath $done){Remove-Item -LiteralPath $done -Force};[IO.File]::Move($part,$done);return $done
}
$lock=New-Object Threading.Mutex($false,'Local\AnvilConnectorSetup');$held=$false
try{
 try{$held=$lock.WaitOne(0)}catch [Threading.AbandonedMutexException]{$held=$true}
 if(!$held){throw '이미 설치하거나 제거하고 있습니다. 그 창이 끝난 뒤 다시 실행해 주세요.'}
 if(![Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64'){throw '64비트 Intel/AMD Windows에서만 설치할 수 있습니다.'}
 $data=$Json|ConvertFrom-Json;[void][IO.Directory]::CreateDirectory($root)
 if(!(Test-Path -LiteralPath $app) -and (Test-Path -LiteralPath "$app.old")){Move-Folder "$app.old" $app}
 if(Test-Path -LiteralPath $app){Say 'Anvil PC 연결을 새로 바꿉니다. 연결 정보는 그대로 둡니다.'}else{
  Say 'Anvil PC 연결을 설치합니다. 이 PC의 폴더에서 Anvil이 일을 할 수 있게 하는 프로그램입니다.'
  Say '  Node  : 연결 프로그램을 실행하는 데 씁니다.'
  Say '  Codex : Anvil이 이 PC에서 일을 맡기는 AI 작업 도구입니다. 이미 맞는 버전이 있으면 받지 않습니다.'
  Say "설치 위치: $root"
  Say '지금 로그인한 Windows 사용자에게만 설치하며 관리자 권한은 필요 없습니다. 지울 때는 Windows 설정의 "설치된 앱"에서 지웁니다.'
 }
 if(Get-Open){Say '"Anvil PC 연결" 창을 닫아 주세요. 닫으면 이어서 설치합니다.';while(Get-Open){Start-Sleep -Seconds 1}}

 $node="$root\node\$($data.node.version)"
 if(!(Test-Sha "$node\node.exe" $data.node.executableSha256)){
  Assert-Space $data.node;$file=Get-Package $data.node 'Node';Remove-Folder "$node.new";[void][IO.Directory]::CreateDirectory("$node.new")
  Add-Type -AssemblyName System.IO.Compression.FileSystem;$zip=[IO.Compression.ZipFile]::OpenRead($file)
  try{[IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($data.node.entry),"$node.new\node.exe")}finally{$zip.Dispose()}
  if(!(Test-Sha "$node.new\node.exe" $data.node.executableSha256)){throw '받은 Node가 Anvil이 확인한 것과 다릅니다.'}
  Switch-Folder "$node.new" $node
 }

 Remove-Folder "$app.new"
 foreach($file in $data.files.PSObject.Properties){$to="$app.new\"+$file.Name.Replace('/','\');[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to));[IO.File]::WriteAllBytes($to,[Convert]::FromBase64String($file.Value))}

 $codex="$root\codex\$($data.codex.version)"
 & "$node\node.exe" "$app.new\runtime\connector.mjs" find-codex --sha256 $data.codex.executableSha256
 if($LASTEXITCODE -ne 0){
  Assert-Space $data.codex;$file=Get-Package $data.codex 'Codex';Say 'Codex를 풀고 있습니다.';Remove-Folder "$codex.new";[void][IO.Directory]::CreateDirectory("$codex.new")
  Push-Location -LiteralPath "$codex.new"
  try{& "$system\tar.exe" -xf "../../downloads/$($data.codex.sha256)";$code=$LASTEXITCODE}finally{Pop-Location}
  if($code -or !(Test-Sha "$codex.new\bin\codex.exe" $data.codex.executableSha256)){Remove-Folder "$codex.new";throw '받은 Codex가 Anvil이 확인한 것과 다릅니다.'}
  Switch-Folder "$codex.new" $codex
 }

 Switch-Folder "$app.new" $app
 $arguments=@("$app\runtime\connector.mjs",'바로가기','--server',$data.origin,'--desktop',$Desktop);if($data.files.'ca.crt'){$arguments+=@('--ca',"$app\ca.crt")}
 & "$node\node.exe" $arguments|Out-Null;if($LASTEXITCODE -ne 0){throw '바탕 화면에 아이콘을 만들지 못했습니다. 다시 실행해 주세요.'}
 $key="$Registry\AnvilConnector";if(!(Test-Path -LiteralPath $key)){[void](New-Item -Path $key -Force)}
 $values=@{DisplayName='Anvil PC 연결';DisplayVersion=$data.version;Publisher='Anvil';InstallLocation=$root;UninstallString="`"$system\cmd.exe`" /c `"`"$app\uninstall.cmd`"`""}
 foreach($name in $values.Keys){Set-ItemProperty -LiteralPath $key -Name $name -Value $values[$name]}
 foreach($name in 'NoModify','NoRepair'){Set-ItemProperty -LiteralPath $key -Name $name -Value 1 -Type DWord}

 # 쓰지 않는 이전 버전과 받은 원본을 지운다. 사용자가 따로 설치한 것은 이 폴더 밖에 있다.
 Remove-Folder $downloads
 foreach($current in $node,$codex){$parent=[IO.Path]::GetDirectoryName($current);if(Test-Path -LiteralPath $parent){Get-ChildItem -LiteralPath $parent -Directory|Where-Object{$_.FullName -ne $current}|ForEach-Object{Remove-Folder $_.FullName}}}
 Say '설치를 마쳤습니다.'
 if(!$NoStart){Say '이어서 연결 창을 엽니다.';Start-Process -FilePath (Join-Path $Desktop 'Anvil PC 연결.cmd')}
}catch{
 Write-Host '';Say $_.Exception.Message;Say '설치를 끝내지 못했습니다.';exit 1
}finally{if($held){$lock.ReleaseMutex()};$lock.Dispose()}
exit 0
