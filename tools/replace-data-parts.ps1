# 把 Release v2.0.1 上的旧数据分片（含本机状态文件）替换为干净分片，并做全量校验
$ErrorActionPreference = 'Stop'
# 代理探测：7890 在监听就走系统代理，否则直连（避免代理没开时硬走死代理）
$ProxyUp = [bool](Test-NetConnection -ComputerName 127.0.0.1 -Port 7890 -InformationLevel Quiet -WarningAction SilentlyContinue)
$NoProxy = -not $ProxyUp
$Repo = 'wsttdh-byte/dsh-experience-library'
$ReleaseId = 464884851
$Tag = 'v2.0.1'
$Base = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

$cred = "protocol=https`nhost=github.com`n`n" | git credential fill 2>$null
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
if (-not $token) { throw '没有拿到 GitHub 凭据' }
$h = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'dsh' }
$hUp = @{ Authorization = "Bearer $token"; 'User-Agent' = 'dsh' }

# 1) 删旧分片
$rel = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/$ReleaseId" -Headers $h -NoProxy:($NoProxy)
$old = @($rel.assets | Where-Object { $_.name -match '^experience-data\.zip\.part\d+$' })
Write-Host "[1/4] 旧分片 $($old.Count) 个，开始删除"
foreach ($a in $old) {
  Invoke-RestMethod -Method Delete -Uri "https://api.github.com/repos/$Repo/releases/assets/$($a.id)" -Headers $h -NoProxy:($NoProxy)
  Write-Host "      已删 $($a.name)"
}

# 2) 上传干净分片
$parts = Get-ChildItem $Base -Filter 'experience-data.zip.part*' | Sort-Object Name
if ($parts.Count -eq 0) { throw '本地没有干净分片，先跑 tools/pack-data-zip.ps1' }
Write-Host "[2/4] 上传 $($parts.Count) 个干净分片"
foreach ($p in $parts) {
  $uri = "https://uploads.github.com/repos/$Repo/releases/$ReleaseId/assets?name=$($p.Name)"
  $up = Invoke-RestMethod -Method Post -Uri $uri -Headers $hUp -ContentType 'application/octet-stream' -InFile $p.FullName -TimeoutSec 900 -NoProxy:($NoProxy)
  Write-Host ("      {0}  {1,10:N0} B  state={2}" -f $p.Name, $up.size, $up.state)
}

# 3) 核对线上大小
$rel2 = Invoke-RestMethod "https://api.github.com/repos/$Repo/releases/$ReleaseId" -Headers $h -NoProxy:($NoProxy)
$online = @($rel2.assets | Where-Object { $_.name -match '^experience-data\.zip\.part\d+$' } | Sort-Object name)
Write-Host "[3/4] 线上现有 $($online.Count) 片"
$mismatch = @()
foreach ($p in $parts) {
  $o = $online | Where-Object { $_.name -eq $p.Name }
  if (-not $o) { $mismatch += "$($p.Name) 缺失"; continue }
  if ($o.size -ne $p.Length) { $mismatch += "$($p.Name) 大小 $($o.size) != $($p.Length)" }
}
if ($mismatch) { $mismatch | ForEach-Object { Write-Host "      ✗ $_" -ForegroundColor Red }; throw '上传后大小不一致' }
Write-Host "      大小全部一致"

# 4) 下载回来逐片校验并合并比对
Write-Host '[4/4] 下载校验（逐片 SHA256 + 合并后与本地整包比对）'
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('dl-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$merged = Join-Path $tmp 'merged.zip'
$out = [System.IO.File]::Create($merged)
try {
  foreach ($p in $parts) {
    $o = $online | Where-Object { $_.name -eq $p.Name }
    $dst = Join-Path $tmp $p.Name
    Invoke-WebRequest -Uri "https://api.github.com/repos/$Repo/releases/assets/$($o.id)" -Headers @{ Authorization = "Bearer $token"; Accept = 'application/octet-stream'; 'User-Agent' = 'dsh' } -OutFile $dst -MaximumRedirection 10 -NoProxy:($NoProxy) -TimeoutSec 900
    $hLocal = (Get-FileHash $p.FullName -Algorithm SHA256).Hash
    $hDl = (Get-FileHash $dst -Algorithm SHA256).Hash
    if ($hLocal -ne $hDl) { throw "$($p.Name) 内容不一致（本地 $hLocal / 线上 $hDl）" }
    Write-Host "      $($p.Name) SHA256 一致"
    $bytes = [System.IO.File]::ReadAllBytes($dst)
    $out.Write($bytes, 0, $bytes.Length)
  }
} finally { $out.Dispose() }

$hMerged = (Get-FileHash $merged -Algorithm SHA256).Hash
$hZip = (Get-FileHash (Join-Path $Base 'experience-data.zip') -Algorithm SHA256).Hash
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
if ($hMerged -ne $hZip) { throw "合并结果与本地整包不一致（$hMerged / $hZip）" }
Write-Host "      合并 SHA256 = $hMerged （与本地整包一致）"
Write-Host "完成：https://github.com/$Repo/releases/tag/$Tag"
