/**
 * Send service for Oleap Channel
 *
 * Handles outbound message delivery through:
 * - WebSocket (via ConnectionManager)
 * - HTTP API (for polling mode or proactive sends)
 */

import { randomUUID } from "node:crypto";
import { buildHttpBaseUrl, buildAuthHeaders } from "./auth";
import type { OleapConfig, OleapSendAck, ChannelLogSink } from "./types";
import type { ConnectionManager } from "./connection-manager";

/** Active connection managers keyed by accountId */
const activeConnections = new Map<string, ConnectionManager>();

/**
 * Register a connection manager for an account
 */
export function registerConnection(accountId: string, manager: ConnectionManager): void {
  activeConnections.set(accountId, manager);
}

/**
 * Unregister a connection manager for an account
 */
export function unregisterConnection(accountId: string): void {
  activeConnections.delete(accountId);
}

/**
 * Send a text message to a conversation
 */
export async function sendMessage(
  config: OleapConfig,
  conversationId: string,
  text: string,
  options: { log?: ChannelLogSink; accountId?: string } = {},
): Promise<{ ok: boolean; error?: string; msgId?: string }> {
  const { log, accountId } = options;
  const requestId = randomUUID();

  try {
    // Try to use active WebSocket connection first
    if (accountId) {
      const manager = activeConnections.get(accountId);
      if (manager?.isConnected()) {
        log?.debug?.(`[Oleap] Sending via WebSocket: to=${conversationId}`);
        const ack = await manager.send(conversationId, text, requestId);
        if (!ack.ok) {
          return { ok: false, error: ack.error || "Send failed" };
        }
        return { ok: true, msgId: ack.msgId };
      }
    }

    // Fallback to HTTP API
    log?.debug?.(`[Oleap] Sending via HTTP API: to=${conversationId}`);
    return await sendViaHttp(config, conversationId, text, log);
  } catch (err: any) {
    log?.error?.(`[Oleap] Send message failed: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

/**
 * Send message via HTTP API
 */
async function sendViaHttp(
  config: OleapConfig,
  conversationId: string,
  text: string,
  log?: ChannelLogSink,
): Promise<{ ok: boolean; error?: string; msgId?: string }> {
  const baseUrl = buildHttpBaseUrl(config);
  const headers = buildAuthHeaders(config);

  const response = await fetch(`${baseUrl}/api/channel/send`, {
    method: "POST",
    headers,
    body: JSON.stringify({ conversationId, content: text }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    log?.error?.(`[Oleap] HTTP send failed: ${response.status} ${errorText}`);
    return { ok: false, error: `HTTP ${response.status}: ${errorText}` };
  }

  const data = (await response.json()) as OleapSendAck;
  return { ok: data.ok !== false, msgId: data.msgId, error: data.error };
}

/**
 * Probe account health by calling the health endpoint
 */
export async function probeHealth(
  config: OleapConfig,
  timeoutMs?: number,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const baseUrl = buildHttpBaseUrl(config);
    const headers = buildAuthHeaders(config);

    const controller = new AbortController();
    const timeoutId = timeoutMs
      ? setTimeout(() => controller.abort(), timeoutMs)
      : undefined;

    try {
      const response = await fetch(`${baseUrl}/api/channel/health`, {
        headers,
        signal: controller.signal,
      });

      if (response.ok) {
        return { ok: true };
      }
      return { ok: false, error: `Health check returned ${response.status}` };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  } catch (err: any) {
    return { ok: false, error: err.message };
  }
}
