[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = "Stop"
$ExtensionRoot = Join-Path $env:APPDATA "Adobe\CEP\extensions\com.illustrator.mcp.bridge"
$RuntimeRoot = Join-Path $env:LOCALAPPDATA "IllustratorMCP"

if (Test-Path -LiteralPath $ExtensionRoot) {
    Remove-Item -LiteralPath $ExtensionRoot -Recurse -Force
}
if (Test-Path -LiteralPath $RuntimeRoot) {
    Remove-Item -LiteralPath $RuntimeRoot -Recurse -Force
}

Write-Host "Illustrator MCP CEP 插件与本地运行配置已移除。"
Write-Host "Codex 的 [mcp_servers.illustrator] 配置保留，请按需手动删除。"
