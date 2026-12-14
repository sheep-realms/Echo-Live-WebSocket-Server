'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { API_BASE, Injector, SCRIPT_PATH } = require('./inject');
const { Api } = require('./api');
const { ConfigStore } = require('./store');
const { StaticServer } = require('./static');
const { WsHub } = require('./ws-hub');
const { createLogger } = require('./logger');
const { loadConfig } = require('./config');
const meta = require('./meta');
const { urls } = require('./net');

class App {
    constructor({ config, configPath, cwd, logger, watch = true, overrides = {}, env = process.env }) {
        this.cwd = cwd || process.cwd();
        this.config = config;
        this.configPath = configPath;
        this.watch = watch;
        this.overrides = overrides;
        this.env = env;
        this.logger = logger || createLogger(config.log);

        this.store = new ConfigStore({ config, cwd: this.cwd, logger: this.logger });
        this.injector = new Injector({ config, cwd: this.cwd, logger: this.logger });
        this.staticServer = new StaticServer({
            config,
            cwd: this.cwd,
            injector: this.injector,
            store: this.store,
            logger: this.logger
        });
        this.api = new Api({ app: this });

        this.httpServer = null;
        this.hub = null;
        this.port = config.port;
        this.startedAt = null;
        this._reloadTimer = null;
    }

    _createHttpServer() {
        const server = http.createServer((req, res) => {
            this._handleRequest(req, res).catch(error => {
                this.logger.error('请求处理失败：', error);
                if (!res.headersSent) {
                    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('Internal Server Error');
                } else {
                    res.destroy();
                }
            });
        });

        server.on('clientError', (error, socket) => {
            this.logger.debug(`客户端请求错误：${error.message}`);
            if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        });

        server.keepAliveTimeout = 5000;
        server.headersTimeout = 10000;
        return server;
    }

    async _handleRequest(req, res) {
        let url;
        try {
            url = new URL(req.url, 'http://localhost');
        } catch (_) {
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Bad Request');
        }

        if (url.pathname === '/__ws__') {
            res.writeHead(301, { Location: '/__ws__/' });
            return res.end();
        }

        if (url.pathname === SCRIPT_PATH || url.pathname === '/__ws__/inject.js') {
            return this._serveText(req, res, this.injector.clientScript, 'text/javascript; charset=utf-8');
        }

        if (url.pathname === '/__ws__/' || url.pathname === '/__ws__/index.html') {
            return this._serveText(req, res, this.injector.dashboardHtml, 'text/html; charset=utf-8');
        }

        if (url.pathname.startsWith(API_BASE)) {
            return this.api.handle(req, res, url);
        }

        return this.staticServer.handle(req, res, url);
    }

