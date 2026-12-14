'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { closeSocket, connect, expectNoMessage, nextMessage, startServer } = require('./helpers');

test('消息除发送者外全量转发', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const a = await connect(server.ws);
    const b = await connect(server.ws);
    t.after(() => Promise.all([closeSocket(a), closeSocket(b)]));

    a.send(JSON.stringify({ action: 'message_data', data: { message: 'hello' } }));
    const received = await nextMessage(b);
    assert.match(received, /hello/);
    await expectNoMessage(a, 150);
});

test('发往 WebSocket 服务器的心跳不会被转发', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const a = await connect(server.ws);
    const b = await connect(server.ws);
    t.after(() => Promise.all([closeSocket(a), closeSocket(b)]));

    a.send(JSON.stringify({
        action: 'websocket_heartbeat',
        target: '@__ws_server',
        from: { uuid: 'u-a', name: 'a', type: 'live' },
        data: {}
    }));
    await expectNoMessage(b, 250);
});

test('hello 消息用于登记客户端信息', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const a = await connect(server.ws);
    t.after(() => closeSocket(a));

    a.send(JSON.stringify({
        action: 'hello',
        from: { uuid: 'uuid-1', name: '对话窗口', type: 'live' },
        data: { hidden: false, targeted: false }
    }));

    await new Promise(resolve => setTimeout(resolve, 100));
    const clients = await (await fetch(`${server.base}/__ws__/api/clients`)).json();
    assert.equal(clients.total, 1);
    assert.equal(clients.clients[0].hello.uuid, 'uuid-1');
    assert.equal(clients.clients[0].hello.name, '对话窗口');
    assert.equal(clients.clients[0].hello.type, 'live');
});

test('定向状态查询只回复请求者', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const a = await connect(server.ws);
    const b = await connect(server.ws);
    t.after(() => Promise.all([closeSocket(a), closeSocket(b)]));

    a.send(JSON.stringify({
        action: 'ws_server_status',
        target: '@__ws_server',
        from: { uuid: 'requester', name: 'requester', type: 'client' },
        data: {}
    }));

    const reply = JSON.parse(await nextMessage(a));
    assert.equal(reply.action, 'ws_server_status');
    assert.equal(reply.target, 'requester');
    assert.equal(reply.data.total, 2);
    await expectNoMessage(b, 150);
});

test('非 JSON 消息按原文转发，保持旧版兼容', async t => {
    const server = await startServer();
    t.after(() => server.close());

    const a = await connect(server.ws);
    const b = await connect(server.ws);
    t.after(() => Promise.all([closeSocket(a), closeSocket(b)]));

    a.send('legacy-plain-text');
    assert.equal(await nextMessage(b), 'legacy-plain-text');
});

test('关闭 WebSocket 服务后客户端被断开', async t => {
    const server = await startServer();
    const a = await connect(server.ws);
    const closed = new Promise(resolve => a.once('close', resolve));
    await server.close();
    await closed;
    assert.equal(a.readyState, a.CLOSED);
});

test('ws.allowed_origins 限制浏览器来源', async t => {
    const server = await startServer({ config: { ws: { allowed_origins: ['http://allowed.example'] } } });
    t.after(() => server.close());

    const allowed = await connect(server.ws, { origin: 'http://allowed.example' });
    await closeSocket(allowed);

    await assert.rejects(connect(server.ws, { origin: 'http://evil.example' }));
});
