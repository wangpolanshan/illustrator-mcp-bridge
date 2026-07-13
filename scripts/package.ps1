[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DistRoot = Join-Path $ProjectRoot "dist"
$StageRoot = Join-Path $DistRoot "Illustrator-MCP-Bridge-0.2.0"
$OutputZip = Join-Path $DistRoot "Illustrator-MCP-Bridge-0.2.0.zip"

$resolvedDist = [IO.Path]::GetFullPath($DistRoot)
$resolvedStage = [IO.Path]::GetFullPath($StageRoot)
if (-not $resolvedStage.StartsWith($resolvedDist + [IO.Path]::DirectorySeparatorChar)) {
    throw "打包暂存目录越界"
}

if (Test-Path -LiteralPath $StageRoot) {
    Remove-Item -LiteralPath $StageRoot -Recurse -Force
}
if (Test-Path -LiteralPath $OutputZip) {
    Remove-Item -LiteralPath $OutputZip -Force
}

[IO.Directory]::CreateDirectory($StageRoot) | Out-Null
foreach ($directory in @("plugin", "src", "scripts", "docs", "tests")) {
    Copy-Item -LiteralPath (Join-Path $ProjectRoot $directory) -Destination $StageRoot -Recurse
}
foreach ($file in @("README.md", "pyproject.toml", ".gitignore")) {
    Copy-Item -LiteralPath (Join-Path $ProjectRoot $file) -Destination $StageRoot
}

foreach ($cache in Get-ChildItem -LiteralPath $StageRoot -Directory -Recurse -Filter "__pycache__") {
    $cachePath = [IO.Path]::GetFullPath($cache.FullName)
    if (-not $cachePath.StartsWith($resolvedStage + [IO.Path]::DirectorySeparatorChar)) {
        throw "缓存目录越界"
    }
    Remove-Item -LiteralPath $cachePath -Recurse -Force
}
Get-ChildItem -LiteralPath $StageRoot -File -Recurse -Filter "*.pyc" | Remove-Item -Force

Compress-Archive -Path (Join-Path $StageRoot "*") -DestinationPath $OutputZip -CompressionLevel Optimal
Remove-Item -LiteralPath $StageRoot -Recurse -Force

Write-Host "分发包已生成：$OutputZip" -ForegroundColor Green
