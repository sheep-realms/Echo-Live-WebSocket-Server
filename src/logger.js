'use strict';

const LEVELS = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40
};

const COLORS = {
    debug: '\x1b[90m',
    info: '\x1b[37m',
    warn: '\x1b[33m',
    error: '\x1b[31m',
    reset: '\x1b[0m'
};

function pad(value, length = 2) {
    return String(value).padStart(length, '0');
}

function timestamp(now = new Date()) {
    return [
        now.getFullYear(),
        '-',
        pad(now.getMonth() + 1),
        '-',
        pad(now.getDate()),
        ' ',
        pad(now.getHours()),
        ':',
        pad(now.getMinutes()),
        ':',
        pad(now.getSeconds())
    ].join('');
}

class Logger {
    constructor(options = {}) {
        this.level = LEVELS[options.level] ? options.level : 'info';
        // 显式 false 关闭颜色；其余情况跟随终端能力。
        this.color = options.color === false ? false : Boolean(process.stdout.isTTY);
        this.time = options.time !== false;
        this.stream = options.stream || console;
    }

    setLevel(level) {
        if (LEVELS[level]) this.level = level;
    }

    configure({ level, color, time } = {}) {
        if (level && LEVELS[level]) this.level = level;
        if (color !== undefined) this.color = color === false ? false : Boolean(process.stdout.isTTY);
        if (time !== undefined) this.time = Boolean(time);
    }

    _write(level, args) {
        if (LEVELS[level] < LEVELS[this.level]) return;
        const parts = [];
        if (this.time) parts.push(`[${timestamp()}]`);
        const text = args
            .map(value => {
                if (typeof value === 'string') return value;
                if (value instanceof Error) return value.stack || value.message;
                try {
                    return JSON.stringify(value);
                } catch (_) {
                    return String(value);
                }
            })
            .join(' ');
        parts.push(text);
        const line = parts.join(' ');
        const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';
        if (this.color) {
            this.stream[method](`${COLORS[level]}${line}${COLORS.reset}`);
        } else {
            this.stream[method](line);
        }
    }

    debug(...args) {
        this._write('debug', args);
    }

    info(...args) {
        this._write('info', args);
    }

    warn(...args) {
        this._write('warn', args);
    }

    error(...args) {
        this._write('error', args);
    }
}

function createLogger(options) {
    return new Logger(options);
}

module.exports = { createLogger, Logger, LEVELS, timestamp };