    _serveText(req, res, content, contentType) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            return res.end();
        }
        const body = Buffer.from(content || '', 'utf8');
        res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': body.length,
            'Cache-Control': 'no-cache'
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(body);
    }

    async start() {
        if (this.httpServer) return this.address();

        const server = this._createHttpServer();
        await new Promise((resolve, reject) => {
            const onError = error => {
                server.off('listening', onListening);
                reject(error);
            };
            const onListening = () => {
                server.off('error', onError);
                resolve();
            };
            server.once('error', onError);
            server.once('listening', onListening);
            server.listen(this.config.port, this.config.host);
        });

        this.httpServer = server;
        this.port = server.address().port;
        this.startedAt = new Date();

        if (this.config.ws.enable) {
            this.hub = new WsHub({ server, config: this.config, logger: this.logger });
        }

        if (this.watch) this._watchConfig();
        this._checkPaths();
        return this.address();
    }

    async stop() {
        this._unwatchConfig();

        if (this.hub) {
            await this.hub.close();
            this.hub = null;
        }

        const server = this.httpServer;
        this.httpServer = null;
        if (!server) return;

        await new Promise(resolve => {
            const timer = setTimeout(resolve, 2000);
            if (timer.unref) timer.unref();
            server.close(() => {
                clearTimeout(timer);
                resolve();
            });
            server.closeAllConnections?.();
        });
    }

    _checkPaths() {
        if (!fs.existsSync(this.config.root)) {
            this.logger.warn(`静态目录不存在：${this.config.root}`);
            return;
        }
        const homePage = String(this.config.home_page).replace(/^\.?\//, '');
        const homePath = path.resolve(this.config.root, homePage);
        if (!fs.existsSync(homePath)) {
            this.logger.warn(`首页文件不存在：${homePath}`);
        }
    }

    address() {
        return { host: this.config.host, port: this.port };
    }

    hubStatus() {
        return this.hub ? this.hub.status() : { total: 0, uptime: 0, clients: [] };
    }

    status() {
        const clients = this.hubStatus();
        return {
            name: meta.name,
            version: meta.version,
            startedAt: this.startedAt ? this.startedAt.toISOString() : null,
            uptime: this.startedAt ? Date.now() - this.startedAt.getTime() : 0,
            host: this.config.host,
            port: this.port,
            root: path.relative(this.cwd, this.config.root) || '.',
            homePage: this.config.home_page,
            configPath: path.relative(this.cwd, this.configPath) || path.basename(this.configPath),
            urls: {
                http: urls(this.config.host, this.port, 'http'),
                ws: urls(this.config.host, this.port, 'ws').map(url =>
                    url.replace(/\/$/, '') + this.config.ws.path
                )
            },
            ws: {
                enable: this.config.ws.enable,
                path: this.config.ws.path,
                channel: this.config.ws.channel,
                heartbeat: this.config.ws.heartbeat
            },
            injection: {
                enabled: this.config.injection.enable,
                wsConfig: this.config.injection.ws_config,
                saveConfig: this.config.injection.save_config,
                autoUrl: this.config.injection.auto_url,
                url: this.config.injection.url
            },
            save: this.store.info(),
            clients
        };
    }

    async reloadConfig() {
        const previous = this.config;
        const { config, warnings } = loadConfig({
            cwd: this.cwd,
            configPath: this.configPath,
            overrides: this.overrides,
            env: this.env
        });
        warnings.forEach(warning => this.logger.warn(warning));

        this.config = config;
        this.store.updateConfig(config);
        this.injector.updateConfig(config);
        this.staticServer.updateConfig(config);
        this.logger.configure(config.log);
        if (this.hub && previous.ws.enable !== config.ws.enable) {
            await this.hub.close();
            this.hub = null;
        }
        if (!this.hub && config.ws.enable && this.httpServer) {
            this.hub = new WsHub({ server: this.httpServer, config, logger: this.logger });
        } else {
            this.hub?.updateConfig(config);
        }

        const restartRequired = previous.port !== config.port || previous.host !== config.host;
        if (restartRequired) {
            this.logger.warn('端口或监听地址已变更，需要重启服务器才能生效');
        }

        const changed = Object.keys(config).filter(key => JSON.stringify(previous[key]) !== JSON.stringify(config[key]));
        this.logger.info(`配置已重新加载${changed.length ? `（变更：${changed.join(', ')}）` : ''}`);

        return { reloaded: true, restartRequired, changed, warnings };
    }

    _watchConfig() {
        this._unwatchConfig();
        fs.watchFile(this.configPath, { interval: 1000, persistent: false }, (current, previous) => {
            if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) return;
            clearTimeout(this._reloadTimer);
            this._reloadTimer = setTimeout(() => {
                this.reloadConfig().catch(error => {
                    this.logger.error(`重新加载配置失败，继续使用旧配置：${error.message}`);
                });
            }, 300);
            if (this._reloadTimer.unref) this._reloadTimer.unref();
        });
    }

    _unwatchConfig() {
        clearTimeout(this._reloadTimer);
        this._reloadTimer = null;
        fs.unwatchFile(this.configPath);
    }
}

function createApp(options) {
    return new App(options);
}

module.exports = { App, createApp };
