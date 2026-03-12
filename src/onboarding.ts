import type { OpenClawConfig, ChannelOnboardingAdapter, WizardPrompter } from "openclaw/plugin-sdk";
import { DEFAULT_ACCOUNT_ID, normalizeAccountId } from "openclaw/plugin-sdk";
import type { OleapConfig, OleapChannelConfig } from "./types";
import { listOleapAccountIds, resolveOleapAccount } from "./types";

const channel = "openclaw-channel-oleap" as const;

function isConfigured(account: OleapConfig): boolean {
  return Boolean(account.host && account.userId && account.token);
}

async function promptOleapAccountId(options: {
  cfg: OpenClawConfig;
  prompter: WizardPrompter;
  label: string;
  currentId: string;
  listAccountIds: (cfg: OpenClawConfig) => string[];
  defaultAccountId: string;
}): Promise<string> {
  const existingIds = options.listAccountIds(options.cfg);
  if (existingIds.length === 0) {
    return options.defaultAccountId;
  }
  const useExisting = await options.prompter.confirm({
    message: `Use existing ${options.label} account?`,
    initialValue: true,
  });
  if (useExisting && existingIds.includes(options.currentId)) {
    return options.currentId;
  }
  const newId = await options.prompter.text({
    message: `New ${options.label} account ID`,
    placeholder: options.defaultAccountId,
    initialValue: options.defaultAccountId,
  });
  return normalizeAccountId(String(newId));
}

const DEFAULT_HOST = "test.huangliai.com";
const DEFAULT_TOKEN = "test-token";

async function noteOleapHelp(prompter: WizardPrompter): Promise<void> {
  await prompter.note(
    [
      "You need Oleap application credentials.",
      "1. Open your Oleap App",
      "2. Tap 'Me' tab at the bottom",
      "3. Copy your User ID from the top of the page",
      "4. For production, contact your admin for host and token",
    ].join("\n"),
    "Oleap setup",
  );
}

/**
 * Prompt user to select a preset value or enter a custom one.
 */
async function promptWithPreset(prompter: WizardPrompter, options: {
  message: string;
  presetLabel: string;
  presetValue: string;
  otherPlaceholder: string;
  currentValue?: string;
  validate?: (value: unknown) => string | undefined;
}): Promise<string> {
  const { message, presetLabel, presetValue, otherPlaceholder, currentValue, validate } = options;

  // 如果已有自定义值（非预设值），直接用 text 输入
  if (currentValue && currentValue !== presetValue) {
    const value = await prompter.text({
      message,
      placeholder: otherPlaceholder,
      initialValue: currentValue,
      validate: validate ?? ((v) => (String(v ?? "").trim() ? undefined : "Required")),
    });
    return String(value).trim();
  }

  const selected = await prompter.select({
    message,
    options: [
      { label: presetLabel, value: presetValue },
      { label: "Other (手动输入)", value: "__other__" },
    ],
    initialValue: currentValue ?? presetValue,
  });

  if (selected === "__other__") {
    const value = await prompter.text({
      message,
      placeholder: otherPlaceholder,
      validate: validate ?? ((v) => (String(v ?? "").trim() ? undefined : "Required")),
    });
    return String(value).trim();
  }

  return String(selected);
}

