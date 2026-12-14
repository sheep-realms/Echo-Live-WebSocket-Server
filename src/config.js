'use strict';

const fs = require('node:fs');
const path = require('node:path');

const CONFIG_FILENAME = 'server_config.json';

const DEFAULT_CONFIG = {
    root: '.',
    host: '0.0.0.0',
    port: 3000,
    home_page: './editor.html',

    ws: {
        enable: true,
        path: '/',
        channel: 'sheep-realms:echolive',
        max_payload: 16 * 1024 * 1024,
        per_message_deflate: false,
        allowed_origins: [],
        broadcast_heartbeat: false,
        backpressure_limit: 16 * 1024 * 1024,
        heartbeat: {
            interval: 30000,
            timeout: 90000
        }
    },

    injection: {
        enable: true,
        ws_config: true,
        save_config: true,
        auto_url: true,
        url: '',
        reconnect_limit: 10,
        pages: [],
        exclude: [],
        banner: true
    },

    save: {
        enable: true,
        dir: 'ws-data',
        filename: 'config.js',
        max_bytes: 512 * 1024,
        serve_saved_config: true,
        token: ''
    },

    http: {
        cache_max_age: 3600,
        index_files: ['index.html'],
        deny: ['.git', '.env', 'node_modules', 'ws-data', 'server_config.json'],
        trust_proxy: false,
        cors: false
    },

    log: {
        level: 'info',
        color: true,
        time: true
    }
};

// 这些名称永远不可通过 HTTP 访问，避免配置令牌或工作数据泄漏。
const REQUIRED_DENY = ['.git', '.env', 'node_modules', 'ws-data', 'server_config.json'];
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];
const SAFE_FILENAME = /^[A-Za-z0-9._-]+\.(?:js|mjs|json)$/;

class ConfigError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConfigError';
    }
}

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
    return structuredClone(value);
}

function getPath(object, keyPath) {
    return keyPath.split('.').reduce((current, key) => {
        if (!isPlainObject(current)) return undefined;
        return current[key];
    }, object);
}

function setPath(object, keyPath, value) {
    const keys = keyPath.split('.');
    const last = keys.pop();
    let current = object;
    for (const key of keys) {
        if (!isPlainObject(current[key])) current[key] = {};
        current = current[key];
    }
    current[last] = value;
}

/**
 * 将用户配置合并进默认配置。
 * 只接受默认配置中已知的键，未知键会记录警告，避免拼写错误静默生效。
 */
function mergeKnown(defaults, input, prefix = '', warnings = []) {
    const output = clone(defaults);
    if (!isPlainObject(input)) return output;

    for (const key of Object.keys(input)) {
        const keyPath = prefix ? `${prefix}.${key}` : key;
        if (!Object.hasOwn(defaults, key)) {
            warnings.push(`未知配置项 "${keyPath}" 已忽略`);
            continue;
        }

        const defaultValue = defaults[key];
        const value = input[key];

        if (isPlainObject(defaultValue)) {
            if (!isPlainObject(value)) {
                warnings.push(`配置项 "${keyPath}" 应为对象，已忽略`);
                continue;
            }
            output[key] = mergeKnown(defaultValue, value, keyPath, warnings);
            continue;
        }

        if (Array.isArray(defaultValue)) {
            if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
                warnings.push(`配置项 "${keyPath}" 应为字符串数组，已忽略`);
                continue;
            }
            output[key] = value.map(item => item.trim()).filter(Boolean);
            continue;
        }

        if (typeof defaultValue === 'number') {
            const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
            if (typeof number !== 'number' || !Number.isFinite(number)) {
                warnings.push(`配置项 "${keyPath}" 应为数字，已忽略`);
                continue;
            }
            output[key] = number;
            continue;
        }

        if (typeof defaultValue !== typeof value) {
            warnings.push(`配置项 "${keyPath}" 应为 ${typeof defaultValue}，已忽略`);
            continue;
        }

        output[key] = value;
    }

    return output;
}

function expectInteger(config, keyPath, min, max) {
    const value = getPath(config, keyPath);
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new ConfigError(`配置项 "${keyPath}" 必须是 ${min} 到 ${max} 之间的整数`);
    }
}

function expectString(config, keyPath, options = {}) {
    const value = getPath(config, keyPath);
    if (typeof value !== 'string') {
        throw new ConfigError(`配置项 "${keyPath}" 必须是字符串`);
    }
    if (options.nonEmpty && value.trim() === '') {
        throw new ConfigError(`配置项 "${keyPath}" 不能为空`);
    }
    if (options.pattern && !options.pattern.test(value)) {
        throw new ConfigError(`配置项 "${keyPath}" 格式不正确`);
    }
}

function validate(config) {
    expectInteger(config, 'port', 0, 65535);
    expectString(config, 'host', { nonEmpty: true });
    expectString(config, 'root', { nonEmpty: true });
    expectString(config, 'home_page', { nonEmpty: true });

    expectString(config, 'ws.path', { nonEmpty: true });
    if (!config.ws.path.startsWith('/')) {
        throw new ConfigError('配置项 "ws.path" 必须以 / 开头');
    }
    expectInteger(config, 'ws.max_payload', 1024, 1024 * 1024 * 1024);
    expectInteger(config, 'ws.backpressure_limit', 1024, 1024 * 1024 * 1024);
    expectInteger(config, 'ws.heartbeat.interval', 1000, 24 * 60 * 60 * 1000);
    expectInteger(config, 'ws.heartbeat.timeout', 1000, 24 * 60 * 60 * 1000);
    if (config.ws.heartbeat.timeout < config.ws.heartbeat.interval) {
        throw new ConfigError('配置项 "ws.heartbeat.timeout" 不能小于 "ws.heartbeat.interval"');
    }

    expectInteger(config, 'injection.reconnect_limit', 0, 1000);
    expectInteger(config, 'save.max_bytes', 1, 64 * 1024 * 1024);
    expectString(config, 'save.dir', { nonEmpty: true });
    expectString(config, 'save.filename', { nonEmpty: true, pattern: SAFE_FILENAME });
    expectString(config, 'save.token');

    expectInteger(config, 'http.cache_max_age', 0, 365 * 24 * 60 * 60);
    if (!Array.isArray(config.http.index_files)) {
        throw new ConfigError('配置项 "http.index_files" 必须是字符串数组');
    }

    if (!LOG_LEVELS.includes(config.log.level)) {
        throw new ConfigError(`配置项 "log.level" 必须是 ${LOG_LEVELS.join(' / ')} 之一`);
    }

    config.http.deny = [...new Set([...REQUIRED_DENY, ...config.http.deny])];
    return config;
}

