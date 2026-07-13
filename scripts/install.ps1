[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)]
    [int]$Port = 8765,
    [switch]$RotateToken,
    [switch]$SkipPythonSetup,
    [switch]$SkipCodexConfig
)

$ErrorActionPreference = "Stop"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$PluginSource = Join-Path $ProjectRoot "plugin"
$ExtensionRoot = Join-Path $env:APPDATA "Adobe\CEP\extensions\com.illustrator.mcp.bridge"
$RuntimeRoot = Join-Path $env:LOCALAPPDATA "IllustratorMCP"
$RuntimeConfig = Join-Path $RuntimeRoot "config.json"
$CodexConfig = Join-Path $env:USERPROFILE ".codex\config.toml"

function New-CapabilityToken {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([BitConverter]::ToString($bytes)).Replace("-", "").ToLowerInvariant()
}

function Read-ExistingToken {
    if (-not (Test-Path -LiteralPath $RuntimeConfig)) {
        return $null
    }
    try {
        $config = Get-Content -Raw -LiteralPath $RuntimeConfig | ConvertFrom-Json
        if ($config.token -is [string] -and $config.token.Length -ge 32) {
            return $config.token
        }
    } catch {
        return $null
    }
    return $null
}

function Set-CodexConfig {
    param([string]$Token, [int]$BridgePort)

    $pythonCommand = Join-Path $ProjectRoot ".venv\Scripts\illustrator-mcp.exe"
    $tokenLine = 'ILLUSTRATOR_MCP_TOKEN = "' + $Token + '"'
    $portLine = 'ILLUSTRATOR_MCP_PORT = "' + $BridgePort + '"'

    $lines = New-Object 'System.Collections.Generic.List[string]'
    if (Test-Path -LiteralPath $CodexConfig) {
        foreach ($line in [IO.File]::ReadAllLines($CodexConfig)) {
            $lines.Add($line)
        }
    }

    $serverHeader = "[mcp_servers.illustrator]"
    $envHeader = "[mcp_servers.illustrator.env]"
    $serverIndex = $lines.IndexOf($serverHeader)
    $envIndex = $lines.IndexOf($envHeader)

    if ($serverIndex -lt 0) {
        if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -ne "") {
            $lines.Add("")
        }
        $lines.Add($serverHeader)
        $escapedCommand = $pythonCommand.Replace("'", "''")
        $lines.Add("command = '" + $escapedCommand + "'")
        $lines.Add("")
        $lines.Add($envHeader)
        $lines.Add($tokenLine)
        $lines.Add($portLine)
    } else {
        if ($envIndex -lt 0) {
            $lines.Add("")
            $lines.Add($envHeader)
            $lines.Add($tokenLine)
            $lines.Add($portLine)
        } else {
            $sectionEnd = $lines.Count
            for ($i = $envIndex + 1; $i -lt $lines.Count; $i += 1) {
                if ($lines[$i] -match '^\[') {
                    $sectionEnd = $i
                    break
                }
            }

            $tokenFound = $false
            $portFound = $false
            for ($i = $envIndex + 1; $i -lt $sectionEnd; $i += 1) {
                if ($lines[$i] -match '^ILLUSTRATOR_MCP_TOKEN\s*=') {
                    $lines[$i] = $tokenLine
                    $tokenFound = $true
                } elseif ($lines[$i] -match '^ILLUSTRATOR_MCP_PORT\s*=') {
                    $lines[$i] = $portLine
                    $portFound = $true
                }
            }
            if (-not $tokenFound) {
                $lines.Insert($sectionEnd, $tokenLine)
                $sectionEnd += 1
            }
            if (-not $portFound) {
                $lines.Insert($sectionEnd, $portLine)
            }
        }
    }

    $codexDirectory = Split-Path -Parent $CodexConfig
    [IO.Directory]::CreateDirectory($codexDirectory) | Out-Null
    [IO.File]::WriteAllLines($CodexConfig, $lines, $Utf8NoBom)
}

if (-not (Test-Path -LiteralPath $PluginSource)) {
    throw "找不到 CEP 插件源码：$PluginSource"
}

if (-not $SkipPythonSetup) {
    $VenvPython = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path -LiteralPath $VenvPython)) {
        python -m venv (Join-Path $ProjectRoot ".venv")
    }
    & $VenvPython -m pip install -e $ProjectRoot
    if ($LASTEXITCODE -ne 0) {
        throw "Python MCP Server 安装失败"
    }
}

[IO.Directory]::CreateDirectory($ExtensionRoot) | Out-Null
Copy-Item -Path (Join-Path $PluginSource "*") -Destination $ExtensionRoot -Recurse -Force

[IO.Directory]::CreateDirectory($RuntimeRoot) | Out-Null
$token = if ($RotateToken) { $null } else { Read-ExistingToken }
if (-not $token) {
    $token = New-CapabilityToken
}

$runtimeObject = [ordered]@{
    port = $Port
    token = $token
    version = "0.2.0"
}
$runtimeJson = $runtimeObject | ConvertTo-Json
[IO.File]::WriteAllText($RuntimeConfig, $runtimeJson, $Utf8NoBom)

$clientConfig = @"
// 此文件由安装器生成，不要提交到源码仓库。
window.ILLUSTRATOR_MCP_CONFIG = {
    port: $Port,
    token: "$token"
};
"@
[IO.File]::WriteAllText((Join-Path $ExtensionRoot "client\config.js"), $clientConfig, $Utf8NoBom)

if (-not $SkipCodexConfig) {
    Set-CodexConfig -Token $token -BridgePort $Port
}

foreach ($version in @("11.0", "12.0")) {
    $debugPath = "HKCU:\Software\Adobe\CSXS.$version"
    New-Item -Path $debugPath -Force | Out-Null
    New-ItemProperty -Path $debugPath -Name "PlayerDebugMode" -Value "1" -PropertyType String -Force | Out-Null
}

Write-Host "Illustrator MCP Bridge 0.2.0 安装完成。" -ForegroundColor Green
Write-Host "CEP 插件：$ExtensionRoot"
Write-Host "运行配置：$RuntimeConfig"
Write-Host "连接端口：$Port"
Write-Host "请完全退出并重新打开 Illustrator；Codex 也需要重启以加载新令牌。"
