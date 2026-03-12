<div align="center">

# OpenClaw Channel — Oleap

**将 AI 助手接入 Oleap 企业通讯平台，支持 WebSocket 和 HTTP 轮询双模式。**

[![npm](https://img.shields.io/npm/v/@oleap/openclaw-channel-oleap)](https://www.npmjs.com/package/@oleap/openclaw-channel-oleap)
[![License](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-OpenClaw-orange)](https://github.com/openclaw/openclaw)
[![Node.js](https://img.shields.io/badge/Node.js->=18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

</div>

---

[OpenClaw](https://github.com/openclaw/openclaw) 的 Oleap 频道插件，支持通过 WebSocket（默认）或 HTTP 轮询模式接入 Oleap 平台，实现 AI 助手与 Oleap App 用户之间的实时文本消息收发。

## 功能特性

- **双模式连接** — WebSocket 长连接（默认）和 HTTP 轮询两种传输模式
- **健壮重连** — 指数退避 + 随机抖动的自动重连机制，支持最大重试次数和周期限制
- **消息去重** — 基于 msgId 的 60 秒 TTL 去重窗口，防止重复处理
- **交互式配置** — Onboarding 向导引导用户从 App 复制粘贴凭证
- **心跳与健康检测** — 自动响应服务端 ping/pong，周期性检测 WebSocket 连接状态，发现静默断连后自动重连

## 快速开始

### 1. 安装插件

```bash
# 安装最新版本
openclaw plugins install @oleap/openclaw-channel-oleap@latest

# 启动 / 重启
openclaw gateway restart
```

### 2. 获取 User ID

1. 打开 **Oleap App**，点击底部导航栏的 **「我的」**
2. 页面顶部会显示你的 User ID / User Name
3. 点击右侧的 **复制按钮** 即可复制

### 3. 配置凭证

运行 OpenClaw 的交互式配置向导：

```bash
openclaw setup
```

向导会引导你输入：

1. **Server host** — test.huangliai.com（回车使用默认测试服务器地址即可，生产环境请联系管理员获取）
2. **User ID** — 上一步从 Oleap App 复制的 ID
3. **Token** — test-token (回车使用默认测试令牌即可，生产环境请联系管理员获取)
4. **Transport** — 选择 WebSocket 或 HTTP 轮询

也可以直接编辑 `openclaw.yaml`：

```yaml
channels:
  openclaw-channel-oleap:
    host: "test.huangliai.com"
    userId: "your-user-id"
    token: "test-token"
    transport: "ws"          # "ws" | "polling"
    secure: true             # 使用 wss/https
```

### 4. 启动

```bash
openclaw start
```

## 配置参考

### 基础配置

| 字段 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `host` | string | 是 | — | 服务端地址 |
| `userId` | string | 是 | — | 从 Oleap App 复制的用户 ID |
| `token` | string | 是 | — | 由管理员提供的认证令牌 |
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
| `debug` | boolean | `false` | 启用调试日志 |

## 开发与贡献

详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## License

MIT
