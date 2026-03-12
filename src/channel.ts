/**
 * Oleap Channel Plugin Definition
 *
 * Implements the full ChannelPlugin interface for OpenClaw.
 * Text-only messaging via WebSocket (default) or HTTP polling.
 */

import { randomUUID } from "node:crypto";
import type {
  ChannelMessageActionAdapter,
  OpenClawConfig,
} from "openclaw/plugin-sdk";
import * as pluginSdk from "openclaw/plugin-sdk";
import { getConfig, isConfigured, mergeAccountWithDefaults } from "./config";
import { OleapConfigSchema } from "./config-schema";
import { ConnectionManager } from "./connection-manager";
import { isMessageProcessed, markMessageProcessed } from "./dedup";
import { handleOleapMessage } from "./inbound-handler";
import { oleapOnboardingAdapter } from "./onboarding";
import { sendMessage, registerConnection, unregisterConnection, probeHealth } from "./send-service";
import type {
  OleapChannelPlugin,
  GatewayStartContext,
  GatewayStopResult,
  ConnectionManagerConfig,
  ResolvedAccount,
  OleapInboundMessage,
} from "./types";
import { ConnectionState } from "./types";
import { getCurrentTimestamp } from "./utils";

const INFLIGHT_TTL_MS = 5 * 60 * 1000;
const processingDedupKeys = new Map<string, number>();

const oleapMessageActions: ChannelMessageActionAdapter = {
  listActions: () => ["send"],
  supportsAction: ({ action }) => action === "send",
  extractToolSend: ({ args }) => pluginSdk.extractToolSend(args, "sendMessage"),
  handleAction: async ({ action, params, cfg, accountId, dryRun }) => {
    if (action !== "send") {
      throw new Error(`Action ${action} is not supported for provider oleap.`);
    }

    const to = pluginSdk.readStringParam(params, "to", { required: true });
    const message = pluginSdk.readStringParam(params, "message", { required: true, allowEmpty: false });

    if (dryRun) {
      return pluginSdk.jsonResult({ ok: true, dryRun: true, to });
    }

    const config = getConfig(cfg, accountId ?? undefined);
    const result = await sendMessage(config, to, message!, {
      accountId: accountId ?? undefined,
    });

    if (!result.ok) {
      throw new Error(result.error || "send message failed");
    }

    return pluginSdk.jsonResult({
      ok: true,
      to,
      msgId: result.msgId ?? null,
    });
  },
};

