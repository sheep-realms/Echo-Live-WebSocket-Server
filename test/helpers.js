'use strict';

const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
const { App } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createLogger } = require('../src/logger');

const RUN_ROOT = path.join(process.cwd(), '.tmpf', 'test-runs');

const DEFAULT_FILES = {
    'editor.html': '<!DOCTYPE html><html><head><script src="config.js"></script></head><body><h1>editor</h1></body></html>',
    'live.html': '<!DOCTYPE html><html><head><script src="config.js"></script></head><body><h1>live</h1></body></html>',
    'config.js': 'const config = {\n echolive: { broadcast: {} },\n editor: { websocket: {} }\n};\n',
    'assets/a.ogg': Buffer.alloc(1024, 7)
};

function makeTempDir(prefix = 'echo-ws') {
    fs.mkdirSync(RUN_ROOT, { recursive: true });
    return fs.mkdtempSync(path.join(RUN_ROOT, `${prefix}-`));
}

function writeFile(dir, relative, content) {
    const filePath = path.join(dir, relative);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
    return filePath;
}

/**
 * 启动一个测试服务器，返回访问地址与清理函数。
 */
async function startServer(options = {}) {
    const dir = makeTempDir();
    const files = { ...DEFAULT_FILES, ...(options.files || {}) };
    for (const [relative, content] of Object.entries(files)) {
        writeFile(dir, relative, content);
    }

    const config = {
        port: 0,
        host: '127.0.0.1',
        log: { level: 'error', color: false, time: false },
        ...(options.config || {})
    };
    const configPath = writeFile(dir, 'server_config.json', JSON.stringify(config));
    const loaded = loadConfig({ cwd: dir, configPath, env: {} });
    const logger = createLogger({ level: 'error', color: false, time: false });
    const app = new App({
        config: loaded.config,
        configPath,
        cwd: dir,
        logger,
        watch: false,
        env: {}
    });
    await app.start();

    return {
        app,
        dir,
        configPath,
        base: `http://127.0.0.1:${app.port}`,
        ws: `ws://127.0.0.1:${app.port}${loaded.config.ws.path}`,
        async close() {
            await app.stop();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    };
}

function connect(url, options = {}) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(url, [], options);
        socket.once('open', () => resolve(socket));
        socket.once('error', reject);
    });
}

function nextMessage(socket, timeout = 2000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off('message', onMessage);
            reject(new Error('等待消息超时'));
        }, timeout);
        const onMessage = data => {
            clearTimeout(timer);
            socket.off('message', onMessage);
            resolve(data.toString());
        };
        socket.on('message', onMessage);
    });
}

function expectNoMessage(socket, timeout = 200) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off('message', onMessage);
            resolve();
        }, timeout);
        const onMessage = data => {
            clearTimeout(timer);
            socket.off('message', onMessage);
            reject(new Error(`不应收到消息：${data.toString()}`));
        };
        socket.on('message', onMessage);
    });
}

function closeSocket(socket) {
    if (!socket) return Promise.resolve();
    return new Promise(resolve => {
        if (socket.readyState === WebSocket.CLOSED) return resolve();
        socket.once('close', resolve);
        socket.close();
        setTimeout(resolve, 500).unref?.();
    });
}

module.exports = {
    closeSocket,
    connect,
    expectNoMessage,
    makeTempDir,
    nextMessage,
    startServer,
    writeFile
};
