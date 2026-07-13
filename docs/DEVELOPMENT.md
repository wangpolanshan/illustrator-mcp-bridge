# 开发说明

## 本地安装与启动

推荐直接运行：

```powershell
.\scripts\install.ps1
```

安装器创建或复用 `.venv`，执行可编辑安装，并同步 CEP 插件、随机令牌和 Codex MCP 配置。默认监听 `127.0.0.1:8765`。

手动启动命令：

```powershell
.\.venv\Scripts\python.exe -m illustrator_mcp
```

服务要求 `ILLUSTRATOR_MCP_TOKEN` 环境变量或 `%LOCALAPPDATA%\IllustratorMCP\config.json` 中存在至少 32 字符的令牌。

## 双重验证

`run_and_validate` 按顺序返回：

1. `run`：生成 JSX 的执行结果；
2. `validation`：独立读取 DOM，检查对象、路径、图层、文字、画板尺寸和颜色摘要；
3. `export`：导出 SVG，检查文件存在、字节数和 `<svg>` 文件头。

最终 `ok` 只有在三个启用的阶段全部成功时才为 `true`。

## 安全边界

- 服务仅绑定回环地址；
- 轮询与结果回传都要求随机 capability token；
- token 不进入源码或打包模板；
- CEP 不启用 Node.js；
- 超时请求会从待执行队列失效；
- `eval` 仅位于 `runMcpScript` 的可信脚本边界，这是产品能力本身，不接受网页或非认证请求。

## 验证命令

```powershell
.\.venv\Scripts\python.exe -m compileall -q src tests
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
node --check plugin\client\main.js
Get-Content -Raw plugin\host\bridge.jsx | node --check -
```

Illustrator 实机验证仍需重启 Illustrator 与 Codex 后执行 `health_check`、`run_and_validate` 和 `export_preview`。