export const oleapPlugin: OleapChannelPlugin = {
  id: "openclaw-channel-oleap",
  meta: {
    id: "openclaw-channel-oleap",
    label: "Oleap",
    selectionLabel: "Oleap",
    docsPath: "/channels/openclaw-channel-oleap",
    blurb: "Oleap App 直连 OpenClaw，支持 WebSocket 和轮询模式。",
    aliases: ["ol"],
  },
  configSchema: pluginSdk.buildChannelConfigSchema(OleapConfigSchema),
  onboarding: oleapOnboardingAdapter,
  capabilities: {
    chatTypes: ["direct", "group"] as Array<"direct" | "group">,
    reactions: false,
    threads: false,
    media: false,
    nativeCommands: false,
    blockStreaming: false,
  },
  reload: { configPrefixes: ["channels.openclaw-channel-oleap"] },
  config: {
    listAccountIds: (cfg: OpenClawConfig): string[] => {
      const config = getConfig(cfg);
      return config.accounts && Object.keys(config.accounts).length > 0
        ? Object.keys(config.accounts)
        : isConfigured(cfg)
          ? ["default"]
          : [];
    },
    resolveAccount: (cfg: OpenClawConfig, accountId?: string | null) => {
      const config = getConfig(cfg);
      const id = accountId || "default";
      const account = config.accounts?.[id];
      const resolvedConfig = account
        ? mergeAccountWithDefaults(config, account)
        : config;
      const configured = Boolean(resolvedConfig.host && resolvedConfig.userId && resolvedConfig.token);
      return {
        accountId: id,
        config: resolvedConfig,
        enabled: resolvedConfig.enabled !== false,
        configured,
        name: resolvedConfig.name || null,
      };
    },
    defaultAccountId: (): string => "default",
    isConfigured: (account: ResolvedAccount): boolean =>
      Boolean(account.config?.host && account.config?.userId && account.config?.token),
    describeAccount: (account: ResolvedAccount) => ({
      accountId: account.accountId,
      name: account.config?.name || "Oleap",
      enabled: account.enabled,
      configured: Boolean(account.config?.host),
    }),
  },
  security: {
    resolveDmPolicy: ({ account }: any) => ({
      policy: account.config?.dmPolicy || "open",
      allowFrom: account.config?.allowFrom || [],
      policyPath: "channels.openclaw-channel-oleap.dmPolicy",
      allowFromPath: "channels.openclaw-channel-oleap.allowFrom",
      approveHint: "使用 /allow oleap:<userId> 批准用户",
      normalizeEntry: (raw: string) => raw.replace(/^(oleap|ol):/i, ""),
    }),
  },
  groups: {
    resolveRequireMention: ({ cfg }: any): boolean => getConfig(cfg).groupPolicy !== "open",
    resolveGroupIntroHint: ({ groupId }: any): string | undefined => {
      return `Oleap group: conversationId=${groupId}`;
    },
  },
  messaging: {
    normalizeTarget: (raw: string) => (raw ? raw.replace(/^(oleap|ol):/i, "") : undefined),
    targetResolver: {
      looksLikeId: (id: string): boolean => /^[\w+\-/=]+$/.test(id),
      hint: "<conversationId>",
    },
  },
  actions: oleapMessageActions,
  outbound: {
    deliveryMode: "direct" as const,
    resolveTarget: ({ to }: any) => {
      const trimmed = to?.trim();
      if (!trimmed) {
        return {
          ok: false as const,
          error: new Error("Oleap message requires --to <conversationId>"),
        };
      }
      return { ok: true as const, to: trimmed };
    },
    sendText: async ({ cfg, to, text, accountId, log }: any) => {
      const config = getConfig(cfg, accountId);
      try {
        const result = await sendMessage(config, to, text, { log, accountId });
        if (!result.ok) {
          throw new Error(result.error || "sendText failed");
        }
        return {
          channel: "openclaw-channel-oleap",
          messageId: result.msgId || randomUUID(),
        };
      } catch (err: any) {
        throw new Error(err?.message || "sendText failed", { cause: err });
      }
    },
  },
  gateway: {
    startAccount: async (ctx: GatewayStartContext): Promise<GatewayStopResult> => {
      const { account, cfg, abortSignal } = ctx;
      const config = account.config;

      if (!config.host || !config.userId || !config.token) {
        throw new Error("Oleap host, userId, and token are required");
      }

      ctx.log?.info?.(`[${account.accountId}] Initializing Oleap connection...`);

      const connectionConfig: ConnectionManagerConfig = {
        maxAttempts: config.maxConnectionAttempts ?? 10,
        initialDelay: config.initialReconnectDelay ?? 1000,
        maxDelay: config.maxReconnectDelay ?? 60000,
        jitter: config.reconnectJitter ?? 0.3,
        maxReconnectCycles: config.maxReconnectCycles,
        onStateChange: (state: ConnectionState, error?: string) => {
          if (stopped) return;

          ctx.log?.debug?.(
            `[${account.accountId}] Connection state: ${state}${error ? ` (${error})` : ""}`,
          );

          if (state === ConnectionState.CONNECTED) {
            ctx.setStatus({
              ...ctx.getStatus(),
              running: true,
              lastStartAt: getCurrentTimestamp(),
              lastError: null,
            });
          } else if (state === ConnectionState.FAILED || state === ConnectionState.DISCONNECTED) {
            // Clear stale in-flight locks on disconnect
            const prefix = `${account.accountId}:`;
            for (const key of processingDedupKeys.keys()) {
              if (key.startsWith(prefix)) {
                processingDedupKeys.delete(key);
              }
            }

            ctx.setStatus({
              ...ctx.getStatus(),
              running: false,
              lastError: error || `Connection ${state.toLowerCase()}`,
            });
          }
        },
      };

      const connectionManager = new ConnectionManager(
        config,
        account.accountId,
        connectionConfig,
        ctx.log,
      );

      // Register connection for send-service to use
      registerConnection(account.accountId, connectionManager);

      // Register message handler
      connectionManager.onMessage(async (data: OleapInboundMessage) => {
        const dedupKey = `${account.accountId}:${data.msgId}`;

        if (isMessageProcessed(dedupKey)) {
          ctx.log?.debug?.(`[${account.accountId}] Skipping duplicate: ${dedupKey}`);
          return;
        }

        const inflightSince = processingDedupKeys.get(dedupKey);
        if (inflightSince !== undefined) {
          if (Date.now() - inflightSince > INFLIGHT_TTL_MS) {
            processingDedupKeys.delete(dedupKey);
          } else {
            ctx.log?.debug?.(`[${account.accountId}] Skipping in-flight duplicate: ${dedupKey}`);
            return;
          }
        }

        processingDedupKeys.set(dedupKey, Date.now());
        try {
          await handleOleapMessage({
            cfg,
            accountId: account.accountId,
            data,
            log: ctx.log,
            oleapConfig: config,
            sendFn: async (conversationId: string, text: string) => {
              return sendMessage(config, conversationId, text, {
                log: ctx.log,
                accountId: account.accountId,
              });
            },
          });
          markMessageProcessed(dedupKey);
        } catch (err: any) {
          ctx.log?.error?.(`[${account.accountId}] Error processing message: ${err.message}`);
        } finally {
          processingDedupKeys.delete(dedupKey);
        }
      });

      let stopped = false;

      const stopClient = () => {
        if (stopped) return;
        stopped = true;
        ctx.log?.info?.(`[${account.accountId}] Stopping Oleap connection...`);
        connectionManager.stop();
        unregisterConnection(account.accountId);

        ctx.setStatus({
          ...ctx.getStatus(),
          running: false,
          lastStopAt: getCurrentTimestamp(),
        });

        ctx.log?.info?.(`[${account.accountId}] Oleap connection stopped`);
      };

      if (abortSignal) {
        if (abortSignal.aborted) {
          ctx.log?.warn?.(`[${account.accountId}] Abort signal already active, skipping`);
          ctx.setStatus({
            ...ctx.getStatus(),
            running: false,
            lastStopAt: getCurrentTimestamp(),
            lastError: "Connection aborted before start",
          });
          throw new Error("Connection aborted before start");
        }

        abortSignal.addEventListener("abort", () => {
          if (stopped) return;
          ctx.log?.info?.(`[${account.accountId}] Abort signal received, stopping...`);
          stopClient();
        });
      }

      try {
        await connectionManager.connect();

        if (!stopped && connectionManager.isConnected()) {
          ctx.setStatus({
            ...ctx.getStatus(),
            running: true,
            lastStartAt: getCurrentTimestamp(),
            lastError: null,
          });
          ctx.log?.info?.(`[${account.accountId}] Oleap connection established`);

          await connectionManager.waitForStop();
        }
      } catch (err: any) {
        ctx.log?.error?.(`[${account.accountId}] Failed to connect: ${err.message}`);
        ctx.setStatus({
          ...ctx.getStatus(),
          running: false,
          lastError: err.message || "Connection failed",
        });
        unregisterConnection(account.accountId);
        throw err;
      }

      return { stop: stopClient };
    },
  },
  status: {
    defaultRuntime: {
      accountId: "default",
      running: false,
      lastStartAt: null,
      lastStopAt: null,
      lastError: null,
    },
    collectStatusIssues: (accounts: any[]) => {
      return accounts.flatMap((account) => {
        if (!account.configured) {
          return [
            {
              channel: "openclaw-channel-oleap",
              accountId: account.accountId,
              kind: "config" as const,
              message: "Account not configured (missing host, userId, or token)",
            },
          ];
        }
        return [];
      });
    },
    buildChannelSummary: ({ snapshot }: any) => ({
      configured: snapshot?.configured ?? false,
      running: snapshot?.running ?? false,
      lastStartAt: snapshot?.lastStartAt ?? null,
      lastStopAt: snapshot?.lastStopAt ?? null,
      lastError: snapshot?.lastError ?? null,
    }),
    probeAccount: async ({ account, timeoutMs }: any) => {
      if (!account.configured || !account.config?.host || !account.config?.token) {
        return { ok: false, error: "Not configured" };
      }
      return probeHealth(account.config, timeoutMs);
    },
    buildAccountSnapshot: ({ account, runtime, snapshot, probe }: any) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: account.configured,
      host: account.config?.host ?? null,
      running: runtime?.running ?? snapshot?.running ?? false,
      lastStartAt: runtime?.lastStartAt ?? snapshot?.lastStartAt ?? null,
      lastStopAt: runtime?.lastStopAt ?? snapshot?.lastStopAt ?? null,
      lastError: runtime?.lastError ?? snapshot?.lastError ?? null,
      probe,
    }),
  },
};
