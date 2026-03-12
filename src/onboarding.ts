import type { OpenClawConfig, ChannelOnboardingAdapter, WizardPrompter } from "openclaw/plugin-sdk";
import { DEFAULT_ACCOUNT_ID, normalizeAccountId } from "openclaw/plugin-sdk";
import type { OleapConfig, OleapChannelConfig } from "./types";
import { listOleapAccountIds, resolveOleapAccount } from "./types";

const channel = "openclaw-channel-oleap" as const;

function isConfigured(account: OleapConfig): boolean {
  return Boolean(account.host && account.userId && account.token);
}

function parseList(value: string): string[] {
  return value
    .split(/[\n,;]+/g)
    .map((entry) => entry.trim())
    .filter(Boolean);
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

async function noteOleapHelp(prompter: WizardPrompter): Promise<void> {
  await prompter.note(
    [
      "You need Oleap application credentials.",
      "1. Open your Oleap App",
      "2. Go to Settings > Developer > Channel Integration",
      "3. Copy your User ID and Token",
      "4. Note the server host address",
    ].join("\n"),
    "Oleap setup",
  );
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
    ...(input.dmPolicy ? { dmPolicy: input.dmPolicy } : {}),
    ...(input.groupPolicy ? { groupPolicy: input.groupPolicy } : {}),
    ...(input.allowFrom && input.allowFrom.length > 0 ? { allowFrom: input.allowFrom } : {}),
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

    const host = await prompter.text({
      message: "Server host address",
      placeholder: "oleap.example.com",
      initialValue: resolved.host ?? undefined,
      validate: (value) => (String(value ?? "").trim() ? undefined : "Required"),
    });

    const userId = await prompter.text({
      message: "User ID (paste from Oleap App)",
      placeholder: "user-xxxxx",
      initialValue: resolved.userId ?? undefined,
      validate: (value) => (String(value ?? "").trim() ? undefined : "Required"),
    });

    const token = await prompter.text({
      message: "Token (paste from Oleap App)",
      placeholder: "tok-xxxxx",
      initialValue: resolved.token ?? undefined,
      validate: (value) => (String(value ?? "").trim() ? undefined : "Required"),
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

    const dmPolicyValue = await prompter.select({
      message: "Direct message policy",
      options: [
        { label: "Open - anyone can DM", value: "open" },
        { label: "Allowlist - only allowed users", value: "allowlist" },
      ],
      initialValue: resolved.dmPolicy ?? "open",
    });

    let allowFrom: string[] | undefined;
    if (dmPolicyValue === "allowlist") {
      const entry = await prompter.text({
        message: "Allowed user IDs (comma-separated)",
        placeholder: "user1, user2",
      });
      const parsed = parseList(String(entry ?? ""));
      allowFrom = parsed.length > 0 ? parsed : undefined;
    }

    const groupPolicyValue = await prompter.select({
      message: "Group message policy",
      options: [
        { label: "Open - any group can use bot", value: "open" },
        { label: "Allowlist - only allowed groups", value: "allowlist" },
      ],
      initialValue: resolved.groupPolicy ?? "open",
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
        dmPolicy: dmPolicyValue as "open" | "allowlist",
        groupPolicy: groupPolicyValue as "open" | "allowlist",
        allowFrom,
      },
    });

    return { cfg: next, accountId };
  },
};
