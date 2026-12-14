'use strict';

const os = require('node:os');

function localIPv4() {
    const list = [];
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const info of interfaces[name] || []) {
            if (info.family !== 'IPv4' && info.family !== 4) continue;
            if (info.internal) continue;
            if (info.address.startsWith('169.254.')) continue;
            if (!list.includes(info.address)) list.push(info.address);
        }
    }
    return list;
}

/**
 * 返回可以写进控制台/状态接口的主机名列表。
 */
function publicHosts(host, port) {
    if (host && host !== '0.0.0.0' && host !== '::') {
        return [formatHost(host)];
    }
    const hosts = ['127.0.0.1', ...localIPv4()];
    return [...new Set(hosts)];
}

function formatHost(host) {
    if (host.includes(':') && !host.startsWith('[')) return `[${host}]`;
    return host;
}

function urls(host, port, protocol) {
    return publicHosts(host, port).map(item => `${protocol}://${item}:${port}/`);
}

/**
 * 根据 Host 请求头推导当前请求可用的 WebSocket 地址。
 */
function websocketUrlForRequest(req, options = {}) {
    const trustProxy = Boolean(options.trustProxy);
    const forwardedProto = trustProxy ? headerValue(req, 'x-forwarded-proto') : '';
    const forwardedHost = trustProxy ? headerValue(req, 'x-forwarded-host') : '';
    const encrypted = Boolean(req.socket && req.socket.encrypted);
    const protocol = forwardedProto
        ? forwardedProto.split(',')[0].trim()
        : encrypted ? 'https' : 'http';
    let host = forwardedHost ? forwardedHost.split(',')[0].trim() : String(req.headers.host || '');

    if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) host = '';
    if (!host) host = `127.0.0.1:${options.port || 3000}`;

    return `${protocol === 'https' ? 'wss' : 'ws'}://${host}`;
}

function headerValue(req, name) {
    const value = req.headers[name];
    if (Array.isArray(value)) return value[0] || '';
    return value || '';
}

module.exports = {
    formatHost,
    headerValue,
    localIPv4,
    publicHosts,
    urls,
    websocketUrlForRequest
};
