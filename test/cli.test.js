'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { UsageError, parseArgs } = require('../src/cli');

test('解析端口、主机与配置路径', () => {
    const options = parseArgs(['--port', '4100', '--host=127.0.0.1', '-c', 'custom.json']);
    assert.equal(options.overrides.port, '4100');
    assert.equal(options.overrides.host, '127.0.0.1');
    assert.equal(options.config, 'custom.json');
});

test('解析布尔开关', () => {
    const options = parseArgs(['--no-inject', '--no-save', '--no-watch', '--no-color', '--check']);
    assert.equal(options.overrides['injection.enable'], false);
    assert.equal(options.overrides['save.enable'], false);
    assert.equal(options.watch, false);
    assert.equal(options.color, false);
    assert.equal(options.check, true);
});

test('--inject-url 会关闭自动地址', () => {
    const options = parseArgs(['--inject-url', 'wss://example.com/ws']);
    assert.equal(options.overrides['injection.url'], 'wss://example.com/ws');
    assert.equal(options.overrides['injection.auto_url'], false);
});

test('缺少选项值时抛出 UsageError', () => {
    assert.throws(() => parseArgs(['--port']), UsageError);
    assert.throws(() => parseArgs(['--port', '--host', '0.0.0.0']), UsageError);
});

test('未知选项抛出 UsageError', () => {
    assert.throws(() => parseArgs(['--bogus']), UsageError);
});
