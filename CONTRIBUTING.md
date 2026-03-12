# 贡献指南

感谢你对 openclaw-channel-oleap 的关注！本文档包含项目的内部架构、协议细节和开发指引。

## 开发

### 安装依赖

```bash
pnpm install
```

### 类型检查

```bash
pnpm type-check
```

### 运行测试

```bash
pnpm test
```

### 测试覆盖率

```bash
pnpm test:coverage
```

## 项目结构

```
openclaw-channel-oleap/
├── index.ts                    # 插件入口，注册频道
├── openclaw.plugin.json        # OpenClaw 插件清单
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── channel.ts              # 频道插件核心定义（ChannelPlugin 接口实现）
│   ├── types.ts                # TypeScript 类型定义
│   ├── config.ts               # 配置解析与多账户合并
│   ├── config-schema.ts        # Zod 配置校验 Schema
│   ├── runtime.ts              # OpenClaw Runtime API 绑定
│   ├── auth.ts                 # URL 和 Header 构建
│   ├── utils.ts                # 工具函数（日志脱敏、重试、时间戳）
│   ├── dedup.ts                # 消息去重（TTL Map）
│   ├── connection-manager.ts   # WebSocket 连接 + 指数退避重连 + 轮询
│   ├── inbound-handler.ts      # 入站消息处理管线
│   ├── send-service.ts         # 出站消息发送（WS/HTTP）
│   └── onboarding.ts           # 交互式配置向导
└── tests/
    └── unit/
        ├── config.test.ts
        ├── auth.test.ts
        └── dedup.test.ts
```

## 架构说明

### 消息流

```
Oleap Server
    │
    ▼
ConnectionManager (WebSocket / Polling)
    │
    ▼
channel.ts (去重 + in-flight 检查)
    │
    ▼
inbound-handler.ts
    ├── 路由解析 (runtime.channel.routing)
    ├── 消息格式化 (formatInboundEnvelope)
    ├── 会话记录 (recordInboundSession)
    └── 分发回复 (dispatchReplyWithBufferedBlockDispatcher)
           │
           ▼
       send-service.ts → ConnectionManager → Oleap Server
```

### 连接生命周期

```
DISCONNECTED → CONNECTING → CONNECTED
       ↑            ↑            │
       │            │            ▼ (断连检测)
       │            │   handleRuntimeDisconnection()
       │            │            │
       │            └── (重连) ──┘
       │
    FAILED ← (超过最大重试次数或最大重连周期数)
```

## WebSocket 协议

插件与后端之间使用自定义的 JSON WebSocket 协议通信。

### 连接建立

```
wss://{host}/ws/channel?userId={userId}&token={token}
```

### 消息格式

#### 服务端 → 插件：入站消息

```json
{
  "type": "message",
  "msgId": "unique-msg-id",
  "conversationId": "conv-123",
  "conversationType": "direct",
  "conversationTitle": "群名称",
  "senderId": "user-456",
  "senderName": "张三",
  "content": "你好",
  "timestamp": 1709884800000
}
```

- `conversationType`: `"direct"`（私聊）或 `"group"`（群聊）
- `conversationTitle`: 仅群聊时有值
- `timestamp`: Unix 毫秒时间戳

#### 服务端 → 插件：心跳

```json
{ "type": "ping" }
```

#### 插件 → 服务端：心跳回复

```json
{ "type": "pong" }
```

#### 插件 → 服务端：发送消息

```json
{
  "type": "send",
  "requestId": "req-uuid",
  "conversationId": "conv-123",
  "content": "回复内容"
}
```

#### 服务端 → 插件：发送确认

```json
{
  "type": "send_ack",
  "requestId": "req-uuid",
  "msgId": "new-msg-id",
  "ok": true,
  "error": "错误信息（如有）"
}
```

### HTTP 轮询 API

当 WebSocket 不可用时，使用 HTTP 轮询作为备选：

| 方法 | 端点 | 说明 |
|------|------|------|
| `GET` | `/api/channel/messages?userId={userId}&since={timestamp}` | 拉取新消息 |
| `POST` | `/api/channel/send` | 发送消息（body: `{ conversationId, content }`）|
| `GET` | `/api/channel/health` | 健康检查 / Token 验证 |

所有 HTTP 请求需携带请求头：`Authorization: Bearer {token}`

#### GET /api/channel/messages 响应格式

```json
{
  "messages": [
    {
      "type": "message",
      "msgId": "msg-001",
      "conversationId": "conv-123",
      "conversationType": "direct",
      "senderId": "user-456",
      "senderName": "张三",
      "content": "你好",
      "timestamp": 1709884800000
    }
  ]
}
```

#### POST /api/channel/send 请求/响应格式

请求：
```json
{
  "conversationId": "conv-123",
  "content": "回复内容"
}
```

响应：
```json
{
  "type": "send_ack",
  "requestId": "req-uuid",
  "msgId": "new-msg-id",
  "ok": true
}
```
