# 推送与发布流程（固定做法）

> 本机已存 GitHub 凭据，**不要再用设备码授权**。以下步骤按顺序执行。

## 1. 取 token（不要打印）

```powershell
$cred = "protocol=https`nhost=github.com`n`n" | git credential fill
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
```

- token 只放在变量里，用完即弃
- 不写进文件、不写进日志、不 echo 出来

## 2. 代理（FlClash 内核经常挂）

系统代理指向 `127.0.0.1:7890`，但这个端口不一定有监听。

```powershell
Get-NetTCPConnection -State Listen -LocalPort 7890
```

| 结果 | 做法 |
|---|---|
| 有监听 | `git -c http.proxy=http://127.0.0.1:7890 push origin main` |
| 没监听 | 先重启 FlClash（`C:\Program Files\FlClash\FlClash.exe`）；仍不行再直连 `git -c http.proxy= -c https.proxy= push origin main` |

> 直连时 github.com 可能被 DNS 污染，失败就优先修代理，不要反复硬试直连。

## 3. 发 Release

用仓库里的 `tools/publish-release.ps1`，它会读取 `plugin/package.json` 的版本来定 tag：

```powershell
# 先改 plugin/package.json 的 version，然后
npm --prefix plugin pack            # 产物复制到仓库根目录
pwsh -File tools/publish-release.ps1 -Notes "更新说明"
```

脚本内部已经做了：tag 创建与推送、Release 创建、资产上传、代理自动探测。

## 4. 推完必须校验（不许跳过）

```powershell
# a) 远端 ref 是否指向本地提交
git ls-remote origin main refs/tags/<tag>

# b) Release 资产的 digest 与本地文件是否一致
#    GitHub 返回的 assets[].digest 形如 sha256:xxxx
#    和 Get-FileHash <本地文件> -Algorithm SHA256 逐字节比对
```

> 只比大小不够：`git push` 报 "Connection was reset" 也可能是**服务端其实成功了**，必须以 `ls-remote` 为准。

## 5. 收尾

- 推送后 `git status` 应只剩有意不提交的大文件（模型 zip、数据分片）
- Release 资产名与 `plugin/package.json` 版本一致，否则用户自动升级会 404
