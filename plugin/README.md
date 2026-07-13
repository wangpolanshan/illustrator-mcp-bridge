# Illustrator CEP 插件

这是 Illustrator 内部执行桥。它不能脱离外部 Python MCP Server 单独工作，也不能由 Illustrator 直接打开 `.zxp` 安装。

推荐从项目根目录运行：

```powershell
.\scripts\install.ps1
```

安装器会复制本目录到：

```text
%APPDATA%\Adobe\CEP\extensions\com.illustrator.mcp.bridge
```

并生成与 MCP Server 一致的随机本机令牌。源码中的 `client/config.js` 故意不包含令牌。

面板负责：

- 轮询本机 MCP Server；
- 执行可信 JSX；
- 独立读取 Illustrator DOM；
- 导出并验证 SVG；
- 返回结构化 JSON 报告。
