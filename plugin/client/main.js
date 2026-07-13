/* global CSInterface, ILLUSTRATOR_MCP_CONFIG, SystemPath */
(function () {
    "use strict";

    var config = window.ILLUSTRATOR_MCP_CONFIG || {};
    var portInput = document.getElementById("port");
    var applyPortButton = document.getElementById("applyPort");
    var retryButton = document.getElementById("retry");
    var target = document.getElementById("target");
    var status = document.getElementById("status");
    var statusDot = document.getElementById("statusDot");
    var log = document.getElementById("log");
    var cs = typeof CSInterface === "function" ? new CSInterface() : null;
    var busy = false;
    var executing = false;
    var hostLoaded = false;
    var hostLoading = false;
    var timer = null;
    var defaultPort = 8765;

    function configuredPort() {
        var saved = window.localStorage.getItem("illustratorMcpPort");
        var value = parseInt(saved || config.port || defaultPort, 10);
        return value >= 1024 && value <= 65535 ? value : defaultPort;
    }

    function baseUrl() {
        return "http://127.0.0.1:" + configuredPort();
    }

    function tokenConfigured() {
        return typeof config.token === "string" && config.token.length >= 32;
    }

    function setStatus(message, online) {
        status.textContent = message;
        statusDot.className = "dot " + (online ? "online" : "offline");
        target.textContent = "127.0.0.1:" + configuredPort() + "（本机 MCP Server）";
    }

    function writeLog(message) {
        log.textContent = new Date().toLocaleTimeString() + "  " + message;
    }

    function applyPort() {
        var value = parseInt(portInput.value, 10);
        if (isNaN(value) || value < 1024 || value > 65535) {
            setStatus("端口无效（1024-65535）", false);
            return false;
        }
        window.localStorage.setItem("illustratorMcpPort", String(value));
        setStatus("正在连接…", false);
        writeLog("已切换端口：" + value);
        return true;
    }

    function postResult(requestId, payload) {
        var body = { requestId: requestId };
        var key;
        for (key in payload) {
            if (Object.prototype.hasOwnProperty.call(payload, key)) {
                body[key] = payload[key];
            }
        }
        return fetch(baseUrl() + "/bridge/result", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Illustrator-MCP-Token": config.token
            },
            body: JSON.stringify(body)
        }).then(function (response) {
            if (!response.ok) {
                throw new Error("回传 HTTP " + response.status);
            }
            return response;
        });
    }

    function jsx(script, callback) {
        if (!cs) {
            callback(JSON.stringify({ ok: false, error: "CSInterface is unavailable" }));
            return;
        }
        cs.evalScript(script, callback);
    }

    function loadHostScript(callback) {
        var extensionPath;
        var hostPath;
        var script;
        try {
            extensionPath = cs.getSystemPath(SystemPath.EXTENSION).replace(/\\/g, "/");
            hostPath = extensionPath + "/host/bridge.jsx";
            script = "$.evalFile(" + JSON.stringify(hostPath) + ")";
            cs.evalScript(script, function (raw) {
                var failed = typeof raw === "string" &&
                    (raw.indexOf("EvalScript error") >= 0 || raw.indexOf("Error ") === 0);
                callback(!failed, raw);
            });
        } catch (error) {
            callback(false, String(error));
        }
    }

    function execute(command) {
        var kind = command.kind;
        var payload = command.payload || {};
        var code;

        if (kind === "run_script") {
            code = "runMcpScript(" + JSON.stringify(payload.code) + ")";
        } else if (kind === "validate_document") {
            code = "inspectDocument(" + JSON.stringify(payload.rules || {}) + ")";
        } else if (kind === "run_and_validate") {
            code = "runAndValidate(" +
                JSON.stringify(payload.code) + "," +
                JSON.stringify(payload.rules || {}) + "," +
                (payload.exportSvg ? "true" : "false") + "," +
                JSON.stringify(payload.path || "") + ")";
        } else if (kind === "export_preview") {
            code = "exportSvgPreview(" + JSON.stringify(payload.path || "") + ")";
        } else {
            code = "mcpStringify({ok:false,error:'Unknown command: " +
                String(kind).replace(/['\\]/g, "") + "'})";
        }

        jsx(code, function (raw) {
            var parsed;
            try {
                parsed = JSON.parse(raw);
            } catch (_error) {
                if (typeof raw === "string" && raw.indexOf("MCP_OK|") === 0) {
                    parsed = { ok: true, value: raw };
                } else if (typeof raw === "string" && raw.indexOf("MCP_FAIL|") === 0) {
                    parsed = { ok: false, error: raw };
                } else {
                    parsed = { ok: false, error: "Invalid JSX response: " + String(raw).slice(0, 160) };
                }
            }
            postResult(command.requestId, parsed).then(function () {
                setStatus(parsed.ok === false ? "任务完成，但验证失败" : "已连接，任务完成", true);
                writeLog(parsed.ok === false ? "任务返回失败报告" : "任务完成并已回传");
            }).catch(function (error) {
                setStatus("结果回传失败", false);
                writeLog(error.message);
            }).then(function () {
                executing = false;
            });
        });
    }

    function poll() {
        if (busy || executing || !tokenConfigured()) {
            return;
        }
        busy = true;
        fetch(baseUrl() + "/bridge/poll", {
            headers: { "X-Illustrator-MCP-Token": config.token }
        }).then(function (response) {
            if (response.status === 204) {
                return null;
            }
            if (!response.ok) {
                if (response.status === 401) {
                    throw new Error("认证失败，请重新运行安装脚本并重启 Codex");
                }
                throw new Error("HTTP " + response.status);
            }
            return response.json();
        }).then(function (command) {
            setStatus(command ? "正在执行任务" : "已连接，等待任务", true);
            if (command) {
                executing = true;
                writeLog("执行：" + command.kind);
                execute(command);
            }
        }).catch(function (error) {
            setStatus("连接失败", false);
            writeLog("连接错误：" + error.message);
        }).then(function () {
            busy = false;
        });
    }

    function retry() {
        if (timer) {
            clearInterval(timer);
        }
        if (!tokenConfigured()) {
            setStatus("缺少安全令牌", false);
            writeLog("请运行 scripts\\install.ps1 重新安装插件");
            return;
        }
        if (!cs) {
            setStatus("CEP 接口不可用", false);
            writeLog("请从 Illustrator 的“窗口 > 扩展”打开本面板");
            return;
        }
        if (!hostLoaded) {
            if (hostLoading) {
                return;
            }
            hostLoading = true;
            setStatus("正在加载 Illustrator 接口…", false);
            loadHostScript(function (loaded, detail) {
                hostLoading = false;
                if (!loaded) {
                    setStatus("Illustrator 接口加载失败", false);
                    writeLog("宿主脚本错误：" + String(detail).slice(0, 160));
                    return;
                }
                hostLoaded = true;
                retry();
            });
            return;
        }
        setStatus("正在连接…", false);
        writeLog("正在尝试连接 " + baseUrl());
        poll();
        timer = setInterval(poll, 500);
    }

    portInput.value = String(configuredPort());
    setStatus("未连接", false);
    applyPortButton.addEventListener("click", function () {
        if (applyPort()) {
            retry();
        }
    });
    retryButton.addEventListener("click", retry);
    retry();
}());
