# 服务器配置说明

配置文件默认为工作目录下的 `server_config.json`，也可以使用 `--config` 或 `ECHO_WS_CONFIG` 指定。修改后服务器会自动重新加载；`port` 与 `host` 的修改需要重启。

## 顶层

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `root` | string | `"."` | 静态文件根目录，相对于工作目录。例如 `"../Echo-Live"` |
| `host` | string | `"0.0.0.0"` | 监听地址 |
| `port` | number | `3000` | 监听端口，`0` 表示随机端口 |
| `home_page` | string | `"./editor.html"` | 访问 `/` 时返回的文件 |

## ws

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `ws.enable` | boolean | `true` | 是否启用 WebSocket 服务；关闭后只提供 HTTP |
| `ws.path` | string | `"/"` | WebSocket 路径，需与客户端连接地址一致 |
| `ws.channel` | string | `"sheep-realms:echolive"` | 注入到 Echo-Live 的广播频道名称 |
| `ws.max_payload` | number | `16777216` | 单条消息上限（字节），修改后需重启 |
| `ws.per_message_deflate` | boolean | `false` | 是否启用 WebSocket 压缩 |
| `ws.allowed_origins` | string[] | `[]` | 允许的 WebSocket `Origin` 列表，支持 `*` 后缀通配；空数组表示不限制 |
| `ws.broadcast_heartbeat` | boolean | `false` | 是否转发心跳消息（默认由服务器吸收） |
| `ws.backpressure_limit` | number | `16777216` | 客户端发送积压上限；超过后跳过或断开 |
| `ws.heartbeat.interval` | number | `30000` | 服务器 ping 间隔（毫秒） |
| `ws.heartbeat.timeout` | number | `90000` | 心跳超时参考值（毫秒），不能小于 interval |

## injection

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `injection.enable` | boolean | `true` | 注入总开关 |
| `injection.ws_config` | boolean | `true` | 是否向 `config.js` 注入 WebSocket 配置 |
| `injection.save_config` | boolean | `true` | 是否接管配置编辑器的保存操作 |
| `injection.auto_url` | boolean | `true` | 根据请求的 Host 自动推导 WebSocket 地址 |
| `injection.url` | string | `""` | 强制指定的 WebSocket 地址，非空时优先于自动推导 |
| `injection.reconnect_limit` | number | `10` | 注入到 Echo-Live 的重连次数 |
| `injection.pages` | string[] | `[]` | 只对这些页面注入客户端脚本，支持 `*` 通配符；空数组表示所有 HTML |
| `injection.exclude` | string[] | `[]` | 不注入的页面，支持 `*` 通配符 |
| `injection.banner` | boolean | `true` | 是否在配置编辑页显示注入角标与保存位置提示 |

`injection.pages` 与 `injection.exclude` 匹配的是相对于静态根目录的路径，例如 `editor.html`、`pages/*.html`。

如果只允许本服务器提供的页面连接 WebSocket，可以设置：

```json
{
    "ws": {
        "allowed_origins": ["http://example.lan:3000", "https://live.example.com"]
    }
}
```

启用后，来自其他来源的浏览器连接会被拒绝；没有 `Origin` 请求头的原生客户端也会被拒绝，请按需配置。

## save

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `save.enable` | boolean | `true` | 是否允许通过服务器保存配置 |
| `save.dir` | string | `"ws-data"` | 保存目录，必须位于工作目录内 |
| `save.filename` | string | `"config.js"` | 保存的文件名，只允许 `.js` / `.mjs` / `.json` |
| `save.max_bytes` | number | `524288` | 单次保存的内容上限（字节） |
| `save.serve_saved_config` | boolean | `true` | 保存后是否将其作为 `/config.js` 提供 |
| `save.token` | string | `""` | 写接口令牌；非空时要求请求头认证 |

## http

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `http.cache_max_age` | number | `3600` | 静态资源缓存秒数（注入响应始终 `no-cache`） |
| `http.index_files` | string[] | `["index.html"]` | 目录请求尝试的索引文件 |
| `http.deny` | string[] | 见下 | 禁止访问的路径名；内置值始终生效 |
| `http.trust_proxy` | boolean | `false` | 是否信任 `X-Forwarded-Host` / `X-Forwarded-Proto` |
| `http.cors` | boolean | `false` | 是否为 API 启用跨域响应头 |

内置禁止访问的路径名：`.git`、`.env`、`node_modules`、`ws-data`、`server_config.json`。任何以 `.` 开头的路径段也会被拒绝。

## log

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `log.level` | string | `"info"` | `debug` / `info` / `warn` / `error` |
| `log.color` | boolean | `true` | 是否在终端使用颜色（重定向到文件时自动关闭） |
| `log.time` | boolean | `true` | 是否输出时间戳 |

## 示例

### 从其他目录提供 Echo-Live

```json
{
    "root": "../Echo-Live",
    "port": 3000
}
```

### 反向代理

```json
{
    "host": "127.0.0.1",
    "http": {
        "trust_proxy": true
    }
}
```

或者显式指定地址：

```json
{
    "injection": {
        "auto_url": false,
        "url": "wss://live.example.com/ws"
    }
}
```

### 保护配置保存接口

```json
{
    "save": {
        "token": "请替换为足够长的随机字符串"
    }
}
```

### 自定义页面范围

只对编辑器和直播页注入：

```json
{
    "injection": {
        "pages": ["editor.html", "live.html"]
    }
}
```
