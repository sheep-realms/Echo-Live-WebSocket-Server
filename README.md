# Echo-Live WebSocket Server

适用于 [Echo-Live](https://github.com/sheep-realms/Echo-Live) 的 WebSocket 服务器。

它不只是“把消息转发给所有人”：服务器会在提供 Echo-Live 页面时**动态注入 WebSocket 配置**，并让配置编辑器可以把 `config.js` **直接保存到服务器工作目录**，从而让同一局域网内的所有设备共用一份配置，不再需要逐台设备手动修改。

## 功能

- **WebSocket 配置动态注入**：在 `config.js` 末尾注入 `websocket_enable`、`websocket_url`、频道、重连次数等配置，并在 HTML 中注入客户端脚本；经由服务器打开的编辑器、直播页、历史页、角色页会自动连接 WebSocket。
- **配置可通过服务器保存**：配置编辑器里的保存操作会写入服务器工作目录下的 `ws-data/config.js`，随后作为 `/config.js` 提供给所有客户端。文件带有 `.bak` 备份，且只能写入服务器工作目录。
- **跨平台**：Windows、Linux、macOS 均可运行，要求 Node.js 18 或更高版本。
- **更安全的静态服务**：路径穿越防护、符号链接逃逸防护、隐藏文件/敏感文件拦截、目录列表关闭、Range 请求、ETag 与缓存。
- **更可靠的 WebSocket 中心**：心跳保活、死连接清理、慢客户端保护、客户端统计与 `hello` 信息登记。
- **状态页**：访问 `/__ws__/` 查看服务器、注入、配置保存和客户端状态。
- **REST API**：查询状态、保存/删除配置、重新加载服务器配置。
- **配置热加载**：修改 `server_config.json` 后自动生效（端口与监听地址除外）。

## 支持情况

- Echo-Live 1.5.5 及以后版本（已在 Echo-Live 1.9.6 上验证）。
- Node.js 18+。
- 不再限定 Windows。

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 启动服务器，静态目录指向 Echo-Live
node main.js --root ../Echo-Live

# 或者把本程序解压到 Echo-Live 文件夹内，然后直接运行
node main.js
```

打开 `http://127.0.0.1:3000/` 即可进入 Echo-Live 编辑器。服务器启动时会列出本机局域网地址，其他设备使用 `http://<局域网 IP>:3000/` 访问。

> 首次使用时如果系统防火墙询问是否允许 Node.js 联网，请勾选“专用网络”和“公共网络”。

## 注入是怎么工作的

1. 浏览器请求 `/config.js` 时，服务器在文件末尾追加一段注入代码，直接开启 Echo-Live 的 WebSocket 配置：
   - `echolive.broadcast.websocket_enable` / `websocket_url` / `websocket_reconnect_limit` / `channel`
   - `editor.websocket.enable` / `url` / `auto_url` / `reconnect_limit`
2. 浏览器请求 HTML 页面时，服务器在 `</body>` 前插入 `/__ws__/inject.js`，由它负责：
   - 暴露 `window.echoWsServer`（查询状态、客户端、保存配置）；
   - 接管配置编辑器的保存操作，改为写入服务器；
   - 在配置编辑页显示注入角标与保存位置提示。

自动地址默认根据当前请求的 `Host` 推导（`ws://` 或 `wss://` 同源）。如果服务器位于反向代理之后，请设置 `http.trust_proxy`，或直接指定 `injection.url`。

注入只影响通过本服务器访问的页面；直接双击本地 `live.html` 打开（`file://`）不会受到任何影响。

### 关闭注入

```bash
node main.js --no-inject
```

或在 `server_config.json` 中设置：

```json
{
    "injection": {
        "enable": false
    }
}
```

## 通过服务器保存配置

1. 打开 `http://<服务器地址>:3000/settings.html`。
2. 修改配置后，在“导出”标签页点击“保存”或“另存为”。
3. 注入脚本会把内容 `POST` 到服务器，写入工作目录下的 `ws-data/config.js`（可通过 `save.dir` / `save.filename` 修改）。
4. 之后任何设备请求 `/config.js` 都会得到这份保存的配置，并再次叠加 WebSocket 注入。

保存过程是原子的，覆盖前会生成 `config.js.bak`。如果服务器保存失败（例如服务未启动），会自动回退到浏览器原本的保存方式。

删除保存的配置有两种方式：

- 状态页 `/__ws__/` 中的“删除保存的配置”；
- `DELETE /__ws__/api/config`。

出于安全考虑，`save.dir` 必须位于服务器工作目录内；文件名只允许 `.js`、`.mjs`、`.json`，且不能包含路径。

## 状态页与 API

状态页：`http://<服务器地址>:<端口>/__ws__/`

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/__ws__/api/status` | 服务器、注入、保存、客户端概况 |
| `GET` | `/__ws__/api/clients` | 已连接客户端列表 |
| `GET` | `/__ws__/api/config` | 当前服务器配置（隐藏令牌） |
| `GET` | `/__ws__/api/payload` | 当前注入载荷（供客户端脚本使用） |
| `GET` | `/__ws__/api/saved-config` | 已保存配置文件的信息；`?content=1` 返回内容 |
| `POST` | `/__ws__/api/config` | 保存配置，JSON 请求体 `{"content": "...", "filename": "config.js"}` |
| `DELETE` | `/__ws__/api/config` | 删除已保存的配置 |
| `POST` | `/__ws__/api/reload` | 重新读取 `server_config.json` |

设置 `save.token` 后，所有写接口都需要请求头 `Authorization: Bearer <token>`（或 `X-Echo-Ws-Token`）。读取接口保持开放，方便状态页使用。

## 命令行

```text
node main.js [选项]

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
```

环境变量：`ECHO_WS_PORT`、`ECHO_WS_HOST`、`ECHO_WS_ROOT`、`ECHO_WS_CONFIG`、`ECHO_WS_LOG_LEVEL`、`ECHO_WS_SAVE_DIR`、`ECHO_WS_TOKEN`、`ECHO_WS_NO_INJECT=1`、`ECHO_WS_NO_SAVE=1`。

优先级：默认值 < 配置文件 < 环境变量 < 命令行。

## 配置

完整配置说明见 [docs/config.md](docs/config.md)。旧版的 `server_config.json`（只包含 `port` 与 `home_page`）可以直接继续使用，其余配置项会使用默认值。

## 安全提示

- 默认监听 `0.0.0.0`，局域网内任何设备都可以访问。请只在可信网络中使用，或通过 `--host 127.0.0.1` 限制为本机访问。
- 默认没有令牌，局域网内任何人都可以保存配置。需要防护时请设置 `save.token`。
- `server_config.json`、`ws-data`、`.git`、`node_modules` 等路径默认不会被 HTTP 提供。
- 反向代理场景请谨慎开启 `http.trust_proxy`，它会影响注入地址的推导。
- 如需限制哪些页面可以连接 WebSocket，可配置 `ws.allowed_origins`；写接口可配置 `save.token`。
- 状态接口与客户端列表默认对局域网可读（包含连接地址与 User-Agent），请勿在不可信网络中使用。

## 与 1.x 的差异

- 移除未使用的 `express` 依赖，只保留 `ws`。
- `npm start` 不再使用 Windows 专用的 `set` 语法，可直接在任意平台运行。
- 新增注入、配置保存、状态页、API、心跳与统计。
- 修复原版静态服务的路径穿越与目录遍历问题。
- 旧配置文件与 `port` / `home_page` 语义保持兼容。

## 开发与测试

```bash
npm test
```

项目结构：

```text
main.js                 入口
src/config.js           配置加载、校验、覆盖与路径限制
src/app.js              HTTP/WS 生命周期、路由、热加载
src/static.js           静态文件、Range、ETag、注入响应
src/inject.js           注入载荷与 config.js / HTML 改写
src/ws-hub.js           WebSocket 广播、心跳、统计
src/api.js              REST API
src/store.js            配置文件原子写入
client/inject.js        注入到页面的客户端脚本
client/dashboard.html   状态页
test/                   node:test 测试
```

## 许可证

[GPL-3.0-or-later](LICENSE)
