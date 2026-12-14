'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { resolveSavePath } = require('./config');

const MAX_BACKUP_SUFFIX = '.bak';

function toDisplayPath(value) {
    return value.split(path.sep).join('/');
}

/**
 * 配置文件存储。
 * 所有写入都被限制在服务器工作目录下的保存目录中。
 */
class ConfigStore {
    constructor({ config, cwd, logger }) {
        this.cwd = cwd;
        this.logger = logger;
        this.updateConfig(config);
    }

    updateConfig(config) {
        this.config = config;
    }

    get dir() {
        return this.config.save.dir;
    }

    get filePath() {
        return resolveSavePath(this.config);
    }

    get enabled() {
        return Boolean(this.config.save.enable);
    }

    info() {
        const filePath = this.filePath;
        let stat = null;
        try {
            stat = fs.statSync(filePath);
        } catch (_) {
            stat = null;
        }

        return {
            enabled: this.enabled,
            exists: Boolean(stat && stat.isFile()),
            filename: this.config.save.filename,
            path: toDisplayPath(path.relative(this.cwd, filePath)),
            bytes: stat ? stat.size : 0,
            modified: stat ? stat.mtime.toISOString() : null
        };
    }

    read() {
        try {
            return fs.readFileSync(this.filePath);
        } catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
        }
    }

    /**
     * 原子写入配置文件，写入前保留一份 .bak 备份。
     * @param {String} content 文件内容
     * @param {String} [filename] 目标文件名，默认为配置中的 save.filename
     */
    async write(content, filename = this.config.save.filename) {
        if (!this.enabled) {
            const error = new Error('配置文件保存功能已禁用');
            error.code = 'SAVE_DISABLED';
            throw error;
        }

        const bytes = Buffer.byteLength(content, 'utf8');
        if (bytes > this.config.save.max_bytes) {
            const error = new Error(`配置内容过大（${bytes} 字节，上限 ${this.config.save.max_bytes} 字节）`);
            error.code = 'CONTENT_TOO_LARGE';
            throw error;
        }
        if (content.trim() === '') {
            const error = new Error('配置内容不能为空');
            error.code = 'CONTENT_EMPTY';
            throw error;
        }

        const target = resolveSavePath(this.config, filename);
        await fs.promises.mkdir(this.dir, { recursive: true });

        const tempPath = path.join(this.dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
        try {
            await fs.promises.writeFile(tempPath, content, { encoding: 'utf8', mode: 0o644 });
            if (fs.existsSync(target)) {
                await fs.promises.copyFile(target, target + MAX_BACKUP_SUFFIX);
            }
            await fs.promises.rename(tempPath, target);
        } catch (error) {
            await fs.promises.rm(tempPath, { force: true }).catch(() => {});
            throw error;
        }

        this.logger.info(`配置已保存：${path.relative(this.cwd, target)}（${bytes} 字节）`);
        return { ...this.info(), bytes };
    }

    async remove(filename = this.config.save.filename) {
        const target = resolveSavePath(this.config, filename);
        let removed = false;
        try {
            await fs.promises.unlink(target);
            removed = true;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        await fs.promises.rm(target + MAX_BACKUP_SUFFIX, { force: true }).catch(() => {});
        if (removed) this.logger.info(`已删除保存的配置文件：${path.relative(this.cwd, target)}`);
        return { removed, ...this.info() };
    }
}

module.exports = { ConfigStore };
