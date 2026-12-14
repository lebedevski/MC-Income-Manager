#requires -Version 5.1
<#
.SYNOPSIS
  给 mccash.exe（或安装包）做 Authenticode 签名。

.DESCRIPTION
  Windows 的 exe 只有带上受信任 CA 签发的代码签名证书，才会消除 SmartScreen 的「未知发布者」。
  自签名证书能签、也能校验（需要把 .cer 装进「受信任的根证书颁发机构」），但**不会**让
  SmartScreen 放行 —— 想让用户直接双击不报警，得买 OV/EV 代码签名证书，或用 Azure Trusted Signing。

.EXAMPLE
  # 1) 先用证书存储里的证书签（推荐，私钥不落地）
  .\scripts\sign-windows.ps1 -Exe .\mccash-dist\mccash-windows-x64-portable.exe -Thumbprint BB2046336683F5DCEF13869F5951C439E68A86F5

.EXAMPLE
  # 2) 用 pfx 文件签（CI 里就是这种形式，证书以 base64 存 secret）
  .\scripts\sign-windows.ps1 -Exe .\mccash-dist\mccash-windows-x64-portable.exe -Pfx .\mccash-signing.pfx -Password mccash

.EXAMPLE
  # 3) 生成一张自签名代码签名证书（仅自用/测试）
  New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=lebedevski, O=mccash, C=CN" `
    -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -KeyUsage DigitalSignature `
    -CertStoreLocation "Cert:\CurrentUser\My" -NotAfter (Get-Date).AddYears(5)
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Pfx,
  [string]$Password,
  [string]$Thumbprint
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Exe)) { throw "找不到文件：$Exe" }

$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending | Select-Object -First 1
if (-not $signtool) { throw '找不到 signtool.exe，请安装 Windows SDK 的「Signing Tools for Desktop Apps」' }

$signArgs = @('sign', '/fd', 'SHA256')
if ($Thumbprint) {
  $signArgs += @('/sha1', $Thumbprint)
} elseif ($Pfx) {
  if (-not (Test-Path $Pfx)) { throw "找不到证书：$Pfx" }
  $signArgs += @('/f', (Resolve-Path $Pfx).Path)
  if ($Password) { $signArgs += @('/p', $Password) }
} else {
  throw '请用 -Thumbprint 或 -Pfx 指定证书'
}

# 时间戳服务器；连不上就退回不带时间戳（签名依旧有效，只是证书过期后失效）
$signArgs += @('/tr', 'http://timestamp.digicert.com', '/td', 'SHA256')

Write-Host "▶ 签名 $Exe"
& $signtool.FullName @signArgs $Exe
if ($LASTEXITCODE -ne 0) {
  Write-Warning '带时间戳签名失败，改用不带时间戳重试（离线环境常见）'
  $fallback = @('sign', '/fd', 'SHA256') + ($signArgs | Select-Object -Skip 3 | Where-Object { $_ -notin '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256' })
  & $signtool.FullName @fallback $Exe
  if ($LASTEXITCODE -ne 0) { throw '签名失败' }
}

Write-Host '▶ 校验'
& $signtool.FullName verify /pa /v $Exe
$status = (Get-AuthenticodeSignature $Exe)
[pscustomobject]@{
  File      = (Split-Path $Exe -Leaf)
  Status    = $status.Status
  Signer    = $status.SignerCertificate.Subject
  Thumbprint = $status.SignerCertificate.Thumbprint
  Timestamped = [bool]$status.TimeStamperCertificate
} | Format-List
