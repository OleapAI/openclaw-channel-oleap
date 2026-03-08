import type { OleapConfig } from "./types";

/**
 * Build Authorization headers for HTTP requests
 */
export function buildAuthHeaders(config: OleapConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${config.token}`,
    "Content-Type": "application/json",
  };
}

/**
 * Build WebSocket connection URL
 */
export function buildWsUrl(config: OleapConfig): string {
  const protocol = config.secure !== false ? "wss" : "ws";
  return `${protocol}://${config.host}/ws/channel?userId=${encodeURIComponent(config.userId)}&token=${encodeURIComponent(config.token)}`;
}

/**
 * Build HTTP base URL
 */
export function buildHttpBaseUrl(config: OleapConfig): string {
  const protocol = config.secure !== false ? "https" : "http";
  return `${protocol}://${config.host}`;
}
