# Illustrator MCP Bridge

面向 Windows + Adobe Illustrator 2026 的 MCP 插件系统。

## 架构

```text
Codex --MCP stdio--> Python MCP Server <--localhost HTTP polling--> Illustrator CEP
                                                                    |
                                                                    +--> ExtendScript
```

MCP Server 在 Illustrator 外运行，CEP 面板负责调用 `CSInterface.evalScript`。生成脚本、独立 DOM 验证和 SVG 导出都在 Illustrator 进程内完成。

## 已实现

- 可更改连接端口、连接目标、状态与重试按钮
- `health_check`：区分 MCP Server 存活与 Illustrator CEP 在线
- `run_script`：执行可信 ExtendScript
- `validate_document`：检查图层、对象、文字、尺寸和颜色摘要
- `run_and_validate`：生成、独立 DOM 验证、SVG 文件验证
- `export_preview`：导出 SVG 并校验文件存在、大小和 SVG 头
- 超时任务自动失效，Illustrator 重连后不会执行过期脚本
- 每次安装生成随机本机令牌，HTTP 服务仅监听 `127.0.0.1`

## 一键安装

在 PowerShell 中运行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install.ps1
```

安装器会：

1. 安装 Python MCP Server；
2. 复制 CEP 插件到当前用户的 Adobe CEP 扩展目录；
3. 生成随机令牌并写入本地运行配置；
4. 同步 `~/.codex/config.toml`；
5. 打开 CEP 开发模式。

安装完成后，完全退出并重新打开 Illustrator 和 Codex。

> Illustrator 不能直接打开 `.zxp`。本项目需要 CEP 插件与外部 Python Server 配套部署，请使用安装脚本或完整 ZIP 分发包。

## 打包

```powershell
.\scripts\package.ps1
```

输出：`dist\Illustrator-MCP-Bridge-0.2.0.zip`。

## 测试

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
node --check .\plugin\client\main.js
Get-Content -Raw .\plugin\host\bridge.jsx | node --check -
```

详细开发说明见 `docs/DEVELOPMENT.md`。
