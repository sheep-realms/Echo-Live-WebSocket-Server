'use strict';

const { WebSocketServer, WebSocket } = require('ws');

const WS_SERVER_UUID = '@__ws_server';
const ACTION_HEARTBEAT = 'websocket_heartbeat';
const ACTION_STATUS = 'ws_server_status';

function isTargetedAt(target, name) {
    const list = Array.isArray(target) ? target : [target];
    let matched = false;
    for (const item of list) {
        if (typeof item !== 'string') continue;
        if (item === `-${name}`) return false;
        if (item === name) matched = true;
    }
    return matched;
}

/**
 * Echo-Live WebSocket 广播中心。
 *
 * 保持与 Echo-Live 1.x 客户端一致的“除发送者外全量转发”语义，
 * 同时接管心跳、客户端统计和定向状态查询。
 */
class WsHub {
    constructor({ server, config, logger }) {
        this.logger = logger;
        this.config = config;
        this.clients = new Map();
        this.sequence = 0;
        this.timer = null;
        this.startedAt = Date.now();

        this.wss = new WebSocketServer({
            server,
            path: config.ws.path,
            maxPayload: config.ws.max_payload,
            perMessageDeflate: Boolean(config.ws.per_message_deflate),
            verifyClient: (info, done) => {
                const allowed = this.config.ws.allowed_origins || [];
                if (allowed.length === 0) return done(true);

                const origin = info.origin || '';
                const matched = allowed.some(item => {
                    if (item === '*') return true;
                    if (item.endsWith('*')) return origin.startsWith(item.slice(0, -1));
                    return origin === item;
                });
                if (matched) return done(true);
                this.logger.warn(`拒绝来源 ${origin || '(空)'} 的 WebSocket 连接`);
                return done(false, 403, 'Forbidden');
            }
        });

        this.wss.on('connection', (socket, request) => this._onConnection(socket, request));
        this.wss.on('error', error => this.logger.error('WebSocket 服务器错误：', error));

        this._startHeartbeat();
    }

    _onConnection(socket, request) {
        const client = {
            id: `c${++this.sequence}`,
            socket,
            remote: request.socket.remoteAddress || '',
            userAgent: String(request.headers['user-agent'] || ''),
            connectedAt: Date.now(),
            lastSeen: Date.now(),
            isAlive: true,
            messages: 0,
            bytesIn: 0,
            bytesOut: 0,
            dropped: 0,
            hello: null
        };

        this.clients.set(client.id, client);
        this.logger.info(`客户端连接 ${client.id}（${client.remote}），当前 ${this.clients.size} 个`);

        socket.on('pong', () => {
            client.isAlive = true;
            client.lastSeen = Date.now();
        });

        socket.on('message', (data, isBinary) => {
            try {
                this._onMessage(client, data, isBinary);
            } catch (error) {
                this.logger.error(`处理客户端 ${client.id} 消息失败：`, error);
            }
        });

        socket.on('close', (code, reason) => {
            this.clients.delete(client.id);
            const text = reason ? reason.toString() : '';
            this.logger.info(`客户端断开 ${client.id}（${code}${text ? ` ${text}` : ''}），当前 ${this.clients.size} 个`);
        });

        socket.on('error', error => {
            this.logger.debug(`客户端 ${client.id} 连接错误：${error.message}`);
        });
    }

    _onMessage(client, data, isBinary) {
        client.messages++;
        client.bytesIn += data.length || Buffer.byteLength(String(data));
        client.lastSeen = Date.now();

        if (isBinary) {
            this._broadcast(client, data, true);
            return;
        }

        const text = data.toString('utf8');
        let message = null;
        try {
            message = JSON.parse(text);
        } catch (_) {
            // 非 JSON 消息按旧版行为原样转发。
        }

        if (message && typeof message === 'object') {
            this._trackHello(client, message);

            if (message.action === ACTION_HEARTBEAT && isTargetedAt(message.target, WS_SERVER_UUID)) {
                // 心跳只发给 WebSocket 服务器，无需占用转发带宽。
                if (!this.config.ws.broadcast_heartbeat) return;
            }

            if (message.action === ACTION_STATUS && isTargetedAt(message.target, WS_SERVER_UUID)) {
                this._replyStatus(client, message);
                return;
            }
        }

        this._broadcast(client, text, false);
    }

