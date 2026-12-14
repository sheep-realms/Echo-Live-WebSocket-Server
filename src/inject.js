'use strict';

const fs = require('node:fs');
const path = require('node:path');
const meta = require('./meta');
const { websocketUrlForRequest } = require('./net');

const CLIENT_DIR = path.join(__dirname, '..', 'client');
const HTML_MARKER = '<!-- echo-live-ws-inject -->';
const SCRIPT_PATH = '/__ws__/inject.js';
const API_BASE = '/__ws__/api';

function escapeForScript(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

function globToRegExp(pattern) {
    let source = '^';
    for (let index = 0; index < pattern.length; index++) {
        const char = pattern[index];
        if (char === '*') {
            if (pattern[index + 1] === '*') {
                source += '.*';
                index++;
            } else {
                source += '[^/]*';
            }
        } else if ('\\^$+?.()|{}[]'.includes(char)) {
            source += `\\${char}`;
        } else {
            source += char;
        }
    }
    return new RegExp(`${source}$`);
}

class Injector {
    constructor({ config, cwd, logger }) {
        this.cwd = cwd;
        this.logger = logger;
        this.updateConfig(config);
        this.clientScript = this._readAsset('inject.js');
        this.dashboardHtml = this._readAsset('dashboard.html');
    }

    updateConfig(config) {
        this.config = config;
        this.pages = (config.injection.pages || []).map(globToRegExp);
        this.exclude = (config.injection.exclude || []).map(globToRegExp);
    }

    _readAsset(name) {
        const filePath = path.join(CLIENT_DIR, name);
        try {
            return fs.readFileSync(filePath, 'utf8');
        } catch (error) {
            this.logger.warn(`无法读取注入资源 ${filePath}：${error.message}`);
            return '';
        }
    }

    get configInjectionEnabled() {
        return Boolean(this.config.injection.enable && this.config.injection.ws_config);
    }

    get htmlInjectionEnabled() {
        return Boolean(
            this.config.injection.enable &&
            (this.config.injection.save_config || this.config.injection.banner)
        );
    }

    /**
     * 生成当前请求适用的注入载荷。
     */
    payloadFor(req) {
        const config = this.config;
        const url = config.injection.url ||
            websocketUrlForRequest(req, {
                trustProxy: config.http.trust_proxy,
                port: req.socket && req.socket.localPort
            });

        return {
            server: {
                name: meta.name,
                version: meta.version
            },
            ws: {
                enable: Boolean(config.ws.enable),
                url,
                autoUrl: Boolean(config.injection.auto_url && !config.injection.url),
                channel: config.ws.channel || '',
                reconnectLimit: config.injection.reconnect_limit,
                heartbeatInterval: config.ws.heartbeat.interval
            },
            save: {
                enabled: Boolean(config.save.enable && config.injection.save_config),
                filename: config.save.filename,
                directory: path.relative(this.cwd, config.save.dir).split(path.sep).join('/') || '.',
                maxBytes: config.save.max_bytes,
                apiBase: API_BASE
            },
            injection: {
                banner: Boolean(config.injection.banner)
            },
            generatedAt: new Date().toISOString()
        };
    }

    shouldInjectHtml(pathname) {
        if (!this.htmlInjectionEnabled) return false;
        const relative = pathname.replace(/^\/+/, '');
        if (this.pages.length > 0 && !this.pages.some(pattern => pattern.test(relative))) {
            return false;
        }
        if (this.exclude.some(pattern => pattern.test(relative))) return false;
        return true;
    }

    /**
     * 在 HTML 的 </body> 前插入注入脚本。
     * @returns {{content: Buffer, injected: Boolean}}
     */
    injectHtml(source, req) {
        const html = source.toString('utf8');
        if (html.includes(HTML_MARKER)) {
            return { content: source, injected: false };
        }

        const payload = this.payloadFor(req);
        const snippet = [
            HTML_MARKER,
            `<script>window.__ECHO_LIVE_WS__=${escapeForScript(payload)};</script>`,
            `<script src="${SCRIPT_PATH}"></script>`
        ].join('\n');

        const lower = html.toLowerCase();
        const index = lower.lastIndexOf('</body>');
        let output;
        if (index === -1) {
            output = `${html}\n${snippet}\n`;
        } else {
            output = `${html.slice(0, index)}${snippet}\n${html.slice(index)}`;
        }

        return { content: Buffer.from(output, 'utf8'), injected: true };
    }

    /**
     * 在 config.js 末尾追加 WebSocket 配置注入代码。
     * 这段代码在 Echo-Live 读取配置前执行，因此无需等待 DOM。
     * @returns {{content: Buffer, injected: Boolean}}
     */
    injectConfigJs(source, req) {
        if (!this.configInjectionEnabled) {
            return { content: source, injected: false };
        }

        const payload = this.payloadFor(req);
        const snippet = `
/* Echo-Live WebSocket Server | 动态注入 */
;(function (payload) {
    try {
        if (typeof config !== 'object' || config === null) return;
        window.__ECHO_LIVE_WS__ = payload;
        var ws = payload.ws || {};
        var url = ws.autoUrl
            ? ((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host)
            : ws.url;
        if (ws.enable) {
            config.echolive = config.echolive || {};
            config.echolive.broadcast = config.echolive.broadcast || {};
            config.echolive.broadcast.websocket_enable = true;
            config.echolive.broadcast.websocket_url = url;
            config.echolive.broadcast.websocket_reconnect_limit = ws.reconnectLimit;
            if (ws.channel) config.echolive.broadcast.channel = ws.channel;

            config.editor = config.editor || {};
            config.editor.websocket = config.editor.websocket || {};
            config.editor.websocket.enable = true;
            config.editor.websocket.url = url;
            config.editor.websocket.auto_url = Boolean(ws.autoUrl);
            config.editor.websocket.reconnect_limit = ws.reconnectLimit;
        }
    } catch (error) {
        console.warn('[Echo WS] WebSocket 配置注入失败', error);
    }
})(${escapeForScript(payload)});
`;
        return {
            content: Buffer.concat([source, Buffer.from(snippet, 'utf8')]),
            injected: true
        };
    }
}

module.exports = { API_BASE, Injector, SCRIPT_PATH, globToRegExp };
