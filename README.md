# openclaw-channel-oleap

Oleap 企业通讯平台的 [OpenClaw](https://github.com/anthropics/openclaw) 频道插件。

支持通过 WebSocket（默认）或 HTTP 轮询模式接入 Oleap 平台，实现 AI 助手与 Oleap App 用户之间的实时文本消息收发。

## 功能特性

- **双模式连接** — WebSocket 长连接（默认）和 HTTP 轮询两种传输模式
- **健壮重连** — 指数退避 + 随机抖动的自动重连机制，支持最大重试次数和周期限制
- **消息去重** — 基于 msgId 的 60 秒 TTL 去重窗口，防止重复处理
- **多账户支持** — 频道级默认配置 + 账户级覆盖，适合多环境部署
- **访问控制** — 私聊和群聊分别支持 `open` / `allowlist` 策略
- **交互式配置** — Onboarding 向导引导用户从 App 复制粘贴凭证
- **心跳检测** — 自动响应服务端 ping/pong，检测静默断连

## 快速开始

### 1. 安装插件

```bash
# 在 OpenClaw 项目中安装
openclaw plugin add ./path/to/openclaw-channel-oleap
```

或通过 `openclaw.yaml` 配置：

```yaml
plugins:
  - path: ./plugins/openclaw-channel-oleap
```

### 2. 配置凭证

运行 OpenClaw 的交互式配置向导：

```bash
openclaw setup
```

向导会引导你输入：

1. **Server host** — 服务端地址（如 `oleap.example.com`）
2. **User ID** — 从 Oleap App 复制
3. **Token** — 从 Oleap App 复制
4. **Transport** — 选择 WebSocket 或 HTTP 轮询
5. **Security policies** — 配置访问控制策略

也可以直接编辑 `openclaw.yaml`：

```yaml
channels:
  oleap:
    host: "oleap.example.com"
    userId: "your-user-id"
    token: "your-token"
    transport: "ws"          # "ws" | "polling"
    secure: true             # 使用 wss/https
    dmPolicy: "open"         # "open" | "allowlist"
    groupPolicy: "open"      # "open" | "allowlist"
```

### 3. 启动

```bash
openclaw start
```

## 配置参考

### 基础配置

| 字段 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `host` | string | 是 | — | 服务端地址 |
| `userId` | string | 是 | — | 从 Oleap App 复制的用户 ID |
| `token` | string | 是 | — | 从 Oleap App 复制的认证令牌 |
| `name` | string | 否 | — | 账户显示名称 |
| `enabled` | boolean | 否 | `true` | 是否启用 |

### 传输配置

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `transport` | `"ws"` \| `"polling"` | `"ws"` | 传输模式 |
| `pollingIntervalMs` | number | `3000` | 轮询间隔（仅 polling 模式） |
| `secure` | boolean | `true` | 使用安全连接（wss/https） |

### 连接管理

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `maxConnectionAttempts` | number | `10` | 最大连接尝试次数 |
| `initialReconnectDelay` | number | `1000` | 初始重连延迟（ms） |
| `maxReconnectDelay` | number | `60000` | 最大重连延迟（ms） |
| `reconnectJitter` | number | `0.3` | 重连延迟抖动因子（0-1） |
| `maxReconnectCycles` | number | `10` | 最大运行时重连周期数 |

### 安全策略

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `dmPolicy` | `"open"` \| `"allowlist"` | `"open"` | 私聊消息策略 |
| `groupPolicy` | `"open"` \| `"allowlist"` | `"open"` | 群聊消息策略 |
| `allowFrom` | string[] | `[]` | 允许的用户/群 ID 列表 |
| `debug` | boolean | `false` | 启用调试日志 |

### 多账户配置

```yaml
channels:
  oleap:
    # 频道级默认配置
    host: "oleap.example.com"
    secure: true
    dmPolicy: "open"

    # 账户级覆盖
    accounts:
      production:
        userId: "prod-user-id"
        token: "prod-token"
      staging:
        host: "staging.oleap.example.com"
        userId: "staging-user-id"
        token: "staging-token"
        secure: false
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
    ├── 权限检查 (dmPolicy / groupPolicy)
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
       ↑                        │
       │                        ▼ (断连检测)
    FAILED ←─── handleRuntimeDisconnection()
       │                        │
       └── (重连周期未耗尽) ──→ CONNECTING
```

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

## 后端实现指南

后端需要实现以下组件来配合此插件工作：

### 1. WebSocket 端点

- 路径：`/ws/channel`
- 查询参数：`userId`, `token`
- 验证 token 有效性后建立 WebSocket 连接
- 将目标用户的消息通过 WebSocket 推送给插件
- 定期发送 `ping` 消息保持心跳（建议 30 秒间隔）

### 2. HTTP API 端点

- `GET /api/channel/messages` — 返回 `since` 时间戳之后的新消息
- `POST /api/channel/send` — 接收消息并投递到目标会话
- `GET /api/channel/health` — 验证 token 并返回服务状态

### 3. 认证

- 在 Oleap App 中提供「开发者/频道集成」页面
- 生成 `userId` + `token` 供用户复制
- 所有 API 请求通过 `Authorization: Bearer {token}` 验证

## License

MIT
