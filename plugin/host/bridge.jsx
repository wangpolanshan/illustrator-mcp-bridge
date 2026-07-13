/* global app, Folder, File, ExportOptionsSVG, ExportType */

function mcpQuoteString(value) {
    var result = '"';
    var i;
    var character;
    var code;
    var hex;
    for (i = 0; i < value.length; i += 1) {
        character = value.charAt(i);
        if (character === '"') {
            result += '\\"';
        } else if (character === "\\") {
            result += "\\\\";
        } else if (character === "\b") {
            result += "\\b";
        } else if (character === "\f") {
            result += "\\f";
        } else if (character === "\n") {
            result += "\\n";
        } else if (character === "\r") {
            result += "\\r";
        } else if (character === "\t") {
            result += "\\t";
        } else {
            code = value.charCodeAt(i);
            if (code < 32) {
                hex = code.toString(16);
                while (hex.length < 4) {
                    hex = "0" + hex;
                }
                result += "\\u" + hex;
            } else {
                result += character;
            }
        }
    }
    return result + '"';
}

function mcpStringify(value) {
    var type;
    var parts;
    var i;
    var key;
    var encoded;
    if (value === null) {
        return "null";
    }
    type = typeof value;
    if (type === "string") {
        return mcpQuoteString(value);
    }
    if (type === "number") {
        return isFinite(value) ? String(value) : "null";
    }
    if (type === "boolean") {
        return value ? "true" : "false";
    }
    if (type === "undefined" || type === "function") {
        return undefined;
    }
    parts = [];
    if (value instanceof Array) {
        for (i = 0; i < value.length; i += 1) {
            encoded = mcpStringify(value[i]);
            parts.push(encoded === undefined ? "null" : encoded);
        }
        return "[" + parts.join(",") + "]";
    }
    for (key in value) {
        if (value.hasOwnProperty(key)) {
            encoded = mcpStringify(value[key]);
            if (encoded !== undefined) {
                parts.push(mcpQuoteString(String(key)) + ":" + encoded);
            }
        }
    }
    return "{" + parts.join(",") + "}";
}

function mcpParse(value) {
    if (typeof value !== "string") {
        return value;
    }
    return eval("(" + value + ")");
}

function mcpHealth() {
    return mcpStringify({
        ok: true,
        host: "Illustrator",
        version: app.version,
        documentOpen: app.documents.length > 0
    });
}

function parseMcpJson(value, fallback) {
    try {
        return mcpParse(value);
    } catch (_error) {
        return fallback;
    }
}

function runMcpScript(code) {
    if (typeof code !== "string" || code.length === 0) {
        return mcpStringify({ ok: false, error: "Empty script" });
    }

    try {
        // This is the product's trusted-code boundary. Authentication is enforced by the local bridge.
        var value = eval(code);
        return mcpStringify({ ok: true, value: value === undefined ? null : value });
    } catch (error) {
        return mcpStringify({ ok: false, error: String(error) });
    }
}

function colorSummary(color) {
    if (!color || !color.typename) {
        return null;
    }
    var value = { type: color.typename };
    try {
        if (color.typename === "RGBColor") {
            value.red = color.red;
            value.green = color.green;
            value.blue = color.blue;
        } else if (color.typename === "CMYKColor") {
            value.cyan = color.cyan;
            value.magenta = color.magenta;
            value.yellow = color.yellow;
            value.black = color.black;
        } else if (color.typename === "GrayColor") {
            value.gray = color.gray;
        } else if (color.typename === "SpotColor") {
            value.spot = color.spot.name;
            value.tint = color.tint;
        }
    } catch (_error) {
        value.unreadable = true;
    }
    return value;
}

function itemSummary(item) {
    var value = {
        type: item.typename,
        name: item.name || "",
        width: item.width,
        height: item.height,
        left: item.left,
        top: item.top,
        locked: item.locked,
        hidden: item.hidden
    };
    try {
        if (item.typename === "PathItem") {
            value.filled = item.filled;
            value.stroked = item.stroked;
            value.fillColor = item.filled ? colorSummary(item.fillColor) : null;
            value.strokeColor = item.stroked ? colorSummary(item.strokeColor) : null;
            value.strokeWidth = item.stroked ? item.strokeWidth : 0;
        }
    } catch (_error) {
        value.styleUnreadable = true;
    }
    return value;
}

function textSummary(frame) {
    var value = {
        name: frame.name || "",
        contents: frame.contents,
        width: frame.width,
        height: frame.height,
        left: frame.left,
        top: frame.top
    };
    try {
        var attributes = frame.textRange.characterAttributes;
        value.font = attributes.textFont ? attributes.textFont.name : null;
        value.size = attributes.size;
        value.fillColor = colorSummary(attributes.fillColor);
    } catch (_error) {
        value.styleUnreadable = true;
    }
    return value;
}

