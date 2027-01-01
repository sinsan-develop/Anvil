# 운영 서버에서 Anvil 전체 백업을 만들어 이 PC로 받는다. 받은 파일은 잠기지 않는다.
#  -Register : 보관 폴더를 만들고, 이 파일을 사용자 폴더에 복사해 매일 받는 Windows 예약 작업으로 등록한다
#  (없음)    : 지금 한 번 받는다
#  -Scheduled: 예약 실행. 최근 기준 시각(-At) 뒤에 받은 백업이 있으면 그냥 끝내고, 없으면 받는다. 한 시간마다 돌아 놓치거나 실패한 날도 나중에 받는다
# 결과는 보관 폴더의 backup.log에 적는다. 모두 실패하면 바탕 화면에 알림 파일을 두고, 다음에 성공하면 지운다.
# 서버가 첨부 기록에 이상이 있다고 하거나 확인하지 못하면 다른 알림 파일을 두고, 정상이 될 때까지 지난 백업을 지우지 않는다.
param([string]$Server = 'daon-server', [string]$Target = 'D:\Backup\Anvil', [string]$At = '12:30', [int]$KeepDays = 14, [int]$Tries = 5, [int]$WaitSeconds = 120, [switch]$Register, [switch]$Scheduled)
$ErrorActionPreference = 'Stop'
$Target = [IO.Path]::GetFullPath($Target).TrimEnd('\')
$notice = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Anvil 백업 실패.txt'
$alert = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Anvil 저장 기록 이상.txt'; $broken = '저장 기록에 이상이 보입니다'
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
  $run = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$copy`" -Server $Server -Target `"$Target`" -At `"$At`" -KeepDays $KeepDays -Scheduled"
  $daily = New-ScheduledTaskTrigger -Daily -At $At
  $daily.Repetition = (New-ScheduledTaskTrigger -Once -At $At -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 1)).Repetition
  # 켜 두면 하루가 끝나는 기준 시각에 Windows가 받던 백업을 강제로 끊는다.
  $daily.Repetition.StopAtDurationEnd = $false
  Register-ScheduledTask -ErrorAction Stop -TaskName $task -Force -Description 'Anvil 운영 백업을 이 PC로 받는다' `
    -Action (New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $run) -Trigger $daily `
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
    if ($lines.Count -gt 5000) { Set-Content -LiteralPath $log -Encoding UTF8 -Value $lines[-4000..-1] }
  } catch { }
}
# 표준 오류에 글이 나와도 멈추지 않고 종료 코드로 판단한다.
function Invoke-Native([string]$exe, [string[]]$list, [switch]$Keep) {
  $ErrorActionPreference = 'Continue'
  $out = @(& $exe @list 2>&1 | ForEach-Object { "$_" })
  if ($LASTEXITCODE -and -not $Keep) { throw "$exe exit=$LASTEXITCODE $(($out | Select-Object -Last 2) -join ' ')" }
  $out
}
$link = '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'
# -n이 없으면 창 없이 실행할 때 ssh가 입력을 기다리며 늦게 끝난다.
function Invoke-Server([string]$command) { Invoke-Native 'ssh' (@('-n') + $link + $Server + $command) }

function Get-LastBackup { Get-ChildItem -LiteralPath $Target -File -Filter $pattern -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1 }
# 처음 알린 날짜와 그 전의 마지막 백업을 남긴다. 이미 알린 이상을 '확인하지 못함'으로 덮지 않는다.
function Write-Alert([string]$check) {
  try {
    $old = if (Test-Path -LiteralPath $alert) { @(Get-Content -LiteralPath $alert -Encoding UTF8) } else { @() }
    if ($old -and ($check -eq 'UNKNOWN' -or $old[0] -match $broken)) { return }
    $last = Get-LastBackup
    $before = if ($old.Count -gt 1) { $old[1] } elseif ($last) { "이 알림 전의 마지막 백업: $($last.Name)" } else { '이 알림 전에 받아 둔 백업이 없습니다.' }
    $what = if ($check -eq 'FAILED') { "Anvil $broken. 확인이 필요합니다." } else { 'Anvil 저장 기록을 확인하지 못했습니다.' }
    Set-Content -LiteralPath $alert -Encoding UTF8 -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') $what", $before, "백업은 계속 받습니다. 지난 백업을 지우지 않아 $Target 에 쌓입니다.", "자세한 기록: $Target\backup.log", '다음 확인에서 정상이면 이 파일은 저절로 지워집니다.'
  } catch { Write-Log "이상 알림을 쓰지 못함 $($_.Exception.Message)" }
}

