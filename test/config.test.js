'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { ConfigError, loadConfig, resolveSavePath, validate, DEFAULT_CONFIG, mergeKnown, publicConfig } = require('../src/config');
const { makeTempDir, writeFile } = require('./helpers');

test('没有配置文件时使用默认值', () => {
    const dir = makeTempDir('config-default');
    const { config, loaded, warnings } = loadConfig({ cwd: dir });
    assert.equal(loaded, false);
    assert.deepEqual(warnings, []);
    assert.equal(config.port, 3000);
    assert.equal(config.host, '0.0.0.0');
    assert.equal(config.ws.enable, true);
    assert.equal(config.save.dir, path.join(dir, 'ws-data'));
});

test('兼容旧版只包含 port 与 home_page 的配置', () => {
    const dir = makeTempDir('config-legacy');
    writeFile(dir, 'server_config.json', JSON.stringify({ port: 4000, home_page: './live.html' }));
    const { config, loaded } = loadConfig({ cwd: dir });
    assert.equal(loaded, true);
    assert.equal(config.port, 4000);
    assert.equal(config.home_page, './live.html');
    assert.equal(config.ws.max_payload, DEFAULT_CONFIG.ws.max_payload);
    assert.equal(config.injection.enable, true);
});

test('未知配置项产生警告而不是静默生效', () => {
    const dir = makeTempDir('config-unknown');
    writeFile(dir, 'server_config.json', JSON.stringify({ prot: 3001, port: 3002 }));
    const { config, warnings } = loadConfig({ cwd: dir });
    assert.equal(config.port, 3002);
    assert.ok(warnings.some(item => item.includes('prot')));
});

test('非法端口抛出 ConfigError', () => {
    const dir = makeTempDir('config-invalid');
    writeFile(dir, 'server_config.json', JSON.stringify({ port: 70000 }));
    assert.throws(() => loadConfig({ cwd: dir }), ConfigError);
});

test('环境变量覆盖配置文件', () => {
    const dir = makeTempDir('config-env');
    writeFile(dir, 'server_config.json', JSON.stringify({ port: 3000 }));
    const { config } = loadConfig({ cwd: dir, env: { ECHO_WS_PORT: '4321', ECHO_WS_LOG_LEVEL: 'warn' } });
    assert.equal(config.port, 4321);
    assert.equal(config.log.level, 'warn');
});

test('保存目录必须位于工作目录内', () => {
    const dir = makeTempDir('config-save-dir');
    writeFile(dir, 'server_config.json', JSON.stringify({ save: { dir: '../outside' } }));
    assert.throws(() => loadConfig({ cwd: dir }), ConfigError);
});

test('保存文件名拒绝路径穿越与非 JS 文件', () => {
    const config = mergeKnown(DEFAULT_CONFIG, {}, '', []);
    config.save.dir = path.join(process.cwd(), '.tmpf', 'save-path');
    validate(config);
    assert.throws(() => resolveSavePath(config, '../evil.js'), ConfigError);
    assert.throws(() => resolveSavePath(config, 'evil.sh'), ConfigError);
    assert.match(resolveSavePath(config, 'config.js'), /config\.js$/);
});

test('API 输出隐藏保存令牌', () => {
    const config = mergeKnown(DEFAULT_CONFIG, { save: { token: 'secret' } }, '', []);
    validate(config);
    assert.equal(publicConfig(config).save.token, '***');
    assert.equal(config.save.token, 'secret');
});