function inspectDocument(rules) {
    var result = {
        ok: true,
        errors: [],
        documentOpen: app.documents.length > 0,
        documents: app.documents.length,
        pageItems: 0,
        paths: 0,
        textFrames: 0,
        groups: 0,
        layerCount: 0,
        layers: [],
        items: [],
        texts: [],
        summariesTruncated: false
    };

    if (!result.documentOpen) {
        result.ok = false;
        result.errors.push("No Illustrator document is open");
        return mcpStringify(result);
    }

    try {
        var doc = app.activeDocument;
        var i;
        result.pageItems = doc.pageItems.length;
        result.paths = doc.pathItems.length;
        result.textFrames = doc.textFrames.length;
        result.groups = doc.groupItems.length;
        result.layerCount = doc.layers.length;
        result.documentName = doc.name;
        result.width = doc.width;
        result.height = doc.height;
        result.colorSpace = String(doc.documentColorSpace);
        result.activeArtboardIndex = doc.artboards.getActiveArtboardIndex();
        result.artboardRect = doc.artboards[result.activeArtboardIndex].artboardRect;

        for (i = 0; i < doc.layers.length && i < 100; i += 1) {
            result.layers.push({
                name: doc.layers[i].name,
                visible: doc.layers[i].visible,
                locked: doc.layers[i].locked,
                pageItems: doc.layers[i].pageItems.length
            });
        }
        for (i = 0; i < doc.pageItems.length && i < 500; i += 1) {
            result.items.push(itemSummary(doc.pageItems[i]));
        }
        for (i = 0; i < doc.textFrames.length && i < 200; i += 1) {
            result.texts.push(textSummary(doc.textFrames[i]));
        }
        result.summariesTruncated =
            doc.layers.length > 100 || doc.pageItems.length > 500 || doc.textFrames.length > 200;

        rules = rules || {};
        if (typeof rules.minPageItems === "number" && result.pageItems < rules.minPageItems) {
            result.ok = false;
            result.errors.push("pageItems is below minPageItems");
        }
        if (typeof rules.minPaths === "number" && result.paths < rules.minPaths) {
            result.ok = false;
            result.errors.push("paths is below minPaths");
        }
        if (typeof rules.minTextFrames === "number" && result.textFrames < rules.minTextFrames) {
            result.ok = false;
            result.errors.push("textFrames is below minTextFrames");
        }
        if (typeof rules.minLayers === "number" && result.layerCount < rules.minLayers) {
            result.ok = false;
            result.errors.push("layers is below minLayers");
        }
        if (typeof rules.width === "number" && Math.abs(result.width - rules.width) > 0.01) {
            result.ok = false;
            result.errors.push("Document width does not match");
        }
        if (typeof rules.height === "number" && Math.abs(result.height - rules.height) > 0.01) {
            result.ok = false;
            result.errors.push("Document height does not match");
        }
        if (rules.requiredTexts && rules.requiredTexts.length) {
            for (i = 0; i < rules.requiredTexts.length; i += 1) {
                var required = String(rules.requiredTexts[i]);
                var found = false;
                var j;
                for (j = 0; j < result.texts.length; j += 1) {
                    if (result.texts[j].contents.indexOf(required) >= 0) {
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    result.ok = false;
                    result.errors.push("Required text not found: " + required);
                }
            }
        }
    } catch (error) {
        result.ok = false;
        result.errors.push(String(error));
    }

    return mcpStringify(result);
}

function exportSvgPreview(path) {
    if (app.documents.length === 0) {
        return mcpStringify({ ok: false, error: "No Illustrator document is open" });
    }
    if (path && (typeof path !== "string" || path.length > 500 || !/\.svg$/i.test(path))) {
        return mcpStringify({ ok: false, error: "Export path must end with .svg" });
    }

    try {
        var outputPath = path || (Folder.temp.fsName + "/illustrator-mcp-" + new Date().getTime() + ".svg");
        var file = new File(outputPath);
        if (!file.parent.exists) {
            return mcpStringify({ ok: false, error: "Export directory does not exist" });
        }

        var options = new ExportOptionsSVG();
        options.embedRasterImages = true;
        app.activeDocument.exportFile(file, ExportType.SVG, options);

        file = new File(file.fsName);
        var header = "";
        if (file.exists && file.open("r")) {
            file.encoding = "UTF-8";
            header = file.read(4096);
            file.close();
        }
        var validSvg = file.exists && file.length > 50 && /<svg[\s>]/i.test(header);
        return mcpStringify({
            ok: validSvg,
            path: file.fsName,
            exists: file.exists,
            sizeBytes: file.exists ? file.length : 0,
            svgHeaderValid: validSvg,
            error: validSvg ? null : "Exported file is missing or is not valid SVG"
        });
    } catch (error) {
        return mcpStringify({ ok: false, error: String(error) });
    }
}

function runAndValidate(code, rules, shouldExportSvg, path) {
    var run = parseMcpJson(runMcpScript(code), { ok: false, error: "Invalid run result" });
    var validation = parseMcpJson(
        inspectDocument(rules || {}),
        { ok: false, error: "Invalid validation result" }
    );
    var exported = shouldExportSvg
        ? parseMcpJson(exportSvgPreview(path || ""), { ok: false, error: "Invalid export result" })
        : { ok: true, skipped: true };

    return mcpStringify({
        ok: Boolean(run.ok && validation.ok && exported.ok),
        run: run,
        validation: validation,
        export: exported
    });
}
