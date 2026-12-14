'use strict';

const path = require('node:path');
const { App } = require('./app');
const { ConfigError, loadConfig } = require('./config');
const { createLogger } = require('./logger');
const meta = require('./meta');
const { localIPv4, publicHosts } = require('./net');

class UsageError extends Error {}

function helpText() {
    return `${meta.name} v${meta.version}

用法：
  node main.js [选项]

选项：
  -p, --port <端口>        监听端口（默认 3000）
      --host <地址>        监听地址（默认 0.0.0.0）
  -r, --root <目录>        静态文件根目录（默认当前目录）
  -c, --config <文件>      服务器配置文件（默认 server_config.json）
      --log-level <级别>   debug / info / warn / error
      --no-inject          禁用配置注入
      --no-save            禁用通过服务器保存配置
      --inject-url <URL>   强制使用指定的 WebSocket 地址
      --save-dir <目录>    配置保存目录（必须位于工作目录内）
      --no-watch           不监听配置文件变更
      --no-color           关闭彩色日志
      --check              仅校验配置后退出
  -h, --help               显示帮助
  -v, --version            显示版本

环境变量：
  ECHO_WS_PORT / ECHO_WS_HOST / ECHO_WS_ROOT / ECHO_WS_CONFIG
  ECHO_WS_LOG_LEVEL / ECHO_WS_SAVE_DIR / ECHO_WS_TOKEN
  ECHO_WS_NO_INJECT=1 / ECHO_WS_NO_SAVE=1
`;
}

function parseArgs(argv) {
    const options = {
        overrides: {},
        help: false,
        version: false,
        check: false,
        watch: true,
        color: undefined
    };

    for (let index = 0; index < argv.length; index++) {
        const raw = argv[index];
        const separator = raw.indexOf('=');
        const arg = separator === -1 ? raw : raw.slice(0, separator);
        const inlineValue = separator === -1 ? undefined : raw.slice(separator + 1);

        const value = name => {
            if (inlineValue !== undefined) return inlineValue;
            const next = argv[index + 1];
            if (next === undefined || next.startsWith('-')) {
                throw new UsageError(`选项 ${name} 需要一个值`);
            }
            index += 1;
            return next;
        };

        switch (arg) {
            case '-h':
            case '--help':
                options.help = true;
                break;
            case '-v':
            case '--version':
                options.version = true;
                break;
            case '-p':
            case '--port':
                options.overrides.port = value(arg);
                break;
            case '--host':
                options.overrides.host = value(arg);
                break;
            case '-r':
            case '--root':
                options.overrides.root = value(arg);
                break;
            case '-c':
            case '--config':
                options.config = value(arg);
                break;
            case '--log-level':
                options.overrides['log.level'] = value(arg);
                break;
            case '--save-dir':
                options.overrides['save.dir'] = value(arg);
                break;
            case '--inject-url':
                options.overrides['injection.url'] = value(arg);
                options.overrides['injection.auto_url'] = false;
                break;
            case '--no-inject':
                options.overrides['injection.enable'] = false;
                break;
            case '--no-save':
                options.overrides['save.enable'] = false;
                break;
            case '--no-watch':
                options.watch = false;
                break;
            case '--no-color':
                options.color = false;
                break;
            case '--check':
                options.check = true;
                break;
            default:
                if (arg.startsWith('-')) throw new UsageError(`未知选项：${raw}`);
                throw new UsageError(`无法识别的参数：${raw}`);
        }
    }

    return options;
}

async function main(argv = process.argv.slice(2), context = {}) {
    const cwd = path.resolve(context.cwd || process.cwd());
    const env = context.env || process.env;

    let options;
    try {
        options = parseArgs(argv);
    } catch (error) {
        if (error instanceof UsageError) {
            process.stderr.write(`${error.message}\n\n${helpText()}`);
            process.exitCode = 1;
            return;
        }
        throw error;
    }

    if (options.help) {
        process.stdout.write(helpText());
        return;
    }
    if (options.version) {
        process.stdout.write(`${meta.version}\n`);
        return;
    }

    const logger = createLogger({ level: 'info', color: options.color });

    let loaded;
    try {
        loaded = loadConfig({ cwd, configPath: options.config, overrides: options.overrides, env });
    } catch (error) {
        if (error instanceof ConfigError) {
            logger.error(error.message);
            process.exitCode = 1;
            return;
        }
        throw error;
    }

    loaded.warnings.forEach(warning => logger.warn(warning));
    logger.configure(loaded.config.log);
    if (options.color === false) logger.configure({ color: false });

    if (options.check) {
        logger.info(`配置有效：${loaded.configPath}`);
        return;
    }

    const app = new App({
        config: loaded.config,
        configPath: loaded.configPath,
        cwd,
        logger,
        watch: options.watch,
        overrides: options.overrides,
        env
    });

    try {
        await app.start();
    } catch (error) {
        if (error.code === 'EADDRINUSE') {
            logger.error(`端口 ${loaded.config.port} 已被占用，请修改 server_config.json 或使用 --port 指定其他端口`);
        } else if (error.code === 'EACCES') {
            logger.error(`没有权限监听 ${loaded.config.host}:${loaded.config.port}`);
        } else {
            logger.error('服务器启动失败：', error);
        }
        process.exitCode = 1;
        return;
    }

    printStartup(logger, app, loaded);

    let closing = false;
    const shutdown = signal => {
        if (closing) return;
        closing = true;
        logger.info(`收到 ${signal}，正在关闭服务器...`);
        app.stop()
            .catch(error => logger.error('关闭服务器时出错：', error))
            .finally(() => process.exit(0));
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    return app;
}

function printStartup(logger, app, loaded) {
    logger.info(`${meta.name} v${meta.version}`);
    logger.info(`配置文件：${path.relative(app.cwd, loaded.configPath) || loaded.configPath}${loaded.loaded ? '' : '（未找到，使用默认配置）'}`);
    logger.info(`静态目录：${app.config.root}`);
    logger.info(`首页文件：${app.config.home_page}`);
    logger.info(
        app.config.injection.enable
            ? `配置注入：已启用${app.config.injection.ws_config ? ' · WebSocket 配置' : ''}${app.config.injection.save_config ? ' · 配置保存' : ''}`
            : '配置注入：已禁用'
    );
    if (app.config.save.enable) {
        logger.info(`配置保存目录：${path.relative(app.cwd, app.config.save.dir) || '.'}`);
    }

    const status = app.status();
    logger.info('服务地址：');
    for (const url of status.urls.http) logger.info(`  ${url}`);
    logger.info(`WebSocket：${status.urls.ws.join('  ')}`);

    const lan = localIPv4();
    if (lan.length > 0 && app.config.host === '0.0.0.0') {
        logger.info(`局域网地址：${publicHosts(app.config.host, app.port).filter(item => item !== '127.0.0.1').join(' / ')}`);
    }
    logger.info('按 Ctrl+C 停止服务器');
}

module.exports = { UsageError, helpText, main, parseArgs, printStartup };
