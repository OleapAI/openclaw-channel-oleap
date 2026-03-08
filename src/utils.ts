import type { ChannelLogSink } from "./types";

/**
 * Mask sensitive fields in data for safe logging
 */
export function maskSensitiveData(data: unknown): any {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data !== "object") {
    return data as string | number;
  }

  const masked = JSON.parse(JSON.stringify(data)) as Record<string, any>;
  const sensitiveFields = new Set(["token", "accessToken", "secret"]);

  function maskObj(obj: any): void {
    for (const key in obj) {
      if (sensitiveFields.has(key)) {
        const val = obj[key];
        if (typeof val === "string" && val.length > 6) {
          obj[key] = val.slice(0, 3) + "*".repeat(val.length - 6) + val.slice(-3);
        } else if (typeof val === "string") {
          obj[key] = "*".repeat(val.length);
        }
      } else if (typeof obj[key] === "object" && obj[key] !== null) {
        maskObj(obj[key]);
      }
    }
  }

  maskObj(masked);
  return masked;
}

/**
 * Format error for logging
 */
export function formatErrorLog(scope: string, err: unknown): string {
  if (err instanceof Error) {
    return `[Oleap][${scope}] ${err.message}`;
  }
  return `[Oleap][${scope}] ${String(err)}`;
}

/**
 * Retry logic with exponential backoff
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: { maxRetries?: number; baseDelayMs?: number; log?: ChannelLogSink } = {},
): Promise<T> {
  const { maxRetries = 3, baseDelayMs = 100, log } = options;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      if (attempt === maxRetries) {
        throw err;
      }

      const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
      log?.debug?.(`[Oleap] Retry attempt ${attempt}/${maxRetries} after ${delayMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error("Retry exhausted without returning");
}

/**
 * Get current timestamp in epoch milliseconds
 */
export function getCurrentTimestamp(): number {
  return Date.now();
}