function applyOverrides(target, overrides, warnings = []) {
    for (const [keyPath, value] of Object.entries(overrides || {})) {
        if (value === undefined) continue;
        const current = getPath(target, keyPath);
        if (current === undefined) {
            warnings.push(`未知覆盖项 "${keyPath}" 已忽略`);
            continue;
        }
        if (typeof current === 'number' && typeof value === 'string') {
            setPath(target, keyPath, Number(value));
        } else {
            setPath(target, keyPath, value);
        }
    }
}

function parseEnvOverrides(env) {
    const overrides = {};
    const flag = value => value === '1' || value === 'true' || value === 'yes';

    if (env.ECHO_WS_PORT) overrides.port = env.ECHO_WS_PORT;
    if (env.ECHO_WS_HOST) overrides.host = env.ECHO_WS_HOST;
    if (env.ECHO_WS_ROOT) overrides.root = env.ECHO_WS_ROOT;
    if (env.ECHO_WS_LOG_LEVEL) overrides['log.level'] = env.ECHO_WS_LOG_LEVEL;
    if (env.ECHO_WS_SAVE_DIR) overrides['save.dir'] = env.ECHO_WS_SAVE_DIR;
    if (env.ECHO_WS_TOKEN) overrides['save.token'] = env.ECHO_WS_TOKEN;
    if (env.ECHO_WS_URL) overrides['injection.url'] = env.ECHO_WS_URL;
    if (env.ECHO_WS_NO_INJECT) overrides['injection.enable'] = !flag(env.ECHO_WS_NO_INJECT);
    if (env.ECHO_WS_NO_SAVE) overrides['save.enable'] = !flag(env.ECHO_WS_NO_SAVE);

    return overrides;
}

/**
 * 读取并归一化服务器配置。
 * @param {Object} [options]
 * @param {String} [options.cwd] 工作目录，保存目录与相对路径都以它为基准
 * @param {String} [options.configPath] 显式指定的配置文件
 * @param {Object} [options.overrides] CLI 覆盖项（嵌套键值对，如 { port: 3000 })
 * @param {Object} [options.env] 环境变量
 * @returns {{config: Object, configPath: String, loaded: Boolean, warnings: String[]}}
 */
function loadConfig(options = {}) {
    const cwd = path.resolve(options.cwd || process.cwd());
    const env = options.env || process.env;
    const explicitPath = options.configPath || env.ECHO_WS_CONFIG;
    const configPath = explicitPath
        ? path.resolve(cwd, explicitPath)
        : path.join(cwd, CONFIG_FILENAME);

    const warnings = [];
    let raw = {};
    let loaded = false;

    if (fs.existsSync(configPath)) {
        let text;
        try {
            text = fs.readFileSync(configPath, 'utf8');
        } catch (error) {
            throw new ConfigError(`无法读取配置文件 ${configPath}：${error.message}`);
        }

        try {
            raw = JSON.parse(stripBom(text));
        } catch (error) {
            throw new ConfigError(`配置文件 ${configPath} 不是有效的 JSON：${error.message}`);
        }
        loaded = true;
    } else if (explicitPath) {
        throw new ConfigError(`配置文件不存在：${configPath}`);
    }

    if (!isPlainObject(raw)) {
        throw new ConfigError('配置文件内容必须是一个 JSON 对象');
    }

    const config = mergeKnown(DEFAULT_CONFIG, raw, '', warnings);
    applyOverrides(config, parseEnvOverrides(env), warnings);
    applyOverrides(config, options.overrides, warnings);
    validate(config);

    config.root = path.resolve(cwd, config.root);
    config.save.dir = path.resolve(cwd, config.save.dir);
    assertInside(cwd, config.save.dir, 'save.dir');

    return { config, configPath, loaded, warnings };
}

function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

function assertInside(parent, child, label) {
    const relative = path.relative(parent, child);
    if (relative === '') return;
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new ConfigError(`配置项 "${label}" 必须位于服务器工作目录内（${parent}）`);
    }
}

/**
 * 生成保存目录内某个文件的绝对路径，拒绝任何越界文件名。
 */
function resolveSavePath(config, filename = config.save.filename) {
    if (!SAFE_FILENAME.test(filename)) {
        throw new ConfigError(`文件名不合法：${filename}`);
    }
    const target = path.resolve(config.save.dir, filename);
    assertInside(config.save.dir, target, 'save.filename');
    return target;
}

/**
 * 返回用于 API 输出的配置副本（隐藏令牌等敏感值）。
 */
function publicConfig(config) {
    const copy = clone(config);
    if (copy.save.token) copy.save.token = '***';
    return copy;
}

module.exports = {
    CONFIG_FILENAME,
    DEFAULT_CONFIG,
    ConfigError,
    LOG_LEVELS,
    loadConfig,
    mergeKnown,
    publicConfig,
    resolveSavePath,
    validate
};
