# 운영 서버에서 Anvil 전체 백업을 만들어 이 PC로 받는다. 받은 파일은 잠기지 않는다.
#  -Register : 보관 폴더를 만들고, 이 파일을 사용자 폴더에 복사해 매일 한 번 실행하는 Windows 예약 작업으로 등록한다
#  (없음)    : 지금 한 번 받는다
# 결과는 보관 폴더의 backup.log에 적는다. 모두 실패하면 바탕 화면에 알림 파일을 두고, 다음에 성공하면 지운다.
param([string]$Server = 'daon-server', [string]$Target = 'D:\Backup\Anvil', [string]$At = '12:30', [int]$KeepDays = 14, [int]$Tries = 5, [int]$WaitSeconds = 120, [switch]$Register)
$ErrorActionPreference = 'Stop'
$Target = [IO.Path]::GetFullPath($Target).TrimEnd('\')
$notice = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Anvil 백업 실패.txt'
$task = 'Anvil Backup'; $pattern = 'anvil-production-backup-*.tar.gz'

if ($Register) {
  # 다른 자료가 있는 폴더의 권한을 바꾸지 않는다.
  if (Test-Path -LiteralPath $Target) { if (Get-ChildItem -LiteralPath $Target -Force | Where-Object { $_.Name -notlike 'anvil-production-backup-*' -and $_.Name -ne 'backup.log' }) { throw 'TARGET_HAS_OTHER_FILES' } }
  else { New-Item -ItemType Directory -Path $Target | Out-Null }
  # 백업에는 로그인 정보가 들어 있다. 이 PC의 다른 사용자가 읽지 못하게 한다.
  & icacls.exe $Target /inheritance:r /grant:r "*$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE) { throw 'FOLDER_PERMISSION_FAILED' }
  # 실행할 파일은 다른 사용자가 바꿀 수 없는 사용자 폴더에 둔다.
  $copy = Join-Path $env:USERPROFILE '.anvil-backup\pull-production-backup.ps1'
  if ($PSCommandPath -ne $copy) { New-Item -ItemType Directory -Force -Path (Split-Path $copy) | Out-Null; Copy-Item -LiteralPath $PSCommandPath -Destination $copy -Force }
  $run = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$copy`" -Server $Server -Target `"$Target`" -KeepDays $KeepDays"
  Register-ScheduledTask -ErrorAction Stop -TaskName $task -Force -Description 'Anvil 운영 백업을 이 PC로 받는다' `
    -Action (New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $run) -Trigger (New-ScheduledTaskTrigger -Daily -At $At) `
    -Principal (New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited) `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3)) | Out-Null
  "REGISTERED $task $At $Target"
  exit 0
}

# 기록을 못 해도 백업과 알림은 계속한다.
function Write-Log([string]$text) {
  try {
    $log = Join-Path $Target 'backup.log'
    Add-Content -LiteralPath $log -Encoding UTF8 -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text"
    $lines = @(Get-Content -LiteralPath $log -Encoding UTF8)
    if ($lines.Count -gt 500) { Set-Content -LiteralPath $log -Encoding UTF8 -Value $lines[-400..-1] }
  } catch { }
}
# 표준 오류에 글이 나와도 멈추지 않고 종료 코드로 판단한다.
function Invoke-Native([string]$exe, [string[]]$list) {
  $ErrorActionPreference = 'Continue'
  $out = @(& $exe @list 2>&1 | ForEach-Object { "$_" })
  if ($LASTEXITCODE) { throw "$exe exit=$LASTEXITCODE $(($out | Select-Object -Last 2) -join ' ')" }
  $out
}
$link = '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'
# -n이 없으면 창 없이 실행할 때 ssh가 입력을 기다리며 늦게 끝난다.
function Invoke-Server([string]$command) { Invoke-Native 'ssh' (@('-n') + $link + $Server + $command) }

function Receive-Backup {
  # 받는 중에 PC가 꺼져 남은 조각을 치운다.
  Get-ChildItem -LiteralPath $Target -File -Filter "$pattern.part" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -ErrorAction SilentlyContinue
  $made = (Invoke-Server 'mkdir -p -m 700 ~/backups && bash ~/deploy/anvil/scripts/production.sh backup ~/backups') -join "`n"
  if ($made -notmatch 'BACKUP_READY (/[A-Za-z0-9_./-]+/(anvil-production-backup-\d{8}-\d{6}\.tar\.gz)) \d+') { throw 'BACKUP_NOT_REPORTED' }
  $remote = $Matches[1]; $name = $Matches[2]; $part = Join-Path $Target "$name.part"
  try {
    $want = (@(Invoke-Server "sha256sum $remote")[-1] -split '\s+')[0]
    Invoke-Native 'scp' (@('-q') + $link + "${Server}:$remote" + $part) | Out-Null
    if ($want -notmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash -ne $want) { throw 'BACKUP_HASH_MISMATCH' }
    Move-Item -LiteralPath $part -Destination (Join-Path $Target $name)
  } finally {
    # 이번에 만든 서버 쪽 파일만 지운다. 못 지워도 서버가 14일 뒤에 지운다.
    try { Invoke-Server "rm -f $remote" | Out-Null } catch { Write-Log "서버 파일을 지우지 못함 $name" }
    if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part }
  }
  Write-Log "성공 $name"
  # 새 백업을 받은 뒤에만 지난 것을 지운다. 오래 꺼 둔 PC에서도 최근 3개는 남긴다. 못 지워도 받은 백업은 성공이다.
  try {
    if (Test-Path -LiteralPath $notice) { Remove-Item -LiteralPath $notice }
    Get-ChildItem -LiteralPath $Target -File -Filter $pattern | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item
  } catch { Write-Log "정리하지 못함 $($_.Exception.Message)" }
}

for ($i = 1; $i -le $Tries; $i++) {
  try { Receive-Backup; exit 0 } catch { Write-Log "실패 $i/$Tries $($_.Exception.Message)" }
  if ($i -lt $Tries) { Start-Sleep -Seconds $WaitSeconds }
}
$last = Get-ChildItem -LiteralPath $Target -File -Filter $pattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
$text = if ($last) { "마지막 백업: $($last.LastWriteTime.ToString('yyyy-MM-dd HH:mm'))" } else { '받아 둔 백업이 없습니다.' }
Set-Content -LiteralPath $notice -Encoding UTF8 -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') Anvil 백업을 받지 못했습니다.", $text, "자세한 기록: $Target\backup.log", '다음 백업이 성공하면 이 파일은 저절로 지워집니다.'
exit 1
