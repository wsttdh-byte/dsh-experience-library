# 打包可分享的经验库数据包（experience-data.zip + 8 个分片）
#
# 原则：只分发"经验内容"，不分发任何本机状态。
# 排除清单里的文件属于某台机器 / 某个人，被别人拿到会串设备、串统计、泄漏个人记录。
#
# 用法：
#   pwsh -File tools/pack-data-zip.ps1
#   pwsh -File tools/pack-data-zip.ps1 -NoSplit

param(
  [string]$DataDir = (Join-Path $PSScriptRoot '..\data'),
  [string]$OutDir = (Join-Path $PSScriptRoot '..'),
  [int]$Parts = 8,            # 固定 8 片：与 install.ps1 / INSTALL.md 的合并命令一致
  [int]$PartSize = 0,         # >0 时按字节切片，忽略 -Parts
  [switch]$NoSplit
)

$ErrorActionPreference = 'Stop'
$DataDir = (Resolve-Path $DataDir).Path
$OutDir = (Resolve-Path $OutDir).Path

# 必须排除：本机状态 + 个人记录 + 单独发布的大文件
# （用正则匹配"相对 data/ 的路径"）
$SkipRe = '^(models)[\\/]|^__pycache__[\\/]|^(\.device-id|\.sync-state\.json|usage\.jsonl|requirements\.json|sync-queue\.jsonl|audit\.log|cloud-cache\.json|gaps\.json)$'

$zip = Join-Path $OutDir 'experience-data.zip'
if (Test-Path $zip) { Remove-Item $zip -Force }

Write-Host "[1/3] 扫描 $DataDir"
$keep = New-Object System.Collections.Generic.List[object]
foreach ($f in Get-ChildItem $DataDir -Recurse -File -Force) {
  $rel = $f.FullName.Substring($DataDir.Length).TrimStart('\', '/')
  if ($rel -match $SkipRe) { continue }
  $keep.Add($f)
}
Write-Host ("[1/3] 待打包 {0} 个文件（已排除本机状态/个人记录/models）" -f $keep.Count)

Add-Type -AssemblyName System.IO.Compression | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null

Write-Host "[2/3] 压缩中（中文文件名走 .NET，避免 bsdtar 转码失败）"
$raw = [System.IO.File]::Create($zip)
$archive = New-Object System.IO.Compression.ZipArchive($raw, [System.IO.Compression.ZipArchiveMode]::Create, $false)
try {
  $n = 0
  foreach ($f in $keep) {
    $rel = $f.FullName.Substring($DataDir.Length).TrimStart('\', '/')
    $name = 'data/' + ($rel -replace '\\', '/')
    $entry = $archive.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
    $entry.LastWriteTime = $f.LastWriteTime
    $es = $entry.Open()
    # library.db 被运行中的插件占用，必须用共享读打开
    $fsrc = New-Object System.IO.FileStream($f.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try { $fsrc.CopyTo($es) } finally { $fsrc.Dispose(); $es.Dispose() }
    $n++
    if ($n % 5000 -eq 0) { Write-Host "  已写入 $n / $($keep.Count)" }
  }
} finally {
  $archive.Dispose()
  $raw.Dispose()
}

$size = (Get-Item $zip).Length
Write-Host ("[2/3] 完成：{0:N0} B ({1:N1} MB)" -f $size, ($size / 1MB))

# 自检：读回包内条目，确认排除项一个都没进包
$raw = [System.IO.File]::OpenRead($zip)
$a2 = New-Object System.IO.Compression.ZipArchive($raw, [System.IO.Compression.ZipArchiveMode]::Read)
$dbTmp = Join-Path ([System.IO.Path]::GetTempPath()) ("lib-{0}.db" -f [guid]::NewGuid().ToString('N'))
try {
  $names = @($a2.Entries | ForEach-Object { $_.FullName })
  $dbEntry = $a2.Entries | Where-Object { $_.FullName -eq 'data/library.db' } | Select-Object -First 1
  if ($dbEntry) {
    $src = $dbEntry.Open()
    $dst = [System.IO.File]::Create($dbTmp)
    try { $src.CopyTo($dst) } finally { $src.Dispose(); $dst.Dispose() }
  }
} finally { $a2.Dispose(); $raw.Dispose() }

$bad = $names | Where-Object { ($_ -replace '^data/', '') -match $SkipRe }
if ($bad) {
  Write-Host '自检失败：以下个人/本机文件仍在包里 ——' -ForegroundColor Red
  $bad | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
  throw '数据包不干净，已中止'
}
Write-Host "[2/3] 自检通过：$($names.Count) 个条目，无 .device-id / usage.jsonl / requirements.json / models"

if (Test-Path $dbTmp) {
  $check = & python -c "import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);print(c.execute('pragma integrity_check').fetchone()[0]);print(c.execute('select count(*) from entries').fetchone()[0])" $dbTmp 2>&1
  Remove-Item $dbTmp -Force -ErrorAction SilentlyContinue
  $lines = @($check)
  if ($lines.Count -ge 2 -and $lines[0] -eq 'ok') {
    Write-Host "[2/3] library.db 校验通过：integrity=ok，entries=$($lines[1]) 条"
  } else {
    Write-Host "[2/3] library.db 校验失败：$($lines -join ' / ')" -ForegroundColor Red
    throw 'library.db 快照损坏（可能是打包时正好在写库），请重试'
  }
}

if ($NoSplit) { Write-Host '[3/3] 跳过分片'; exit 0 }

if ($PartSize -le 0) { $PartSize = [int][math]::Ceiling($size / [math]::Max(1, $Parts)) }
Write-Host "[3/3] 分片（目标 $Parts 片，每片 $([math]::Round($PartSize/1MB,2)) MB）"
Get-ChildItem $OutDir -Filter 'experience-data.zip.part*' -ErrorAction SilentlyContinue | Remove-Item -Force
$in = [System.IO.File]::OpenRead($zip)
$parts = 0
try {
  $buf = New-Object byte[] $PartSize
  while ($true) {
    $filled = 0
    while ($filled -lt $PartSize) {
      $read = $in.Read($buf, $filled, $PartSize - $filled)
      if ($read -le 0) { break }
      $filled += $read
    }
    if ($filled -eq 0) { break }
    $partPath = Join-Path $OutDir ('experience-data.zip.part{0:D2}' -f $parts)
    $out = [System.IO.File]::Create($partPath)
    try { $out.Write($buf, 0, $filled) } finally { $out.Dispose() }
    Write-Host ("  {0}  {1,10:N0} B" -f (Split-Path $partPath -Leaf), $filled)
    $parts++
    if ($filled -lt $PartSize) { break }
  }
} finally { $in.Dispose() }

Write-Host "完成：$parts 个分片"
