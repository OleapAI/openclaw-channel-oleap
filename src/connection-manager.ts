/**
 * Connection Manager for Oleap Channel
 *
 * Provides robust WebSocket connection lifecycle management with:
 * - Exponential backoff with jitter for reconnection attempts
 * - Ping/pong heartbeat monitoring
 * - Configurable max attempts and delay parameters
 * - HTTP polling fallback mode
 * - Proper cleanup of timers and resources
 */

import WebSocket from "ws";
import { buildWsUrl, buildHttpBaseUrl, buildAuthHeaders } from "./auth";
import type {
  OleapConfig,
  OleapWsMessage,
  OleapInboundMessage,
  OleapSendAck,
  ConnectionManagerConfig,
  ConnectionAttemptResult,
  ChannelLogSink,
} from "./types";
import { ConnectionState } from "./types";

const HEALTH_CHECK_INTERVAL_MS = 5000;
const HEALTH_CHECK_GRACE_MS = 3000;
const HEALTH_CHECK_UNHEALTHY_THRESHOLD = 2;
const DEFAULT_MAX_RECONNECT_CYCLES = 10;
const POLLING_DEFAULT_INTERVAL_MS = 3000;

export type MessageHandler = (message: OleapInboundMessage) => Promise<void>;

/**
 * Pending send request awaiting acknowledgment
 */
interface PendingSend {
  resolve: (ack: OleapSendAck) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class ConnectionManager {
  private config: ConnectionManagerConfig;
  private oleapConfig: OleapConfig;
  private log?: ChannelLogSink;
  private accountId: string;

  private state: ConnectionState = ConnectionState.DISCONNECTED;
  private attemptCount: number = 0;
  private reconnectTimer?: NodeJS.Timeout;
  private stopped: boolean = false;
  private connectedAt?: number;
  private consecutiveUnhealthyChecks: number = 0;
  private runtimeReconnectCycles: number = 0;

  // WebSocket resources
  private ws?: WebSocket;
  private healthCheckInterval?: NodeJS.Timeout;
  private pongTimer?: NodeJS.Timeout;

  // Polling resources
  private pollingTimer?: NodeJS.Timeout;
  private lastPollTimestamp: number = 0;

  // Message handling
  private messageHandler?: MessageHandler;
  private pendingSends = new Map<string, PendingSend>();

  // Sleep abort control
  private sleepTimeout?: NodeJS.Timeout;
  private sleepResolve?: () => void;

  // Stop signal
  private stopPromiseResolvers: Array<() => void> = [];

  constructor(
    oleapConfig: OleapConfig,
    accountId: string,
    config: ConnectionManagerConfig,
    log?: ChannelLogSink,
  ) {
    this.oleapConfig = oleapConfig;
    this.accountId = accountId;
    this.config = config;
    this.log = log;
  }

  /**
   * Register a handler for inbound messages
   */
  public onMessage(handler: MessageHandler): void {
    this.messageHandler = handler;
  }

  /**
   * Send a message through the connection
   */
  public async send(
    conversationId: string,
    content: string,
    requestId: string,
  ): Promise<OleapSendAck> {
    const transport = this.oleapConfig.transport || "ws";

    if (transport === "polling") {
      return this.sendViaHttp(conversationId, content, requestId);
    }

    return this.sendViaWs(conversationId, content, requestId);
  }

  private async sendViaWs(
    conversationId: string,
    content: string,
    requestId: string,
  ): Promise<OleapSendAck> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket is not connected");
    }

    const msg = JSON.stringify({
      type: "send",
      requestId,
      conversationId,
      content,
    });

