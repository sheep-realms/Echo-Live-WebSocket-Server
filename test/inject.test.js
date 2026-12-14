'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { startServer } = require('./helpers');

function evaluateConfigScript(source, port) {
    const context = vm.createContext({
        window: {},
        location: { protocol: 'http:', host: `127.0.0.1:${port}` },
        console: { info() {}, warn() {} }
    });
    vm.runInContext(`${source}\n;globalThis.__result = config;`, context);
    return context.__result;
}

test('注入后的 config.js 实际开启 Echo-Live 的 WebSocket 配置', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const source = await (await fetch(`${server.base}/config.js`)).text();
    const config = evaluateConfigScript(source, server.app.port);

    assert.equal(config.echolive.broadcast.websocket_enable, true);
    assert.equal(config.echolive.broadcast.websocket_url, `ws://127.0.0.1:${server.app.port}`);
    assert.equal(config.echolive.broadcast.channel, 'sheep-realms:echolive');
    assert.equal(config.editor.websocket.enable, true);
    assert.equal(config.editor.websocket.auto_url, true);
});

test('关闭注入后原样返回 config.js', async t => {
    const server = await startServer({ config: { injection: { enable: false } } });
    t.after(() => server.close());

    const response = await fetch(`${server.base}/config.js`);
    const text = await response.text();
    assert.doesNotMatch(text, /动态注入/);
    assert.equal(response.headers.get('x-echo-ws-injected'), null);
});

test('injection.pages 可以限定注入页面', async t => {
    const server = await startServer({ config: { injection: { pages: ['live.html'] } } });
    t.after(() => server.close());

    const live = await (await fetch(`${server.base}/live.html`)).text();
    assert.match(live, /__ECHO_LIVE_WS__/);

    const editor = await (await fetch(`${server.base}/editor.html`)).text();
    assert.doesNotMatch(editor, /__ECHO_LIVE_WS__/);
});

test('通过 API 保存配置后作为 /config.js 提供', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const content = 'const config = { echolive: { broadcast: { channel: "test:channel" } } };\n';
    const response = await fetch(`${server.base}/__ws__/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content })
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.path, path.join('ws-data', 'config.js'));

    const savedPath = path.join(server.dir, 'ws-data', 'config.js');
    assert.equal(fs.readFileSync(savedPath, 'utf8'), content);
    assert.ok(fs.existsSync(`${savedPath}.bak`) === false);

    const served = await (await fetch(`${server.base}/config.js`)).text();
    assert.match(served, /test:channel/);
    assert.match(served, /动态注入/);

    const info = await (await fetch(`${server.base}/__ws__/api/saved-config`)).json();
    assert.equal(info.exists, true);
    assert.equal(info.bytes, Buffer.byteLength(content));

    const deleted = await (await fetch(`${server.base}/__ws__/api/config`, { method: 'DELETE' })).json();
    assert.equal(deleted.removed, true);

    const fallback = await (await fetch(`${server.base}/config.js`)).text();
    assert.doesNotMatch(fallback, /test:channel/);
});

test('保存接口拒绝越界文件名与超限内容', async t => {
    const server = await startServer({ config: { save: { max_bytes: 128 } } });
    t.after(() => server.close());

    const traversal = await fetch(`${server.base}/__ws__/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'x', filename: '../evil.js' })
    });
    assert.equal(traversal.status, 400);

    const tooLarge = await fetch(`${server.base}/__ws__/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'x'.repeat(256) })
    });
    assert.equal(tooLarge.status, 413);

    const wrongType = await fetch(`${server.base}/__ws__/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ content: 'const config = {};' })
    });
    assert.equal(wrongType.status, 415);
});

test('配置保存令牌保护写接口', async t => {
    const server = await startServer({ config: { save: { token: 'secret-token' } } });
    t.after(() => server.close());

    const unauthorized = await fetch(`${server.base}/__ws__/api/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'const config = {};' })
    });
    assert.equal(unauthorized.status, 401);

    const authorized = await fetch(`${server.base}/__ws__/api/config`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer secret-token'
        },
        body: JSON.stringify({ content: 'const config = {};' })
    });
    assert.equal(authorized.status, 200);

    const status = await (await fetch(`${server.base}/__ws__/api/status`)).json();
    assert.equal(status.ok, true);
    assert.equal(status.save.exists, true);
})

test('POST /reload 重新读取服务器配置', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const before = await (await fetch(`${server.base}/config.js`)).text();
    assert.match(before, /动态注入/);

    fs.writeFileSync(server.configPath, JSON.stringify({
        port: 0,
        host: '127.0.0.1',
        injection: { enable: false },
        log: { level: 'error', color: false, time: false }
    }));

    const reload = await (await fetch(`${server.base}/__ws__/api/reload`, { method: 'POST' })).json();
    assert.equal(reload.ok, true);
    assert.equal(reload.restartRequired, false);

    const after = await (await fetch(`${server.base}/config.js`)).text();
    assert.doesNotMatch(after, /动态注入/);
});