function applyAccountConfig(params: {
  cfg: OpenClawConfig;
  accountId: string;
  input: Partial<OleapConfig>;
}): OpenClawConfig {
  const { cfg, accountId, input } = params;
  const useDefault = accountId === DEFAULT_ACCOUNT_ID;
  const base = cfg.channels?.["openclaw-channel-oleap"] as OleapChannelConfig | undefined;

  const payload: Partial<OleapConfig> = {
    ...(input.host ? { host: input.host } : {}),
    ...(input.userId ? { userId: input.userId } : {}),
    ...(input.token ? { token: input.token } : {}),
    ...(input.transport ? { transport: input.transport } : {}),
    ...(input.secure !== undefined ? { secure: input.secure } : {}),
    ...(typeof input.maxReconnectCycles === "number"
      ? { maxReconnectCycles: input.maxReconnectCycles }
      : {}),
  };

  if (useDefault) {
    return {
      ...cfg,
      channels: {
        ...cfg.channels,
        "openclaw-channel-oleap": {
          ...base,
          enabled: true,
          ...payload,
        },
      },
    };
  }

  const accounts = (base as { accounts?: Record<string, unknown> })?.accounts ?? {};
  const existingAccount =
    (base as { accounts?: Record<string, Record<string, unknown>> })?.accounts?.[accountId] ?? {};

  return {
    ...cfg,
    channels: {
      ...cfg.channels,
      "openclaw-channel-oleap": {
        ...base,
        enabled: base?.enabled ?? true,
        accounts: {
          ...accounts,
          [accountId]: {
            ...existingAccount,
            enabled: true,
            ...payload,
          },
        },
      },
    },
  };
}

export const oleapOnboardingAdapter: ChannelOnboardingAdapter = {
  channel,
  getStatus: ({ cfg }) => {
    const accountIds = listOleapAccountIds(cfg);
    const configured =
      accountIds.length > 0
        ? accountIds.some((accountId) => isConfigured(resolveOleapAccount(cfg, accountId)))
        : isConfigured(resolveOleapAccount(cfg, DEFAULT_ACCOUNT_ID));

    return Promise.resolve({
      channel,
      configured,
      statusLines: [`Oleap: ${configured ? "configured" : "needs setup"}`],
      selectionHint: configured ? "configured" : "Oleap 企业通讯",
      quickstartScore: configured ? 1 : 4,
    });
  },
  configure: async ({ cfg, prompter, accountOverrides, shouldPromptAccountIds }) => {
    const override = accountOverrides[channel]?.trim();
    let accountId = override ? normalizeAccountId(override) : DEFAULT_ACCOUNT_ID;

    if (shouldPromptAccountIds && !override) {
      accountId = await promptOleapAccountId({
        cfg,
        prompter,
        label: "Oleap",
        currentId: accountId,
        listAccountIds: listOleapAccountIds,
        defaultAccountId: DEFAULT_ACCOUNT_ID,
      });
    }

    const resolved = resolveOleapAccount(cfg, accountId);
    await noteOleapHelp(prompter);

    const host = await promptWithPreset(prompter, {
      message: "Server host address",
      presetLabel: `${DEFAULT_HOST} (测试环境)`,
      presetValue: DEFAULT_HOST,
      otherPlaceholder: "your-server.example.com",
      currentValue: resolved.host ?? undefined,
    });

    const userId = await prompter.text({
      message: "User ID (paste from Oleap App)",
      placeholder: "user-xxxxx",
      initialValue: resolved.userId ?? undefined,
      validate: (value) => (String(value ?? "").trim() ? undefined : "Required"),
    });

    const token = await promptWithPreset(prompter, {
      message: "Token",
      presetLabel: `${DEFAULT_TOKEN} (测试令牌)`,
      presetValue: DEFAULT_TOKEN,
      otherPlaceholder: "your-production-token",
      currentValue: resolved.token ?? undefined,
    });

    const transportValue = await prompter.select({
      message: "Transport mode",
      options: [
        { label: "WebSocket (recommended)", value: "ws" },
        { label: "HTTP Polling", value: "polling" },
      ],
      initialValue: resolved.transport ?? "ws",
    });

    const secureValue = await prompter.confirm({
      message: "Use secure connection (wss/https)?",
      initialValue: resolved.secure ?? true,
    });

    const next = applyAccountConfig({
      cfg,
      accountId,
      input: {
        host: String(host).trim(),
        userId: String(userId).trim(),
        token: String(token).trim(),
        transport: transportValue as "ws" | "polling",
        secure: secureValue,
      },
    });

    return { cfg: next, accountId };
  },
};
