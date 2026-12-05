# 按当前 plugin/package.json 的版本号发布 Release 并上传资产
#
# 用法：
#   pwsh -File tools/publish-release.ps1 -Notes "更新说明（markdown）"
#   pwsh -File tools/publish-release.ps1 -Notes "..." -ModelZip $false   # 不带向量模型
param(
  [string]$Notes = '',
  [string]$ModelZip = "1"
)

$ErrorActionPreference = 'Stop'
# 代理探测：7890 在监听就走系统代理，否则直连（避免代理没开时硬走死代理）
$ProxyUp = [bool](Test-NetConnection -ComputerName 127.0.0.1 -Port 7890 -InformationLevel Quiet -WarningAction SilentlyContinue)
$NoProxy = -not $ProxyUp
Write-Host ("[0/4] 代理 7890: " + $(if ($ProxyUp) { '在监听 → 走系统代理' } else { '未监听 → 直连' }))

$Repo = 'wsttdh-byte/dsh-experience-library'
$Base = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Pkg = Get-Content (Join-Path $Base 'plugin\package.json') -Raw | ConvertFrom-Json
$Version = $Pkg.version
$Tag = "v$Version"
Write-Host "[1/4] 版本 $Version（tag $Tag）"

$cred = "protocol=https`nhost=github.com`n`n" | git credential fill 2>$null
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
if (-not $token) { throw '没有拿到 GitHub 凭据' }
$auth = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'dsh' }
$authUp = @{ Authorization = "Bearer $token"; 'User-Agent' = 'dsh' }

# tag（已存在就复用）
$exists = git -C $Base tag --list $Tag
if (-not $exists) {
  git -C $Base tag -a $Tag -m "release $Version"
  Write-Host "[2/4] 已创建 tag $Tag"
}
$env:GIT_TERMINAL_PROMPT = '0'
git -C $Base push origin "refs/tags/$Tag" 2>&1 | Select-Object -Last 2
Write-Host "[2/4] tag 已推送"

if (-not $Notes) { $Notes = "版本 $Version" }
$body = @{
  tag_name         = $Tag
  name             = "$Tag"
  body             = $Notes
  draft            = $false
  prerelease       = $false
  target_commitish = 'main'
}
$rel = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Repo/releases" -Headers $auth -Body ($body | ConvertTo-Json -Depth 5) -ContentType 'application/json' -NoProxy:($NoProxy)
Write-Host "[3/4] Release 已建：$($rel.html_url)"

$assets = @()
$tgz = Join-Path $Base "dsh-experience-library-$Version.tgz"
if (-not (Test-Path $tgz)) { throw "找不到 $tgz（先在 plugin 目录 npm pack 并复制到 release 根目录）" }
$assets += @{ path = $tgz; name = (Split-Path $tgz -Leaf) }
if ($ModelZip -ne "0") {
  $model = Join-Path $Base 'bge-small-zh-onnx.zip'
  if (Test-Path $model) { $assets += @{ path = $model; name = 'bge-small-zh-onnx.zip' } }
}

foreach ($a in $assets) {
  $p = (Resolve-Path $a.path).Path
  Write-Host ("[4/4] 上传 {0} ({1:N1} MB) ..." -f $a.name, ((Get-Item $p).Length / 1MB))
  $uri = "https://uploads.github.com/repos/$Repo/releases/$($rel.id)/assets?name=$($a.name)"
  $up = Invoke-RestMethod -Method Post -Uri $uri -Headers $authUp -ContentType 'application/octet-stream' -InFile $p -TimeoutSec 900 -NoProxy:($NoProxy)
  Write-Host ("      已上传 {0:N0} B state={1}" -f $up.size, $up.state)
}

Write-Host "完成：$($rel.html_url)"
