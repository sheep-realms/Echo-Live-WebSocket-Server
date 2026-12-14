'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { API_BASE } = require('./inject');
const { publicConfig } = require('./config');

function sendJson(res, status, data) {
    const body = Buffer.from(JSON.stringify(data), 'utf8');
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store'
    });
    res.end(body);
}

function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        const declared = Number(req.headers['content-length'] || 0);
        if (declared > limit) {
            const error = new Error('请求体过大');
            error.status = 413;
            reject(error);
            return;
        }

        const chunks = [];
        let size = 0;
        let tooLarge = false;
        req.on('data', chunk => {
            if (tooLarge) return;
            size += chunk.length;
            if (size > limit) {
                tooLarge = true;
                chunks.length = 0;
                const error = new Error('请求体过大');
                error.status = 413;
                reject(error);
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (!tooLarge) resolve(Buffer.concat(chunks));
        });
        req.on('error', reject);
    });
}

function safeEqual(a, b) {
    const left = crypto.createHash('sha256').update(String(a)).digest();
    const right = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(left, right);
}

class Api {
    constructor({ app }) {
        this.app = app;
    }

    async handle(req, res, url) {
        const route = url.pathname.slice(API_BASE.length) || '/';

        if (this.app.config.http.cors) {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Echo-Ws-Token');
        }

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            return res.end();
        }

        try {
            if (route === '/payload' && req.method === 'GET') {
                return sendJson(res, 200, this.app.injector.payloadFor(req));
            }

            if (route === '/status' && req.method === 'GET') {
                return sendJson(res, 200, { ok: true, ...this.app.status() });
            }

            if (route === '/clients' && req.method === 'GET') {
                return sendJson(res, 200, { ok: true, ...this.app.hubStatus() });
            }

            if (route === '/config' && req.method === 'GET') {
                return sendJson(res, 200, {
                    ok: true,
                    config: publicConfig(this.app.config),
                    configPath: path.relative(this.app.cwd, this.app.configPath),
                    saved: this.app.store.info()
                });
            }

            if (route === '/saved-config' && req.method === 'GET') {
                const info = this.app.store.info();
                if (url.searchParams.get('content') === '1') {
                    const content = this.app.store.read();
                    return sendJson(res, 200, {
                        ok: true,
                        ...info,
                        content: content ? content.toString('utf8') : null
                    });
                }
                return sendJson(res, 200, { ok: true, ...info });
            }

            if (route === '/config' && req.method === 'POST') {
                if (!this._authorize(req, res)) return;
                return await this._saveConfig(req, res);
            }

            if (route === '/config' && req.method === 'DELETE') {
                if (!this._authorize(req, res)) return;
                const result = await this.app.store.remove();
                return sendJson(res, 200, { ok: true, ...result });
            }

            if (route === '/reload' && req.method === 'POST') {
                if (!this._authorize(req, res)) return;
                const result = await this.app.reloadConfig();
                return sendJson(res, 200, { ok: true, ...result });
            }

            return sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } });
        } catch (error) {
            this.app.logger.error(`API ${route} 处理失败：`, error);
            const status = error.status || 500;
            return sendJson(res, status, {
                ok: false,
                error: { code: error.code || 'INTERNAL_ERROR', message: error.message }
            });
        }
    }

    _authorize(req, res) {
        const token = this.app.config.save.token;
        if (!token) return true;

        const header = String(req.headers.authorization || '');
        const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        const provided = bearer || String(req.headers['x-echo-ws-token'] || '');

        if (provided && safeEqual(provided, token)) return true;

        sendJson(res, 401, {
            ok: false,
            error: { code: 'UNAUTHORIZED', message: '需要有效的访问令牌' }
        });
        return false;
    }

    async _saveConfig(req, res) {
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/json') {
            return sendJson(res, 415, {
                ok: false,
                error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: '请求体必须是 application/json' }
            });
        }

        // JSON 转义可能显著放大内容，读取上限需要留足余量；实际大小仍由 store 校验。
        const limit = Math.max(64 * 1024, this.app.config.save.max_bytes * 8);
        const raw = await readBody(req, limit);
        let body;
        try {
            body = JSON.parse(raw.toString('utf8') || '{}');
        } catch (_) {
            return sendJson(res, 400, {
                ok: false,
                error: { code: 'INVALID_JSON', message: '请求体不是有效的 JSON' }
            });
        }

        if (!body || typeof body.content !== 'string') {
            return sendJson(res, 400, {
                ok: false,
                error: { code: 'INVALID_CONTENT', message: '缺少字符串字段 content' }
            });
        }

        try {
            const info = await this.app.store.write(
                body.content,
                typeof body.filename === 'string' && body.filename ? body.filename : undefined
            );
            return sendJson(res, 200, { ok: true, ...info });
        } catch (error) {
            const status = error.code === 'CONTENT_TOO_LARGE' ? 413
                : error.code === 'SAVE_DISABLED' ? 403
                : error.code === 'CONTENT_EMPTY' ? 400
                : error.name === 'ConfigError' ? 400
                : 500;
            return sendJson(res, status, {
                ok: false,
                error: { code: error.code || 'SAVE_FAILED', message: error.message }
            });
        }
    }
}

module.exports = { Api, readBody, sendJson };
