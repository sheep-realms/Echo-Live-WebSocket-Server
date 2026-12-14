'use strict';

const meta = require('./meta');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const os = require('os');

(function() {
    console.log(`==========`);
    console.log(`${meta.name} (Version: ${meta.version})`);
    console.log(`GitHub: ${meta.homepage}`);
    console.log(`==========`);
})();

function getLocalIPAddress() {
    let list = [];
    const interfaces = os.networkInterfaces();
    for (const interfaceName in interfaces) {
        const addresses = interfaces[interfaceName];
        for (const addressInfo of addresses) {
            if (
                addressInfo.family === 'IPv4' && !addressInfo.internal) {
                list.unshift(addressInfo.address);
            }
        }
    }
    return list;
}

const localIPList = getLocalIPAddress();

let config = {
    home_page: './editor.html',
    port: 3000
};

try {
    config = JSON.parse(fs.readFileSync('server_config.json', 'utf8'));
} catch (error) {
    console.error('Error reading server_config.json:', error);
}

const server = http.createServer((req, res) => {
    let filePath = '.' + req.url;
    if (filePath === './') {
        filePath = config.home_page;
    }

    const extname = String(path.extname(filePath)).toLowerCase();
    
    const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.htm': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.mjs': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.map': 'application/json; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
        '.md': 'text/markdown; charset=utf-8',
        '.xml': 'application/xml; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.avif': 'image/avif',
        '.ico': 'image/x-icon',
        '.bmp': 'image/bmp',
        '.wav': 'audio/wav',
        '.ogg': 'audio/ogg',
        '.oga': 'audio/ogg',
        '.opus': 'audio/opus',
        '.mp3': 'audio/mpeg',
        '.m4a': 'audio/mp4',
        '.aac': 'audio/aac',
        '.flac': 'audio/flac',
        '.mp4': 'video/mp4',
        '.webm': 'video/webm',
        '.mkv': 'video/x-matroska',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
        '.otf': 'font/otf',
        '.eot': 'application/vnd.ms-fontobject',
        '.wasm': 'application/wasm'
    };

    const contentType = mimeTypes[extname] || 'application/octet-stream';

    // 读取文件并返回响应
    fs.readFile(filePath, (error, content) => {
        if (error) {
            if (error.code === 'ENOENT') {
                res.writeHead(404, { 'Content-Type': 'text/html' });
                res.end('<h1>404 Not Found</h1>', 'utf-8');
            } else {
                res.writeHead(500);
                res.end('Sorry, there was an error: ' + error.code + '..\n', 'utf-8');
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

server.listen(config.port, () => {
    logOutput(`Server is running at http://127.0.0.1:${config.port}/`, 'success');
    logOutput(`WebSocket server at ws://127.0.0.1:${config.port}/`, 'success');
    if (localIPList.length > 0) {
        logOutput('Your LAN IP may be:');
        localIPList.forEach(e => {
            logOutput(e);
        });
    }
});

const wss = new WebSocket.Server({ server });
const clients = new Set();

wss.on('connection', (ws) => {
    logOutput('New client connect', 'success');
    clients.add(ws);

    ws.on('message', (message) => {
        let messageString;
        let messageJSON;
        if (Buffer.isBuffer(message)) {
            messageString = message.toString();
        } else if (typeof message === 'string') {
            messageString = message;
        } else {
            try {
                messageString = JSON.stringify(message);
            } catch (error) {
                logOutput('Message type error', 'error');
            }
        }

        try {
            messageJSON = JSON.parse(messageString);
        } catch (_) {}

        if (messageJSON?.target !== '@__ws_server') {
            logOutput(`\x1b[33m[>>]\x1b[0m ${messageString}`);
        } else {
            logOutput(`\x1b[33m[>-]\x1b[0m ${messageString}`);
        }

        clients.forEach(client => {
            if (
                client !== ws
                && client.readyState === WebSocket.OPEN
                && messageJSON?.target !== '@__ws_server'
            ) {
                client.send(messageString);
            }
        });
    });

    ws.on('close', () => {
        logOutput('Client disconnected', 'warn');
        clients.delete(ws);
    });
});

function formatDateToObject(value = undefined) {
    let date = value != undefined ? new Date(value) : new Date();
    const padZero = (num, pad = 2) => num.toString().padStart(pad, '0');

    const y = date.getFullYear();
    const M = date.getMonth() + 1;
    const d = date.getDate();
    const h = date.getHours();
    const m = date.getMinutes();
    const s = date.getSeconds();
    const ms = date.getMilliseconds();
    const utcz = date.getTimezoneOffset() / 60
    const utc = utcz < 0 ? utcz * -1 : utcz * 1
    const h12 = (h % 12) || 12;
    let utcs = '';
    if (utc != 0) {
        utcs = ( utc > 0 ? '+' : '-' ) + utc
    }

    return {
        y: y,
        M: M,
        d: d,
        h: h,
        h12: h12,
        m: m,
        s: s,
        ms: ms,
        MM: padZero(M),
        dd: padZero(d),
        hh: padZero(h),
        hh12: padZero(h12),
        mm: padZero(m),
        ss: padZero(s),
        mms: padZero(ms, 3),
        utc: utc,
        utcs: utcs,
        isAM: h < 12,
        isPM: h >= 12,
        AMorPM: h < 12 ? 'am' : 'pm'
    };
}

function logOutput(message, type = 'info') {
    const colorDB = {
        'info': '%s',
        'success': '\x1b[32m%s\x1b[0m',
        'warn': '\x1b[33m%s\x1b[0m',
        'error': '\x1b[31m%s\x1b[0m'
    }

    let color = colorDB[type] || colorDB.info;

    const time = formatDateToObject();

    console.log(color, `[${time.y}-${time.MM}-${time.dd} ${time.hh}:${time.mm}:${time.ss}] ${message}`);
}