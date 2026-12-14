'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'client', 'inject.js'), 'utf8');

function createElement(tagName = 'div') {
    return {
        tagName,
        className: '',
        textContent: '',
        style: { cssText: '' },
        children: [],
        classList: { add() {}, remove() {} },
        appendChild(child) {
            this.children.push(child);
            return child;
        },
        insertAdjacentElement() {},
        remove() {},
        addEventListener() {},
        setAttribute() {}
    };
}

function createEnvironment(options = {}) {
    const output = { value: 'const config = { echolive: {} };' };
    const badgeLabel = createElement('label');
    const calls = [];

    const document = {
        readyState: 'complete',
        head: createElement('head'),
        body: createElement('body'),
        getElementById: id => (id === 'edit-config-output' ? output : null),
        querySelector: selector => {
            if (selector === '.echo-ws-note') return null;
            if (selector.startsWith('label')) return badgeLabel;
            return null;
        },
        createElement,
        addEventListener() {}
    };

    const payload = {
        ws: { url: 'ws://127.0.0.1:3000', autoUrl: true },
        save: {
            enabled: true,
            filename: 'config.js',
            directory: 'ws-data',
            maxBytes: 1024,
            apiBase: '/__ws__/api'
        },
        injection: { banner: true }
    };

    let originalCalled = false;
    const window = {
        __ECHO_LIVE_WS__: payload,
        configExport() {
            originalCalled = true;
        }
    };

    const fetch = (url, requestOptions) => {
        calls.push({ url, options: requestOptions });
        if (options.fail) {
            return Promise.resolve({
                ok: false,
                status: 401,
                json: async () => ({ ok: false, error: { message: '需要令牌' } })
            });
        }
        return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ ok: true, path: 'ws-data/config.js', bytes: 12 })
        });
    };

    const context = vm.createContext({
        window,
        document,
        fetch,
        location: { protocol: 'http:', host: '127.0.0.1:3000' },
        console: { info() {}, warn() {}, error() {} },
        setTimeout: () => 0,
        clearTimeout() {},
        setInterval: () => 0,
        clearInterval() {}
    });

    vm.runInContext(SOURCE, context);

    return {
        calls,
        output,
        window,
        wasOriginalCalled: () => originalCalled
    };
}

test('注入脚本接管 configExport 并提交到服务器', async () => {
    const env = createEnvironment();
    assert.equal(typeof env.window.configExport, 'function');
    assert.equal(env.window.configExport.__echoWsPatched, true);
    assert.ok(env.window.echoWsServer, '应暴露 echoWsServer 桥接对象');

    await env.window.configExport('config.js');

    assert.equal(env.calls.length, 1);
    assert.equal(env.calls[0].url, '/__ws__/api/config');
    assert.equal(env.calls[0].options.method, 'POST');
    const body = JSON.parse(env.calls[0].options.body);
    assert.equal(body.content, env.output.value);
    assert.equal(body.filename, 'config.js');
    assert.equal(env.wasOriginalCalled(), false);
});

test('服务器保存失败时回退到浏览器保存', async () => {
    const env = createEnvironment({ fail: true });
    await env.window.configExport('config.js');

    assert.equal(env.calls.length, 1);
    assert.equal(env.wasOriginalCalled(), true);
});
