import { z } from "zod";

const OleapAccountConfigSchema = z.object({
  /** Account name (optional display name) */
  name: z.string().optional(),

  /** Whether this channel is enabled */
  enabled: z.boolean().optional().default(true),

  /** Server host address (e.g. "oleap.example.com") */
  host: z.string().optional(),

  /** User ID copied from Oleap App */
  userId: z.string().optional(),

  /** Authentication token copied from Oleap App */
  token: z.string().optional(),

  /** Transport mode: WebSocket or HTTP polling */
  transport: z.enum(["ws", "polling"]).optional().default("ws"),

  /** Polling interval in milliseconds (only for polling transport) */
  pollingIntervalMs: z.number().int().min(500).optional().default(3000),

  /** Whether to use secure connection (wss/https) */
  secure: z.boolean().optional().default(true),

  /** Direct message policy: open or allowlist */
  dmPolicy: z.enum(["open", "allowlist"]).optional().default("open"),

  /** Group message policy: open or allowlist */
  groupPolicy: z.enum(["open", "allowlist"]).optional().default("open"),

  /** List of allowed user/group IDs for allowlist policy */
  allowFrom: z.array(z.string()).optional(),

  /** Enable debug logging */
  debug: z.boolean().optional().default(false),

  /** Maximum number of connection attempts before giving up (default: 10) */
  maxConnectionAttempts: z.number().int().min(1).optional().default(10),

  /** Initial reconnection delay in milliseconds (default: 1000ms) */
  initialReconnectDelay: z.number().int().min(100).optional().default(1000),

  /** Maximum reconnection delay in milliseconds (default: 60000ms) */
  maxReconnectDelay: z.number().int().min(1000).optional().default(60000),

  /** Jitter factor for reconnection delay (0-1, default: 0.3) */
  reconnectJitter: z.number().min(0).max(1).optional().default(0.3),

  /** Maximum number of runtime reconnect cycles (default: 10) */
  maxReconnectCycles: z.number().int().min(1).optional().default(10),
});

/**
 * Oleap configuration schema using Zod
 */
export const OleapConfigSchema: z.ZodTypeAny = OleapAccountConfigSchema.extend({
  /** Multi-account configuration */
  accounts: z.record(z.string(), OleapAccountConfigSchema.optional()).optional(),
});

export type OleapConfigFromSchema = z.infer<typeof OleapConfigSchema>;
