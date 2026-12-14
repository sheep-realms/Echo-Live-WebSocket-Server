# WebSocket 协议说明

本服务器与 Echo-Live 1.x 的广播协议保持一致，并额外处理心跳与状态查询。

## 消息格式

客户端发送 UTF-8 文本，内容为 JSON：

```json
{
    "action": "message_data",
    "target": null,
    "from": {
        "name": "Echo-Live Editor [1.9.6]",
        "uuid": "…",
        "type": "server",
        "timestamp": 1700000000000
    },
    "data": {}
}
```

- `action`：动作名称，例如 `hello`、`ping`、`message_data`、`websocket_heartbeat`。
- `target`：投递目标。可以是字符串或字符串数组，支持 `@__server`、`@__ws_server`、`@name`、`uuid` 以及 `-` 前缀排除。
- `from`：发送者信息。`type` 为 `server`、`live`、`history`、`character`、`client` 之一。
- `data`：动作载荷。

## 转发规则

1. 服务器把消息原样转发给**除发送者外**的所有已连接客户端。
2. 客户端会自行根据 `from.uuid` 和 `target` 过滤，服务器不做二次拆包，保持与旧版行为一致。
3. 非 JSON 文本与二进制帧按原样转发，兼容旧客户端。
4. 发往 `@__ws_server` 的 `websocket_heartbeat` 默认只用于保活，不再转发（可通过 `ws.broadcast_heartbeat` 恢复）。
5. 发往 `@__ws_server` 的 `ws_server_status` 会收到一条仅发给请求者的状态回复，不会广播。

## 心跳与连接清理

- 服务器每隔 `ws.heartbeat.interval` 毫秒发送 WebSocket ping。
- 浏览器会自动回复 pong；连续一轮没有 pong 的连接会被断开。
- Echo-Live 自身发送的 `websocket_heartbeat` 会更新客户端的最后活跃时间，并出现在统计中。
- 慢客户端：发送缓冲超过 `ws.backpressure_limit` 时跳过该条消息；超过两倍时断开连接。

## hello 与客户端统计

客户端连接后发送 `hello`，服务器从中登记：

- `from.uuid`、`from.name`、`from.type`；
- `data.hidden`（页面是否休眠）；
- `data.targeted`（是否只接收定向广播）。

这些信息会出现在 `/__ws__/api/clients` 与状态页中，仅用于展示，不参与转发决策。

## 状态查询

```json
{
    "action": "ws_server_status",
    "target": "@__ws_server",
    "from": { "uuid": "my-client", "name": "my-client", "type": "client" },
    "data": {}
}
```

回复：

```json
{
    "action": "ws_server_status",
    "target": "my-client",
    "from": {
        "name": "Echo-Live WebSocket Server",
        "uuid": "@__ws_server",
        "type": "server",
        "timestamp": 1700000000000
    },
    "data": {
        "total": 2,
        "uptime": 12345,
        "clients": []
    }
}
```

该动作是可选扩展，不依赖 Echo-Live 客户端支持。
