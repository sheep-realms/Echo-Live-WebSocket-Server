'use strict';

const path = require('node:path');

const TYPES = {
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
    '.wasm': 'application/wasm',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip',
    '.gz': 'application/gzip'
};

const TEXT_EXTENSIONS = new Set([
    '.html', '.htm', '.js', '.mjs', '.css', '.json', '.map',
    '.txt', '.md', '.xml', '.svg'
]);

function contentType(filePath) {
    return TYPES[path.extname(String(filePath)).toLowerCase()] || 'application/octet-stream';
}

function isTextFile(filePath) {
    return TEXT_EXTENSIONS.has(path.extname(String(filePath)).toLowerCase());
}

function isHtmlFile(filePath) {
    const ext = path.extname(String(filePath)).toLowerCase();
    return ext === '.html' || ext === '.htm';
}

module.exports = { TYPES, contentType, isHtmlFile, isTextFile };
