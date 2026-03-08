/**
 * Type definitions for Oleap Channel Plugin
 */

import type {
  OpenClawConfig,
  OpenClawPluginApi,
  ChannelLogSink as SDKChannelLogSink,
  ChannelAccountSnapshot as SDKChannelAccountSnapshot,
  ChannelGatewayContext as SDKChannelGatewayContext,
  ChannelPlugin as SDKChannelPlugin,
} from "openclaw/plugin-sdk";
import { mergeAccountWithDefaults } from "./config";

export interface OleapPluginModule {
  id: string;
  name: string;
  description?: string;
  configSchema?: unknown;
  register?: (api: OpenClawPluginApi) => void | Promise<void>;
}

/**
 * Oleap account configuration
 */
export interface OleapConfig extends OpenClawConfig {
  host: string;
  userId: string;
  token: string;
  name?: string;
  enabled?: boolean;
  transport?: "ws" | "polling";
  pollingIntervalMs?: number;
  secure?: boolean;
  dmPolicy?: "open" | "allowlist";
  groupPolicy?: "open" | "allowlist";
  allowFrom?: string[];
  debug?: boolean;
  accounts?: Record<string, OleapConfig>;
  // Connection robustness
  maxConnectionAttempts?: number;
  initialReconnectDelay?: number;
  maxReconnectDelay?: number;
  reconnectJitter?: number;
  maxReconnectCycles?: number;
}

/**
 * Multi-account Oleap configuration wrapper
 */
export interface OleapChannelConfig {
  enabled?: boolean;
  host: string;
  userId: string;
  token: string;
  name?: string;
  transport?: "ws" | "polling";
  pollingIntervalMs?: number;
  secure?: boolean;
  dmPolicy?: "open" | "allowlist";
  groupPolicy?: "open" | "allowlist";
  allowFrom?: string[];
  debug?: boolean;
  accounts?: Record<string, OleapConfig>;
  maxConnectionAttempts?: number;
  initialReconnectDelay?: number;
  maxReconnectDelay?: number;
  reconnectJitter?: number;
  maxReconnectCycles?: number;
}

/**
 * WebSocket inbound message from server
 */
export interface OleapInboundMessage {
  type: "message";
  msgId: string;
  conversationId: string;
  conversationType: "direct" | "group";
  conversationTitle?: string;
  senderId: string;
  senderName: string;
  content: string;
  timestamp: number;
}

/**
 * WebSocket outbound send message
 */
export interface OleapSendMessage {
  type: "send";
  requestId: string;
  conversationId: string;
  content: string;
}

/**
 * WebSocket send acknowledgment from server
 */
export interface OleapSendAck {
  type: "send_ack";
  requestId: string;
  msgId: string;
  ok: boolean;
  error?: string;
}

/**
 * WebSocket ping from server
 */
export interface OleapPing {
  type: "ping";
}

/**
 * WebSocket pong response
 */
export interface OleapPong {
  type: "pong";
}

/**
 * Union type for all WebSocket messages
 */
export type OleapWsMessage =
  | OleapInboundMessage
  | OleapSendAck
  | OleapPing;

/**
 * Connection state enum
 */
export enum ConnectionState {
  DISCONNECTED = "DISCONNECTED",
  CONNECTING = "CONNECTING",
  CONNECTED = "CONNECTED",
  DISCONNECTING = "DISCONNECTING",
  FAILED = "FAILED",
}

/**
 * Connection manager configuration
 */
export interface ConnectionManagerConfig {
  maxAttempts: number;
  initialDelay: number;
  maxDelay: number;
  jitter: number;
  maxReconnectCycles?: number;
  onStateChange?: (state: ConnectionState, error?: string) => void;
}

/**
 * Connection attempt result
 */
export interface ConnectionAttemptResult {
  success: boolean;
  attempt: number;
  error?: Error;
  nextDelay?: number;
}

/**
 * Message handler parameters
 */
export interface HandleOleapMessageParams {
  cfg: OpenClawConfig;
  accountId: string;
  data: OleapInboundMessage;
  log?: any;
  oleapConfig: OleapConfig;
  sendFn: (conversationId: string, text: string) => Promise<{ ok: boolean; msgId?: string; error?: string }>;
}

/**
 * Resolved account
 */
export interface ResolvedAccount {
  accountId: string;
  config: OleapConfig;
  enabled: boolean;
  configured?: boolean;
  name?: string | null;
}

/**
 * Gateway start context
 */
export type GatewayStartContext = SDKChannelGatewayContext<ResolvedAccount>;

/**
 * Gateway stop result
 */
export interface GatewayStopResult {
  stop: () => void;
}

/**
 * Oleap channel plugin definition
 */
export type OleapChannelPlugin = SDKChannelPlugin<ResolvedAccount & { configured: boolean }>;

/**
 * Channel log sink
 */
export type ChannelLogSink = SDKChannelLogSink;

/**
 * Channel account snapshot
 */
export type ChannelAccountSnapshot = SDKChannelAccountSnapshot;

// ============ Onboarding Helper Functions ============

const DEFAULT_ACCOUNT_ID = "default";

/**
 * List all Oleap account IDs from config
 */
export function listOleapAccountIds(cfg: OpenClawConfig): string[] {
  const oleap = cfg.channels?.oleap as OleapChannelConfig | undefined;
  if (!oleap) {
    return [];
  }

  const accountIds: string[] = [];

  if (oleap.host || oleap.userId || oleap.token) {
    accountIds.push(DEFAULT_ACCOUNT_ID);
  }

  if (oleap.accounts) {
    accountIds.push(...Object.keys(oleap.accounts));
  }

  return accountIds;
}

/**
 * Resolved Oleap account with configuration status
 */
export interface ResolvedOleapAccount extends OleapConfig {
  accountId: string;
  configured: boolean;
}

/**
 * Resolve a specific Oleap account configuration
 */
export function resolveOleapAccount(
  cfg: OpenClawConfig,
  accountId?: string | null,
): ResolvedOleapAccount {
  const id = accountId || DEFAULT_ACCOUNT_ID;
  const oleap = cfg.channels?.oleap as OleapChannelConfig | undefined;

  if (id === DEFAULT_ACCOUNT_ID) {
    const config: OleapConfig = {
      host: oleap?.host ?? "",
      userId: oleap?.userId ?? "",
      token: oleap?.token ?? "",
      name: oleap?.name,
      enabled: oleap?.enabled,
      transport: oleap?.transport,
      pollingIntervalMs: oleap?.pollingIntervalMs,
      secure: oleap?.secure,
      dmPolicy: oleap?.dmPolicy,
      groupPolicy: oleap?.groupPolicy,
      allowFrom: oleap?.allowFrom,
      debug: oleap?.debug,
      accounts: oleap?.accounts,
      maxConnectionAttempts: oleap?.maxConnectionAttempts,
      initialReconnectDelay: oleap?.initialReconnectDelay,
      maxReconnectDelay: oleap?.maxReconnectDelay,
      reconnectJitter: oleap?.reconnectJitter,
      maxReconnectCycles: oleap?.maxReconnectCycles,
    };
    return {
      ...config,
      accountId: id,
      configured: Boolean(config.host && config.userId && config.token),
    };
  }

  const accountConfig = oleap?.accounts?.[id];
  if (accountConfig) {
    const merged = mergeAccountWithDefaults(
      oleap as OleapConfig,
      accountConfig,
    );
    return {
      ...merged,
      accountId: id,
      configured: Boolean(merged.host && merged.userId && merged.token),
    };
  }

  return {
    host: "",
    userId: "",
    token: "",
    accountId: id,
    configured: false,
  };
}
