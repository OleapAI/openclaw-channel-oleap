import { describe, it, expect } from "vitest";
import { mergeAccountWithDefaults, getConfig, isConfigured } from "../../src/config";
import type { OleapConfig } from "../../src/types";

describe("mergeAccountWithDefaults", () => {
  it("should merge account config with channel defaults", () => {
    const channelCfg = {
      host: "default.example.com",
      userId: "default-user",
      token: "default-token",
      transport: "ws",
      secure: true,
    } as OleapConfig;

    const accountCfg = {
      host: "custom.example.com",
      userId: "custom-user",
      token: "custom-token",
    } as OleapConfig;

    const merged = mergeAccountWithDefaults(channelCfg, accountCfg);
    expect(merged.host).toBe("custom.example.com");
    expect(merged.userId).toBe("custom-user");
    expect(merged.token).toBe("custom-token");
    expect(merged.transport).toBe("ws");
    expect(merged.secure).toBe(true);
  });

  it("should exclude accounts key from defaults", () => {
    const channelCfg = {
      host: "default.example.com",
      userId: "default-user",
      token: "default-token",
      accounts: { test: {} as OleapConfig },
    } as OleapConfig;

    const accountCfg = {
      host: "custom.example.com",
      userId: "custom-user",
      token: "custom-token",
    } as OleapConfig;

    const merged = mergeAccountWithDefaults(channelCfg, accountCfg);
    expect(merged.accounts).toBeUndefined();
  });
});

describe("getConfig", () => {
  it("should return empty config when oleap is not configured", () => {
    const cfg = { channels: {} } as any;
    const config = getConfig(cfg);
    expect(config).toEqual({});
  });

  it("should return top-level config for default account", () => {
    const cfg = {
      channels: {
        "openclaw-channel-oleap": {
          host: "test.example.com",
          userId: "test-user",
          token: "test-token",
        },
      },
    } as any;

    const config = getConfig(cfg);
    expect(config.host).toBe("test.example.com");
    expect(config.userId).toBe("test-user");
  });

  it("should merge named account config", () => {
    const cfg = {
      channels: {
        "openclaw-channel-oleap": {
          host: "default.example.com",
          userId: "default-user",
          token: "default-token",
          secure: true,
          accounts: {
            prod: {
              host: "prod.example.com",
              userId: "prod-user",
              token: "prod-token",
            },
          },
        },
      },
    } as any;

    const config = getConfig(cfg, "prod");
    expect(config.host).toBe("prod.example.com");
    expect(config.userId).toBe("prod-user");
    expect(config.secure).toBe(true);
  });
});

describe("isConfigured", () => {
  it("should return false when not configured", () => {
    const cfg = { channels: {} } as any;
    expect(isConfigured(cfg)).toBe(false);
  });

  it("should return true when all required fields are present", () => {
    const cfg = {
      channels: {
        "openclaw-channel-oleap": {
          host: "test.example.com",
          userId: "test-user",
          token: "test-token",
        },
      },
    } as any;
    expect(isConfigured(cfg)).toBe(true);
  });

  it("should return false when token is missing", () => {
    const cfg = {
      channels: {
        "openclaw-channel-oleap": {
          host: "test.example.com",
          userId: "test-user",
        },
      },
    } as any;
    expect(isConfigured(cfg)).toBe(false);
  });
});
