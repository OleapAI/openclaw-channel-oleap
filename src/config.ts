import type { OpenClawConfig } from "openclaw/plugin-sdk";
import type { OleapConfig } from "./types";

/**
 * Merge channel-level defaults into an account-specific config.
 * Account-level values take precedence; `accounts` key is excluded to avoid recursion.
 */
export function mergeAccountWithDefaults(
  channelCfg: OleapConfig,
  accountCfg: OleapConfig,
): OleapConfig {
  const { accounts: _accounts, ...defaults } = channelCfg;
  const overrides: Partial<OleapConfig> = {};
  for (const [key, value] of Object.entries(accountCfg)) {
    if (value !== undefined) {
      Object.assign(overrides, { [key]: value });
    }
  }
  return {
    ...defaults,
    ...overrides,
  };
}

/**
 * Resolve Oleap config for an account.
 */
export function getConfig(cfg: OpenClawConfig, accountId?: string): OleapConfig {
  const oleapCfg = cfg?.channels?.["openclaw-channel-oleap"] as OleapConfig | undefined;
  if (!oleapCfg) {
    return {} as OleapConfig;
  }

  if (accountId && oleapCfg.accounts?.[accountId]) {
    return mergeAccountWithDefaults(oleapCfg, oleapCfg.accounts[accountId]);
  }

  return oleapCfg;
}

export function isConfigured(cfg: OpenClawConfig, accountId?: string): boolean {
  const config = getConfig(cfg, accountId);
  return Boolean(config.host && config.userId && config.token);
}