    _trackHello(client, message) {
        if (message.action !== 'hello') return;
        const from = message.from || {};
        client.hello = {
            uuid: from.uuid || null,
            name: from.name || from.uuid || null,
            type: from.type || null,
            hidden: message.data ? Boolean(message.data.hidden) : null,
            targeted: message.data ? Boolean(message.data.targeted) : null,
            at: Date.now()
        };
    }

    _replyStatus(client, message) {
        if (client.socket.readyState !== WebSocket.OPEN) return;
        const target = message && message.from && message.from.uuid;
        const envelope = {
            action: ACTION_STATUS,
            target,
            from: {
                name: 'Echo-Live WebSocket Server',
                uuid: WS_SERVER_UUID,
                type: 'server',
                timestamp: Date.now()
            },
            data: this.status()
        };
        client.socket.send(JSON.stringify(envelope));
    }

    _broadcast(sender, data, isBinary) {
        const limit = this.config.ws.backpressure_limit;
        const size = typeof data === 'string' ? Buffer.byteLength(data) : data.length;

        for (const client of this.clients.values()) {
            if (client === sender) continue;
            const socket = client.socket;
            if (socket.readyState !== WebSocket.OPEN) continue;

            if (socket.bufferedAmount > limit * 2) {
                client.dropped++;
                this.logger.warn(`客户端 ${client.id} 积压过多，断开连接`);
                socket.terminate();
                continue;
            }
            if (socket.bufferedAmount > limit) {
                client.dropped++;
                this.logger.warn(`客户端 ${client.id} 积压过多，跳过本条消息`);
                continue;
            }

            socket.send(data, { binary: Boolean(isBinary) }, error => {
                if (error) this.logger.debug(`发送给 ${client.id} 失败：${error.message}`);
            });
            client.bytesOut += size;
        }
    }

    _startHeartbeat() {
        this._stopHeartbeat();
        const interval = Math.max(1000, Math.min(this.config.ws.heartbeat.interval, 60000));
        this.timer = setInterval(() => this._sweep(), interval);
        if (this.timer.unref) this.timer.unref();
    }

    _stopHeartbeat() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    _sweep() {
        const now = Date.now();
        const timeout = this.config.ws.heartbeat.timeout;

        for (const client of this.clients.values()) {
            const socket = client.socket;
            if (socket.readyState !== WebSocket.OPEN) continue;

            if (now - client.lastSeen > timeout) {
                this.logger.warn(`客户端 ${client.id} 超过心跳超时时间，断开连接`);
                socket.terminate();
                continue;
            }

            if (client.isAlive === false) {
                this.logger.warn(`客户端 ${client.id} 未响应心跳，断开连接`);
                socket.terminate();
                continue;
            }

            client.isAlive = false;
            try {
                socket.ping();
            } catch (_) {
                // 连接可能已损坏，下一轮心跳会清理。
            }
        }
    }

    updateConfig(config) {
        const old = this.config;
        this.config = config;
        if (old.ws.max_payload !== config.ws.max_payload) {
            this.logger.warn('ws.max_payload 的修改需要重启服务器才能生效');
        }
        if (old.ws.heartbeat.interval !== config.ws.heartbeat.interval) {
            this._startHeartbeat();
        }
    }

    status() {
        const now = Date.now();
        const clients = [...this.clients.values()].map(client => ({
            id: client.id,
            remote: client.remote,
            userAgent: client.userAgent,
            connectedAt: new Date(client.connectedAt).toISOString(),
            lastSeen: new Date(client.lastSeen).toISOString(),
            idleMs: now - client.lastSeen,
            messages: client.messages,
            bytesIn: client.bytesIn,
            bytesOut: client.bytesOut,
            dropped: client.dropped,
            hello: client.hello
        }));

        return {
            total: clients.length,
            uptime: now - this.startedAt,
            clients
        };
    }

    async close() {
        this._stopHeartbeat();
        const sockets = [...this.clients.values()].map(client => client.socket);
        for (const socket of sockets) {
            try {
                socket.close(1001, 'server shutting down');
            } catch (_) {
                socket.terminate();
            }
        }

        const forceTimer = setTimeout(() => {
            for (const socket of sockets) {
                try {
                    socket.terminate();
                } catch (_) {
                    // 已关闭
                }
            }
        }, 500);
        if (forceTimer.unref) forceTimer.unref();

        await new Promise(resolve => this.wss.close(() => resolve()));
        clearTimeout(forceTimer);
        this.clients.clear();
    }
}

module.exports = { WsHub, isTargetedAt };
