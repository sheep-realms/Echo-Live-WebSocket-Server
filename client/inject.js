/* Echo-Live WebSocket Server | 客户端注入脚本 */
;(function () {
    'use strict';

    if (window.__ECHO_WS_INJECTED__) return;
    window.__ECHO_WS_INJECTED__ = true;

    var API = '/__ws__/api';
    var payload = window.__ECHO_LIVE_WS__ || null;
    var patched = false;
    var patchTimer = null;
    var startedAt = Date.now();
    var stylesReady = false;

    function ready(callback) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', callback, { once: true });
        } else {
            callback();
        }
    }

    function request(path, options) {
        return fetch(API + path, options || {}).then(function (response) {
            return response.json().catch(function () {
                return {};
            }).then(function (body) {
                if (!response.ok || body.ok === false) {
                    var message = body && body.error && body.error.message;
                    throw new Error(message || ('HTTP ' + response.status));
                }
                return body;
            });
        });
    }

    function ensureStyles() {
        if (stylesReady) return;
        stylesReady = true;
        var style = document.createElement('style');
        style.textContent = [
            '.echo-ws-toast{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483000;',
            'max-width:min(560px,86vw);padding:10px 16px;border-radius:8px;font:14px/1.5 system-ui,sans-serif;',
            'color:#fff;background:rgba(32,36,44,.94);box-shadow:0 6px 24px rgba(0,0,0,.35);',
            'transition:opacity .25s ease,transform .25s ease;word-break:break-word}',
            '.echo-ws-toast.is-hide{opacity:0;transform:translateX(-50%) translateY(-8px)}',
            '.echo-ws-toast.is-success{background:rgba(35,120,70,.95)}',
            '.echo-ws-toast.is-error{background:rgba(150,45,45,.95)}',
            '.echo-ws-badge{position:fixed;right:12px;bottom:12px;z-index:2147482999;display:inline-flex;',
            'align-items:center;gap:6px;padding:4px 10px;border-radius:999px;text-decoration:none;',
            'font:12px/1.4 system-ui,sans-serif;color:#fff;background:rgba(20,22,26,.62);',
            'border:1px solid rgba(255,255,255,.16);opacity:.72}',
            '.echo-ws-badge:hover{opacity:1}',
            '.echo-ws-badge::before{content:"";width:6px;height:6px;border-radius:50%;background:#45d483}'
        ].join('');
        (document.head || document.documentElement).appendChild(style);
    }

    function toast(message, type) {
        ensureStyles();
        var el = document.createElement('div');
        el.className = 'echo-ws-toast' + (type ? ' is-' + type : '');
        el.textContent = message;
        document.body.appendChild(el);
        setTimeout(function () {
            el.classList.add('is-hide');
            setTimeout(function () {
                el.remove();
            }, 300);
        }, type === 'error' ? 6000 : 3500);
    }

    function saveConfig(content, filename) {
        return request('/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: content, filename: filename })
        });
    }

    function patchConfigExport() {
        if (patched) return true;
        if (typeof window.configExport !== 'function') return false;

        var original = window.configExport;
        var wrapper = function (fileName, saveAs) {
            var output = document.getElementById('edit-config-output');
            var content = output && output.value;
            if (!content || !payload || !payload.save || !payload.save.enabled) {
                return original.apply(this, arguments);
            }

            var targetName = fileName || payload.save.filename || 'config.js';
            var pending = saveConfig(content, targetName);

            var handled = pending.then(function (result) {
                toast('配置已保存到服务器：' + result.path, 'success');
                if (typeof window.outputTabUnsavePoint === 'function') {
                    window.outputTabUnsavePoint(false);
                }
            }).catch(function (error) {
                toast('服务器保存失败：' + error.message + '，已改用浏览器保存', 'error');
                try {
                    original.call(window, fileName, saveAs);
                } catch (ignored) {
                    // 浏览器保存也不可用时保持静默，错误已通过提示展示。
                }
            });

            return handled;
        };

        wrapper.__echoWsPatched = true;
        window.configExport = wrapper;
        patched = true;
        return true;
    }

    function watchConfigExport() {
        if (patched) return;
        if (!document.getElementById('edit-config-output')) return;

        patchConfigExport();
        if (patched) return;

        // settings.js 由 Echo-Live 的资源加载器异步载入，轮询等待其定义 configExport。
        patchTimer = setInterval(function () {
            if (patched || Date.now() - startedAt > 60000) {
                clearInterval(patchTimer);
                patchTimer = null;
                return;
            }
            patchConfigExport();
        }, 100);
    }

    function addBadge() {
        if (document.querySelector('.echo-ws-badge')) return;
        ensureStyles();
        var link = document.createElement('a');
        link.className = 'echo-ws-badge';
        link.href = '/__ws__/';
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = 'Echo WS';
        link.title = 'Echo-Live WebSocket Server 已注入配置，点击查看状态';
        document.body.appendChild(link);
    }

    function addSaveNote() {
        if (!payload || !payload.save || !payload.save.enabled) return;
        var label = document.querySelector('label[for="edit-config-output"]');
        if (!label || document.querySelector('.echo-ws-note')) return;

        var note = document.createElement('p');
        note.className = 'echo-ws-note';
        note.textContent = '保存配置时将写入 WebSocket 服务器：' +
            (payload.save.directory === '.' ? '' : payload.save.directory + '/') +
            payload.save.filename;
        note.style.cssText = 'margin:6px 0 0;font-size:12px;line-height:1.5;opacity:.66;';
        label.insertAdjacentElement('afterend', note);
    }

    function bootstrap(config) {
        payload = config;
        window.__ECHO_LIVE_WS__ = config;

        window.echoWsServer = {
            payload: config,
            status: function () {
                return request('/status');
            },
            clients: function () {
                return request('/clients');
            },
            saveConfig: saveConfig,
            reload: function () {
                return request('/reload', { method: 'POST' });
            }
        };

        ready(function () {
            watchConfigExport();
            // 只在配置编辑页显示角标，避免出现在直播画面里。
            if (config.injection && config.injection.banner && document.getElementById('edit-config-output')) {
                addBadge();
                addSaveNote();
            }
        });

        console.info(
            '[Echo WS] 已注入 WebSocket 配置：' + (config.ws && config.ws.url ? config.ws.url : '(未知)') +
            (config.save && config.save.enabled ? '，配置可保存到服务器' : '')
        );
    }

    if (payload) {
        bootstrap(payload);
    } else {
        request('/payload').then(bootstrap).catch(function (error) {
            console.warn('[Echo WS] 无法获取注入配置：' + error.message);
        });
    }
})();