    return new Promise<OleapSendAck>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSends.delete(requestId);
        reject(new Error(`Send timeout for request ${requestId}`));
      }, 30000);

      this.pendingSends.set(requestId, { resolve, reject, timer });
      this.ws!.send(msg);
    });
  }

  private async sendViaHttp(
    conversationId: string,
    content: string,
    _requestId: string,
  ): Promise<OleapSendAck> {
    const baseUrl = buildHttpBaseUrl(this.oleapConfig);
    const headers = buildAuthHeaders(this.oleapConfig);

    const response = await fetch(`${baseUrl}/api/channel/send`, {
      method: "POST",
      headers,
      body: JSON.stringify({ conversationId, content }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP send failed: ${response.status} ${text}`);
    }

    const data = (await response.json()) as OleapSendAck;
    return data;
  }

  private notifyStateChange(error?: string): void {
    this.config.onStateChange?.(this.state, error);
  }

  /**
   * Calculate next reconnection delay with exponential backoff and jitter
   */
  private calculateNextDelay(attempt: number): number {
    const { initialDelay, maxDelay, jitter } = this.config;
    const exponentialDelay = initialDelay * Math.pow(2, attempt);
    const cappedDelay = Math.min(exponentialDelay, maxDelay);
    const jitterAmount = cappedDelay * jitter;
    const randomJitter = (Math.random() * 2 - 1) * jitterAmount;
    return Math.max(100, Math.floor(cappedDelay + randomJitter));
  }

  /**
   * Attempt WebSocket connection
   */
  private async attemptWsConnection(): Promise<ConnectionAttemptResult> {
    if (this.stopped) {
      return { success: false, attempt: this.attemptCount, error: new Error("Connection manager stopped") };
    }

    this.attemptCount++;
    this.state = ConnectionState.CONNECTING;
    this.notifyStateChange();

    this.log?.info?.(
      `[${this.accountId}] Connection attempt ${this.attemptCount}/${this.config.maxAttempts}...`,
    );

    try {
      // Close existing WebSocket if any
      this.closeWebSocket();

      const url = buildWsUrl(this.oleapConfig);
      const ws = new WebSocket(url);

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          ws.close();
          reject(new Error("WebSocket connection timeout"));
        }, 15000);

        ws.on("open", () => {
          clearTimeout(timeout);
          resolve();
        });

        ws.on("error", (err: Error) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      if (this.stopped) {
        ws.close();
        return { success: false, attempt: this.attemptCount, error: new Error("Stopped during connect") };
      }

      this.ws = ws;
      this.setupWsEventHandlers();
      this.state = ConnectionState.CONNECTED;
      this.connectedAt = Date.now();
      this.consecutiveUnhealthyChecks = 0;
      this.notifyStateChange();

      const successfulAttempt = this.attemptCount;
      this.attemptCount = 0;
      this.runtimeReconnectCycles = 0;

      this.log?.info?.(`[${this.accountId}] WebSocket connected successfully`);
      return { success: true, attempt: successfulAttempt };
    } catch (err: any) {
      this.log?.error?.(
        `[${this.accountId}] Connection attempt ${this.attemptCount} failed: ${err.message}`,
      );

      if (this.attemptCount >= this.config.maxAttempts) {
        this.state = ConnectionState.FAILED;
        this.notifyStateChange("Max connection attempts reached");
        return { success: false, attempt: this.attemptCount, error: err };
      }

      const nextDelay = this.calculateNextDelay(this.attemptCount - 1);
      this.log?.warn?.(
        `[${this.accountId}] Will retry in ${(nextDelay / 1000).toFixed(2)}s (attempt ${this.attemptCount + 1}/${this.config.maxAttempts})`,
      );
      return { success: false, attempt: this.attemptCount, error: err, nextDelay };
    }
  }

  /**
   * Setup WebSocket event handlers
   */
  private setupWsEventHandlers(): void {
    if (!this.ws) return;

    this.ws.on("message", (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString()) as OleapWsMessage;
        this.handleWsMessage(msg);
      } catch (err: any) {
        this.log?.error?.(`[${this.accountId}] Failed to parse WebSocket message: ${err.message}`);
      }
    });

    this.ws.on("close", (code: number, reason: Buffer) => {
      this.log?.warn?.(
        `[${this.accountId}] WebSocket closed (code: ${code}, reason: ${reason?.toString() || "none"})`,
      );
      if (!this.stopped && this.state === ConnectionState.CONNECTED) {
        this.handleRuntimeDisconnection();
      }
    });

    this.ws.on("error", (err: Error) => {
      this.log?.error?.(`[${this.accountId}] WebSocket error: ${err.message}`);
    });

    // Setup health check
    this.startHealthCheck();
  }

  /**
   * Handle incoming WebSocket messages
   */
  private handleWsMessage(msg: OleapWsMessage): void {
    if (msg.type === "ping") {
      // Respond to server ping with pong
      this.ws?.send(JSON.stringify({ type: "pong" }));
      return;
    }

    if (msg.type === "send_ack") {
      const ack = msg as OleapSendAck;
      const pending = this.pendingSends.get(ack.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingSends.delete(ack.requestId);
        pending.resolve(ack);
      }
      return;
    }

    if (msg.type === "message") {
      const inbound = msg as OleapInboundMessage;
      this.messageHandler?.(inbound).catch((err: any) => {
        this.log?.error?.(`[${this.accountId}] Error handling inbound message: ${err.message}`);
      });
    }
  }

  /**
   * Start health check interval
   */
  private startHealthCheck(): void {
    this.stopHealthCheck();

    this.healthCheckInterval = setInterval(() => {
      if (this.stopped || this.state !== ConnectionState.CONNECTED) {
        return;
      }

      const now = Date.now();
      if (this.connectedAt && now - this.connectedAt < HEALTH_CHECK_GRACE_MS) {
        return;
      }

      const wsOpen = this.ws?.readyState === WebSocket.OPEN;
      if (wsOpen) {
        this.consecutiveUnhealthyChecks = 0;
        return;
      }

      this.consecutiveUnhealthyChecks++;
      if (this.consecutiveUnhealthyChecks >= HEALTH_CHECK_UNHEALTHY_THRESHOLD) {
        this.log?.warn?.(`[${this.accountId}] Health check failed - detected disconnection`);
        this.stopHealthCheck();
        this.handleRuntimeDisconnection();
      }
    }, HEALTH_CHECK_INTERVAL_MS);
  }

  private stopHealthCheck(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = undefined;
    }
  }

  /**
   * Handle runtime disconnection and trigger reconnection
   */
  private handleRuntimeDisconnection(): void {
    if (this.stopped) return;

    this.log?.warn?.(`[${this.accountId}] Runtime disconnection detected, reconnecting...`);

    this.state = ConnectionState.DISCONNECTED;
    this.notifyStateChange("Runtime disconnection detected");
    this.attemptCount = 0;
    this.connectedAt = undefined;
    this.consecutiveUnhealthyChecks = 0;

    this.clearReconnectTimer();

    const delay = this.calculateNextDelay(0);
    this.log?.info?.(`[${this.accountId}] Scheduling reconnection in ${(delay / 1000).toFixed(2)}s`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnect().catch((err) => {
        this.log?.error?.(`[${this.accountId}] Reconnection failed: ${err.message}`);
      });
    }, delay);
  }

  private async reconnect(): Promise<void> {
    if (this.stopped) return;

    this.log?.info?.(`[${this.accountId}] Attempting to reconnect...`);

    try {
      await this.connect();
      this.log?.info?.(`[${this.accountId}] Reconnection successful`);
    } catch (err: any) {
      if (this.stopped) return;

      this.log?.error?.(`[${this.accountId}] Reconnection failed: ${err.message}`);

      this.runtimeReconnectCycles++;
      const maxCycles = this.config.maxReconnectCycles ?? DEFAULT_MAX_RECONNECT_CYCLES;

      if (this.runtimeReconnectCycles >= maxCycles) {
        this.log?.error?.(
          `[${this.accountId}] Max runtime reconnect cycles (${maxCycles}) reached. Giving up.`,
        );
        this.state = ConnectionState.FAILED;
        this.notifyStateChange(`Max runtime reconnect cycles (${maxCycles}) reached`);
        this.resolveStopPromises();
        return;
      }

      this.state = ConnectionState.FAILED;
      this.notifyStateChange(err.message);

      const delay = this.calculateNextDelay(Math.min(this.runtimeReconnectCycles - 1, 6));
      this.attemptCount = 0;
      this.clearReconnectTimer();

      this.log?.warn?.(
        `[${this.accountId}] Reconnect cycle ${this.runtimeReconnectCycles}/${maxCycles} failed; next in ${(delay / 1000).toFixed(2)}s`,
      );

      this.reconnectTimer = setTimeout(() => {
        void this.reconnect();
      }, delay);
    }
  }

  /**
   * Connect with robust retry logic
   */
  public async connect(): Promise<void> {
    if (this.stopped) {
      throw new Error("Cannot connect: connection manager is stopped");
    }

    this.clearReconnectTimer();
    const transport = this.oleapConfig.transport || "ws";

    if (transport === "polling") {
      this.startPolling();
      return;
    }

    this.log?.info?.(`[${this.accountId}] Starting Oleap WebSocket connection...`);

    while (!this.stopped && this.state !== ConnectionState.CONNECTED) {
      const result = await this.attemptWsConnection();

      if (result.success) {
        return;
      }

      if (result.error?.message === "Stopped during connect") {
        throw new Error("Connection cancelled: connection manager stopped");
      }

      if (!result.nextDelay || this.attemptCount >= this.config.maxAttempts) {
        throw new Error(`Failed to connect after ${this.attemptCount} attempts`);
      }

      await this.sleep(result.nextDelay);
    }
  }

  /**
   * Start HTTP polling mode
   */
  private startPolling(): void {
    this.log?.info?.(`[${this.accountId}] Starting Oleap HTTP polling...`);

    this.state = ConnectionState.CONNECTED;
    this.connectedAt = Date.now();
    this.lastPollTimestamp = Date.now();
    this.notifyStateChange();

    const interval = this.oleapConfig.pollingIntervalMs || POLLING_DEFAULT_INTERVAL_MS;
    this.pollingTimer = setInterval(() => {
      void this.poll();
    }, interval);
  }

  private async poll(): Promise<void> {
    if (this.stopped) return;

    try {
      const baseUrl = buildHttpBaseUrl(this.oleapConfig);
      const headers = buildAuthHeaders(this.oleapConfig);

      const url = `${baseUrl}/api/channel/messages?userId=${encodeURIComponent(this.oleapConfig.userId)}&since=${this.lastPollTimestamp}`;
      const response = await fetch(url, { headers });

      if (!response.ok) {
        this.log?.warn?.(`[${this.accountId}] Poll failed: ${response.status}`);
        return;
      }

      const data = (await response.json()) as { messages: OleapInboundMessage[] };
      if (data.messages && data.messages.length > 0) {
        for (const msg of data.messages) {
          this.lastPollTimestamp = Math.max(this.lastPollTimestamp, msg.timestamp + 1);
          await this.messageHandler?.(msg);
        }
      }
    } catch (err: any) {
      this.log?.warn?.(`[${this.accountId}] Poll error: ${err.message}`);
    }
  }

  /**
   * Close WebSocket and cleanup its resources
   */
  private closeWebSocket(): void {
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = undefined;
    }

    // Reject all pending sends
    for (const [, pending] of this.pendingSends) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Connection closed"));
    }
    this.pendingSends.clear();
  }

  /**
   * Stop the connection manager and cleanup resources
   */
  public stop(): void {
    if (this.stopped) return;

    this.log?.info?.(`[${this.accountId}] Stopping connection manager...`);
    this.stopped = true;
    this.state = ConnectionState.DISCONNECTING;

    this.clearReconnectTimer();
    this.cancelSleep();
    this.stopHealthCheck();

    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = undefined;
    }

    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = undefined;
    }

    this.closeWebSocket();

    this.state = ConnectionState.DISCONNECTED;
    this.log?.info?.(`[${this.accountId}] Connection manager stopped`);

    this.resolveStopPromises();
  }

  private resolveStopPromises(): void {
    for (const resolve of this.stopPromiseResolvers) {
      resolve();
    }
    this.stopPromiseResolvers = [];
  }

  /**
   * Wait for the connection manager to stop
   */
  public waitForStop(): Promise<void> {
    if (this.stopped) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.stopPromiseResolvers.push(resolve);
    });
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.sleepResolve = resolve;
      this.sleepTimeout = setTimeout(() => {
        this.sleepTimeout = undefined;
        this.sleepResolve = undefined;
        resolve();
      }, ms);
    });
  }

  private cancelSleep(): void {
    if (this.sleepTimeout) {
      clearTimeout(this.sleepTimeout);
      this.sleepTimeout = undefined;
    }
    if (this.sleepResolve) {
      this.sleepResolve();
      this.sleepResolve = undefined;
    }
  }

  public getState(): ConnectionState {
    return this.state;
  }

  public isConnected(): boolean {
    return this.state === ConnectionState.CONNECTED;
  }

  public isStopped(): boolean {
    return this.stopped;
  }
}