function Receive-Backup {
  # 받는 중에 PC가 꺼져 남은 조각을 치운다.
  Get-ChildItem -LiteralPath $Target -File -Filter "$pattern.part" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -ErrorAction SilentlyContinue
  # 백업이 끝난 뒤 기록을 확인하다 연결이 끊겨도, 끝난 백업은 받는다.
  $made = @(Invoke-Native 'ssh' (@('-n') + $link + $Server + 'mkdir -p -m 700 ~/backups && bash ~/deploy/anvil/scripts/production.sh backup ~/backups') -Keep); $code = $LASTEXITCODE
  $check = if (($made -join "`n") -match '(?m)^STORAGE_CHECK (OK|FAILED|UNKNOWN)\b.*') { $Matches[1]; $line = $Matches[0] } elseif ($code) { 'UNKNOWN'; $line = "STORAGE_CHECK 결과 없음 exit=$code" }
  if ($code -and -not ($made -match '^BACKUP_READY ')) { throw "ssh exit=$code $(($made | Select-Object -Last 2) -join ' ')" }
  if ($check -eq 'UNKNOWN') { $line += " $(($made -notmatch '^(BACKUP_READY|STORAGE_CHECK) ' | Select-Object -Last 3) -join ' ')" }
  $made = $made -join "`n"
  if ($made -notmatch 'BACKUP_READY (/[A-Za-z0-9_./-]+/(anvil-production-backup-\d{8}-\d{6}\.tar\.gz)) \d+') { throw 'BACKUP_NOT_REPORTED' }
  $remote = $Matches[1]; $name = $Matches[2]; $part = Join-Path $Target "$name.part"
  # 뒤에서 파일을 받지 못해도 이상은 알린다.
  if ($check) { Write-Log $line }
  if ($check -in 'FAILED', 'UNKNOWN') { Write-Alert $check }
  try {
    $want = (@(Invoke-Server "sha256sum $remote")[-1] -split '\s+')[0]
    Invoke-Native 'scp' (@('-q') + $link + "${Server}:$remote" + $part) | Out-Null
    if ($want -notmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash -ne $want) { throw 'BACKUP_HASH_MISMATCH' }
    $last = Get-LastBackup
    Move-Item -LiteralPath $part -Destination (Join-Path $Target $name)
  } finally {
    # 이번에 만든 서버 쪽 파일만 지운다. 못 지워도 서버가 14일 뒤에 지운다.
    try { Invoke-Server "rm -f $remote" | Out-Null } catch { Write-Log "서버 파일을 지우지 못함 $name" }
    if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part }
  }
  Write-Log "성공 $name"
  # 매일 받으면 간격은 하루 안팎이다.
  if ($last -and $last.LastWriteTime -lt (Get-Date).AddHours(-25)) { Write-Log "빠진 날이 있었음. $([math]::Round(((Get-Date) - $last.LastWriteTime).TotalDays, 1))일 만에 받음" }
  try { if (Test-Path -LiteralPath $notice) { Remove-Item -LiteralPath $notice } } catch { Write-Log "실패 알림을 지우지 못함 $($_.Exception.Message)" }
  try { if ($check -eq 'OK' -and (Test-Path -LiteralPath $alert)) { Remove-Item -LiteralPath $alert } } catch { Write-Log "이상 알림을 지우지 못함 $($_.Exception.Message)" }
  # 확인을 모르는 옛 서버($check가 빈 값)라도 이상 알림이 남아 있으면 지난 것을 지우지 않는다.
  if ($check -ne 'OK' -and ($check -or (Test-Path -LiteralPath $alert))) { Write-Log '지난 백업을 지우지 않음'; return }
  # 새 백업을 받은 뒤에만 지난 것을 지운다. 오래 꺼 둔 PC에서도 최근 3개는 남긴다. 못 지워도 받은 백업은 성공이다.
  try {
    Get-ChildItem -LiteralPath $Target -File -Filter $pattern | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item
  } catch { Write-Log "정리하지 못함 $($_.Exception.Message)" }
}

if ($Scheduled) {
  $due = (Get-Date).Date + ([datetime]$At).TimeOfDay; if ($due -gt (Get-Date)) { $due = $due.AddDays(-1) }
  $last = Get-LastBackup
  if ($last -and $last.LastWriteTime -ge $due) { exit 0 }
}

# 지난 백업을 지우지 않는 동안 디스크를 채우지 않게 한다. 남은 공간을 읽지 못하면 그대로 받는다.
$last = Get-LastBackup; $free = $null; $full = $false
try { $free = ([IO.DriveInfo]$Target).AvailableFreeSpace } catch { }
if ($last -and $null -ne $free -and $free -lt 3 * $last.Length) { $full = $true; $Tries = 0; Write-Log "실패 이 PC의 남은 공간이 모자람 $([math]::Floor($free / 1MB))MB" }

for ($i = 1; $i -le $Tries; $i++) {
  try { Receive-Backup; exit 0 } catch { Write-Log "실패 $i/$Tries $($_.Exception.Message)" }
  if ($i -lt $Tries) { Start-Sleep -Seconds $WaitSeconds }
}
$last = Get-LastBackup
$text = if ($last) { "마지막 백업: $($last.LastWriteTime.ToString('yyyy-MM-dd HH:mm'))" } else { '받아 둔 백업이 없습니다.' }
if ($full) { $text += "`r`n이 PC의 남은 공간이 모자랍니다. $Target 의 지난 백업을 다른 곳으로 옮겨 주세요." }
Set-Content -LiteralPath $notice -Encoding UTF8 -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') Anvil 백업을 받지 못했습니다.", $text, "자세한 기록: $Target\backup.log", '다음 백업이 성공하면 이 파일은 저절로 지워집니다.'
exit 1
