# 创建 v2.5.0 Release 并上传资产（用 Windows 凭据里的 GitHub token，直连、不走死代理）
$ErrorActionPreference = 'Stop'
# 代理探测：7890 在监听就走系统代理，否则直连。
# 不要硬编码 -NoProxy：代理没开时直连可能被 DNS 污染/阻断，反而全线失败。
$ProxyUp = [bool](Test-NetConnection -ComputerName 127.0.0.1 -Port 7890 -InformationLevel Quiet -WarningAction SilentlyContinue)
$NoProxy = -not $ProxyUp
Write-Host ("[0/4] 代理 7890: " + $(if ($ProxyUp) { '在监听 → 走系统代理' } else { '未监听 → 直连' }))
$Repo = 'wsttdh-byte/dsh-experience-library'
$Tag = 'v2.5.0'

# 1) 取 token（不打印）
$cred = "protocol=https`nhost=github.com`n`n" | git credential fill 2>$null
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
if (-not $token) { throw '没有拿到 GitHub 凭据' }
$auth = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'dsh' }
Write-Host "[1/4] 凭据就绪（长度 $($token.Length)）"

# 2) 建 tag 并推送
$exists = git -C $PSScriptRoot/.. tag --list $Tag
if (-not $exists) {
  git -C $PSScriptRoot/.. tag -a $Tag -m "v2.5.0: experience-library sidebar panel (health/trend/entry detail/search)"
  Write-Host "[2/4] 已创建本地 tag $Tag"
}
$env:GIT_TERMINAL_PROMPT = '0'
git -C $PSScriptRoot/.. -c http.proxy= -c https.proxy= push origin "refs/tags/$Tag" 2>&1 | Select-Object -Last 3
Write-Host "[2/4] tag 已推送"

# 3) 建 Release
$body = @{
  tag_name = $Tag
  name     = 'v2.5.0 — 经验库侧边栏可视化升级'
  body     = @"
## 侧边栏面板升级

- **健康度**：有效 / 已精修 / 类目 / 缺口
- **检索模式**：实时显示「向量+关键词（512 维）」或纯关键词
- **近 7 天趋势**：迷你柱状图，绿色=当天有沉淀
- **使用记录可点开**：点击任意一条，直接看这条经验的全文（新只读接口 ``/entry``）
- **面板内检索**：直接搜经验库，点结果看全文（新只读接口 ``/search``）
- **一键入口**：输入框旁「📚 经验库」按钮

## 隐私

- 只读浏览不写入 ``usage.jsonl``：面板里翻记录不会污染「模型用了多少条经验」的统计
- 需求板（``requirements.json``）始终是本机文件，不同步、不上传

## 安装

``````
dsh plugin --profile desktop add dsh-experience-library-2.5.0.tgz
``````

或直接对 DSH 说：把这个 tgz 装成插件。
"@
  draft = $false
  prerelease = $false
}
$rel = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Repo/releases" -Headers $auth -Body ($body | ConvertTo-Json -Depth 5) -ContentType 'application/json' -NoProxy:($NoProxy)
Write-Host "[3/4] Release 已建：$($rel.html_url)  id=$($rel.id)"

# 4) 上传资产
$base = Join-Path $PSScriptRoot '..'
$assets = @(
  @{ path = (Join-Path $base 'dsh-experience-library-2.5.0.tgz'); name = 'dsh-experience-library-2.5.0.tgz' }
)
$model = Join-Path $base 'bge-small-zh-onnx.zip'
if (Test-Path $model) { $assets += @{ path = $model; name = 'bge-small-zh-onnx.zip' } }

foreach ($a in $assets) {
  $p = (Resolve-Path $a.path).Path
  $size = (Get-Item $p).Length
  Write-Host ("[4/4] 上传 {0} ({1:N1} MB) ..." -f $a.name, ($size / 1MB))
  $uri = "https://uploads.github.com/repos/$Repo/releases/$($rel.id)/assets?name=$($a.name)"
  $up = Invoke-RestMethod -Method Post -Uri $uri -Headers $auth -ContentType 'application/octet-stream' -InFile $p -TimeoutSec 600 -NoProxy:($NoProxy)
  Write-Host ("      已上传 {0:N0} B  state={1}" -f $up.size, $up.state)
}

Write-Host "完成：$($rel.html_url)"
