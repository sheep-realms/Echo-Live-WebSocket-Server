'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { startServer, writeFile } = require('./helpers');

test('首页返回并注入配置脚本', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const response = await fetch(`${server.base}/`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-echo-ws-injected'), '1');
    const html = await response.text();
    assert.match(html, /__ECHO_LIVE_WS__/);
    assert.match(html, /\/__ws__\/inject\.js/);
    assert.match(html, /editor/);
});

test('config.js 注入 WebSocket 配置且地址匹配当前端口', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const response = await fetch(`${server.base}/config.js`);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.match(text, /websocket_enable = true/);
    assert.match(text, new RegExp(`ws://127\\.0\\.0\\.1:${server.app.port}`));
    assert.match(text, /websocket_reconnect_limit/);
});

test('静态资源支持 ETag、HEAD 与 Range', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const first = await fetch(`${server.base}/assets/a.ogg`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-type'), 'audio/ogg');
    assert.equal(first.headers.get('accept-ranges'), 'bytes');
    const etag = first.headers.get('etag');
    await first.arrayBuffer();

    const cached = await fetch(`${server.base}/assets/a.ogg`, { headers: { 'If-None-Match': etag } });
    assert.equal(cached.status, 304);

    const head = await fetch(`${server.base}/assets/a.ogg`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), '1024');

    const range = await fetch(`${server.base}/assets/a.ogg`, { headers: { Range: 'bytes=0-9' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), 'bytes 0-9/1024');
    assert.equal((await range.arrayBuffer()).byteLength, 10);
});

test('目录遍历、隐藏文件与服务器配置均不可访问', async t => {
    const server = await startServer();
    writeFile(server.dir, '.secret', 'nope');
    t.after(() => server.close());

    for (const pathname of [
        '/..%2fserver_config.json',
        '/%2e%2e%2fserver_config.json',
        '/server_config.json',
        '/.secret',
        '/ws-data/config.js'
    ]) {
        const response = await fetch(`${server.base}${pathname}`);
        assert.ok([400, 404].includes(response.status), `${pathname} 返回了 ${response.status}`);
    }
});

test('缺少文件时返回 404', async t => {
    const server = await startServer();
    t.after(() => server.close());
    const response = await fetch(`${server.base}/missing.html`);
    assert.equal(response.status, 404);
});
