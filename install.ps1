# DSH 经验库 一键安装脚本
#
# 用法（PowerShell 5.1+ / 7+，需要能访问 GitHub）：
#   powershell -ExecutionPolicy Bypass -File install.ps1
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Proxy http://127.0.0.1:7890
#
# 做的事：
#   1. 下载 8 个数据分片 → 合并 → 解压到 %USERPROFILE%\dsh-experience-data（插件会自动识别）
#   2. 下载插件包 dsh-experience-library-<version>.tgz
#   3. 用 dsh CLI 安装插件（找不到 dsh 时提示手动装）
#   4. 复制 skill 到 ~/.dsh/skills/experience-library
#   5. 验证数据条数

param(
  [string]$Proxy = "",
  [string]$DataDir = (Join-Path $env:USERPROFILE "dsh-experience-data"),
  [string]$DataVersion = "v2.0.1",
  [string]$PluginVersion = "v2.1.0",
  [string]$Repo = "wsttdh-byte/dsh-experience-library"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$tmp = Join-Path $env:TEMP ("dsh-exp-lib-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

function Resolve-Proxy {
  if ($Proxy) { return $Proxy }
  foreach ($p in 7890, 7897, 10809, 10808, 1080) {
    try {
      $c = Test-NetConnection -ComputerName 127.0.0.1 -Port $p -InformationLevel Quiet -WarningAction SilentlyContinue
      if ($c) { return "http://127.0.0.1:$p" }
    } catch { }
  }
  return ""
}

function Get-File([string]$Url, [string]$Out, [string]$ProxyAddr) {
  $curlArgs = @("--silent", "--show-error", "--location", "--fail", "--ssl-no-revoke", "--max-time", "600", "-o", $Out, $Url)
  if ($ProxyAddr) { $curlArgs = @("--proxy", $ProxyAddr) + $curlArgs }
  & curl.exe @curlArgs
  if ($LASTEXITCODE -ne 0) { throw "下载失败: $Url" }
}

$p = Resolve-Proxy
Write-Host "== 经验库一键安装 ==" -ForegroundColor Cyan
Write-Host "代理: $(if ($p) { $p } else { '直连' })"
Write-Host "数据目录: $DataDir"

# 1. 数据分片
$base = "https://github.com/$Repo/releases/download/$DataVersion"
$parts = @()
for ($i = 0; $i -lt 64; $i++) {
  $name = "experience-data.zip.part{0:D2}" -f $i
  $out = Join-Path $tmp $name
  Write-Host "[1/5] 下载数据分片 $name ..."
  try { Get-File "$base/$name" $out $p } catch { Write-Host "  第 $i 片不存在，按已下载的 $($parts.Count) 片处理"; break }
  if (-not (Test-Path $out)) { break }
  if ((Get-Item $out).Length -eq 0) { break }
  $parts += $out
}
if ($parts.Count -eq 0) { throw '没有下载到任何数据分片，请检查 Release 资产或网络' }
Write-Host "[1/5] 共 $($parts.Count) 个分片"

# 2. 合并 + 解压
$zip = Join-Path $tmp "experience-data.zip"
Write-Host "[2/5] 合并分片 ..."
$fs = [System.IO.File]::Create($zip)
try {
  foreach ($part in $parts) {
    $bytes = [System.IO.File]::ReadAllBytes($part)
    $fs.Write($bytes, 0, $bytes.Length)
  }
} finally { $fs.Close() }
$extract = Join-Path $tmp "extract"
Write-Host "[3/5] 解压到 $DataDir ..."
Expand-Archive -Path $zip -DestinationPath $extract -Force
$inner = Join-Path $extract "data"
if (-not (Test-Path (Join-Path $inner "manifest.json"))) { $inner = $extract }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Get-ChildItem $inner -Force | ForEach-Object { Copy-Item $_.FullName -Destination $DataDir -Recurse -Force }

# 3. 插件 tgz
$tgz = Join-Path $tmp "dsh-experience-library.tgz"
Write-Host "[4/5] 下载插件 $PluginVersion ..."
Get-File "https://github.com/$Repo/releases/download/$PluginVersion/dsh-experience-library-$($PluginVersion.TrimStart('v')).tgz" $tgz $p

# 4. 安装插件
$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if (-not $dsh) {
  foreach ($cand in @("$env:LOCALAPPDATA\Programs\DeepSeek Harness\dsh.cmd", "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar.unpacked\bin\dsh.cmd")) {
    if (Test-Path $cand) { $dsh = $cand; break }
  }
}
if ($dsh) {
  Write-Host "安装插件 ..."
  & $dsh plugin --profile desktop add $tgz
} else {
  Write-Host "未找到 dsh 命令，请在 DSH 里让 AI 安装本地包：$tgz" -ForegroundColor Yellow
}

# 5. skill + 验证
$skillSrc = Join-Path $PSScriptRoot "experience-library"
if (Test-Path $skillSrc) {
  $skillDst = Join-Path $env:USERPROFILE ".dsh\skills\experience-library"
  New-Item -ItemType Directory -Force -Path $skillDst | Out-Null
  Copy-Item "$skillSrc\*" $skillDst -Recurse -Force
  Write-Host "[5/5] skill 已复制到 $skillDst"
}
$mf = Join-Path $DataDir "manifest.json"
if (Test-Path $mf) {
  $m = Get-Content $mf -Raw -Encoding UTF8 | ConvertFrom-Json
  Write-Host ""
  Write-Host "安装完成：$($m.total) 条有效经验，$($m.shards.Count) 个分片类目" -ForegroundColor Green
  Write-Host "数据目录：$DataDir" -ForegroundColor Green
  Write-Host "重启 DSH 后即可使用（或等插件热加载）。" -ForegroundColor Green
} else {
  Write-Host "警告：未找到 manifest.json，数据可能解压不完整" -ForegroundColor Yellow
}
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
