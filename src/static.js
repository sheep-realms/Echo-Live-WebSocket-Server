'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { contentType, isHtmlFile } = require('./mime');

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function weakEtag(stat) {
    return `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
}

function strongEtag(buffer) {
    const hash = crypto.createHash('sha1').update(buffer).digest('base64url');
    return `"${hash.slice(0, 27)}"`;
}

function etagMatches(header, etag) {
    if (!header) return false;
    return String(header)
        .split(',')
        .map(value => value.trim().replace(/^W\//, ''))
        .some(value => value === etag.replace(/^W\//, '') || value === '*');
}

function parseRange(header, size) {
    if (!header) return null;
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
    if (!match) return 'invalid';
    const [, startText, endText] = match;
    if (startText === '' && endText === '') return 'invalid';

    let start;
    let end;
    if (startText === '') {
        const suffix = Number(endText);
        if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
        start = Math.max(0, size - suffix);
        end = size - 1;
    } else {
        start = Number(startText);
        end = endText === '' ? size - 1 : Number(endText);
        if (!Number.isFinite(start) || !Number.isFinite(end)) return 'invalid';
        if (start > end) return 'invalid';
        if (start >= size) return 'invalid';
        end = Math.min(end, size - 1);
    }

    return { start, end };
}

class StaticServer {
    constructor({ config, cwd, injector, store, logger }) {
        this.cwd = cwd;
        this.injector = injector;
        this.store = store;
        this.logger = logger;
        this.updateConfig(config);
    }

    updateConfig(config) {
        this.config = config;
        this.root = config.root;
        try {
            this.realRoot = fs.realpathSync(this.root);
        } catch (_) {
            this.realRoot = this.root;
        }
        this.deny = new Set(config.http.deny.map(name =>
            process.platform === 'win32' ? name.toLowerCase() : name
        ));
    }

    async handle(req, res, url) {
        const method = req.method || 'GET';
        if (method !== 'GET' && method !== 'HEAD') {
            return this.sendText(req, res, 405, 'Method Not Allowed');
        }

        let pathname;
        try {
            pathname = decodeURIComponent(url.pathname);
        } catch (_) {
            return this.sendText(req, res, 400, 'Bad Request');
        }
        if (pathname.includes('\0')) {
            return this.sendText(req, res, 400, 'Bad Request');
        }

        // 保存的配置优先作为 /config.js 提供，注入后对客户端生效。
        if (this.isConfigRequest(pathname)) {
            const saved = this.savedConfigContent();
            if (saved) {
                return this.serveInjected(req, res, {
                    source: saved,
                    fileName: 'config.js',
                    isConfig: true
                });
            }
        }

        let relative = this.normalizeRelative(pathname);
        if (relative === null) {
            return this.sendText(req, res, 400, 'Bad Request');
        }
        if (relative === '') relative = this.homePage();

        const segments = relative.split('/').filter(Boolean);
        if (this.isDenied(segments)) {
            return this.sendText(req, res, 404, 'Not Found');
        }

        let filePath;
        try {
            filePath = this.resolveFile(relative);
        } catch (error) {
            return this.sendText(req, res, error.status || 404, error.message || 'Not Found');
        }

        let stat;
        try {
            stat = await fs.promises.stat(filePath);
        } catch (error) {
            return this.sendText(req, res, error.code === 'EACCES' ? 403 : 404, 'Not Found');
        }

        if (stat.isDirectory()) {
            if (!pathname.endsWith('/')) {
                res.writeHead(301, { Location: `${pathname}/` });
                return res.end();
            }
            for (const indexFile of this.config.http.index_files) {
                const candidate = path.join(filePath, indexFile);
                try {
                    const candidateStat = await fs.promises.stat(candidate);
                    if (candidateStat.isFile()) {
                        return this.serveFile(req, res, candidate, candidateStat, pathname);
                    }
                } catch (_) {
                    // 继续尝试下一个索引文件
                }
            }
            return this.sendText(req, res, 403, 'Forbidden');
        }

        if (!stat.isFile()) {
            return this.sendText(req, res, 404, 'Not Found');
        }

        return this.serveFile(req, res, filePath, stat, pathname);
    }

    isConfigRequest(pathname) {
        return pathname === '/config.js';
    }

    savedConfigContent() {
        if (!this.config.save.enable || !this.config.save.serve_saved_config) return null;
        return this.store.read();
    }

    normalizeRelative(pathname) {
        const segments = pathname.replace(/\\/g, '/').split('/');
        for (const segment of segments) {
            // 拒绝路径穿越与隐藏文件，不做“规范化后继续”的兜底。
            if (segment === '..' || segment.startsWith('.')) return null;
        }
        return segments.filter(segment => segment !== '').join('/');
    }

    homePage() {
        return String(this.config.home_page)
            .replace(/^\.?\//, '')
            .replace(/\\/g, '/');
    }

    isDenied(segments) {
        return segments.some(segment => {
            const name = process.platform === 'win32'
                ? segment.replace(/[. ]+$/, '').toLowerCase()
                : segment;
            return this.deny.has(name) || name.startsWith('.');
        });
    }

    resolveFile(relative) {
        const filePath = path.resolve(this.root, ...relative.split('/'));
        const relativeToRoot = path.relative(this.root, filePath);
        if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
            throw new HttpError(403, 'Forbidden');
        }
        return filePath;
    }

    async isSymlinkEscape(filePath) {
        try {
            const real = await fs.promises.realpath(filePath);
            const relative = path.relative(this.realRoot, real);
            return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
        } catch (_) {
            return false;
        }
    }

    async serveFile(req, res, filePath, stat, pathname) {
        if (await this.isSymlinkEscape(filePath)) {
            return this.sendText(req, res, 404, 'Not Found');
        }

        if (pathname === '/config.js' && this.injector.configInjectionEnabled) {
            const source = await fs.promises.readFile(filePath);
            return this.serveInjected(req, res, {
                source,
                fileName: 'config.js',
                isConfig: true
            });
        }

        if (isHtmlFile(filePath) && this.injector.shouldInjectHtml(pathname) && stat.size <= 8 * 1024 * 1024) {
            const source = await fs.promises.readFile(filePath);
            return this.serveInjected(req, res, {
                source,
                fileName: path.basename(filePath),
                isConfig: false
            });
        }

        const etag = weakEtag(stat);
        res.setHeader('ETag', etag);
        res.setHeader('Last-Modified', stat.mtime.toUTCString());
        res.setHeader('Accept-Ranges', 'bytes');
        const cacheControl = isHtmlFile(filePath)
            ? 'no-cache'
            : `public, max-age=${this.config.http.cache_max_age}`;
        res.setHeader('Cache-Control', cacheControl);
        if (etagMatches(req.headers['if-none-match'], etag)) {
            res.writeHead(304);
            return res.end();
        }

        const range = parseRange(req.headers.range, stat.size);
        if (range === 'invalid') {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            return res.end();
        }

        const start = range ? range.start : 0;
        const end = range ? range.end : Math.max(0, stat.size - 1);
        const length = stat.size === 0 ? 0 : end - start + 1;

        const headers = {
            'Content-Length': length,
            'Content-Type': contentType(filePath)
        };
        if (range) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;

        res.writeHead(range ? 206 : 200, headers);
        if (req.method === 'HEAD' || length === 0) {
            return res.end();
        }

        const stream = fs.createReadStream(filePath, { start, end });
        stream.on('error', error => {
            this.logger.warn(`读取文件失败 ${filePath}：${error.message}`);
            res.destroy(error);
        });
        res.on('close', () => stream.destroy());
        stream.pipe(res);
    }

    /**
     * 读取文件并在内存中完成注入，ETag 基于最终内容计算。
     */
    async serveInjected(req, res, { source, fileName, isConfig }) {
        let content = source;
        let inject = false;

        if (isConfig) {
            const result = this.injector.injectConfigJs(source, req);
            content = result.content;
            inject = result.injected;
        } else {
            const result = this.injector.injectHtml(source, req);
            content = result.content;
            inject = result.injected;
        }

        const etag = strongEtag(content);
        const headers = {
            'Content-Type': contentType(fileName),
            'Content-Length': content.length,
            'Cache-Control': 'no-cache',
            ETag: etag,
            Vary: 'Host'
        };
        if (inject) headers['X-Echo-Ws-Injected'] = '1';

        if (etagMatches(req.headers['if-none-match'], etag)) {
            res.writeHead(304, headers);
            return res.end();
        }

        res.writeHead(200, headers);
        if (req.method === 'HEAD') return res.end();
        return res.end(content);
    }

    sendText(req, res, status, message) {
        const body = Buffer.from(message, 'utf8');
        res.writeHead(status, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': body.length,
            'Cache-Control': 'no-store'
        });
        if (req.method === 'HEAD') return res.end();
        res.end(body);
    }
}

module.exports = { HttpError, StaticServer, etagMatches, parseRange };
