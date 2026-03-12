/**
 * Inbound message handler for Oleap Channel
 *
 * Processes incoming messages through:
 * 1. Route resolution
 * 2. Message formatting
 * 3. Session recording
 * 4. Reply dispatch
 */

import { getOleapRuntime } from "./runtime";
import type { HandleOleapMessageParams } from "./types";
import { maskSensitiveData } from "./utils";

export async function handleOleapMessage(params: HandleOleapMessageParams): Promise<void> {
  const { cfg, accountId, data, log, sendFn } = params;
  const rt = getOleapRuntime();

  log?.debug?.("[Oleap] Full Inbound Data: " + JSON.stringify(maskSensitiveData(data)));

  const content = data.content?.trim();
  if (!content) {
    return;
  }

  const isDirect = data.conversationType === "direct";
  const senderId = data.senderId;
  const senderName = data.senderName || "Unknown";
  const groupId = data.conversationId;
  const groupName = data.conversationTitle || "Group";

  const route = rt.channel.routing.resolveAgentRoute({
    cfg,
    channel: "openclaw-channel-oleap",
    accountId,
    peer: { kind: isDirect ? "direct" : "group", id: isDirect ? senderId : groupId },
  });

  const storePath = rt.channel.session.resolveStorePath(cfg.session?.store, {
    agentId: route.agentId,
  });

  const to = isDirect ? senderId : groupId;
  const envelopeOptions = rt.channel.reply.resolveEnvelopeFormatOptions(cfg);
  const previousTimestamp = rt.channel.session.readSessionUpdatedAt({
    storePath,
    sessionKey: route.sessionKey,
  });

  const fromLabel = isDirect ? `${senderName} (${senderId})` : `${groupName} - ${senderName}`;
  const body = rt.channel.reply.formatInboundEnvelope({
    channel: "Oleap",
    from: fromLabel,
    timestamp: data.timestamp,
    body: content,
    chatType: isDirect ? "direct" : "group",
    sender: { name: senderName, id: senderId },
    previousTimestamp,
    envelope: envelopeOptions,
  });

  const ctx = rt.channel.reply.finalizeInboundContext({
    Body: body,
    RawBody: content,
    CommandBody: content,
    From: to,
    To: to,
    SessionKey: route.sessionKey,
    AccountId: accountId,
    ChatType: isDirect ? "direct" : "group",
    ConversationLabel: fromLabel,
    GroupSubject: isDirect ? undefined : groupName,
    SenderName: senderName,
    SenderId: senderId,
    Provider: "openclaw-channel-oleap",
    Surface: "openclaw-channel-oleap",
    MessageSid: data.msgId,
    Timestamp: data.timestamp,
    CommandAuthorized: true,
    OriginatingChannel: "openclaw-channel-oleap",
    OriginatingTo: to,
  });

  await rt.channel.session.recordInboundSession({
    storePath,
    sessionKey: ctx.SessionKey || route.sessionKey,
    ctx,
    updateLastRoute: { sessionKey: route.mainSessionKey, channel: "openclaw-channel-oleap", to, accountId },
    onRecordError: (err: unknown) => {
      log?.error?.(`[Oleap] Failed to record inbound session: ${String(err)}`);
    },
  });

  log?.info?.(`[Oleap] Inbound: from=${senderName} text="${content.slice(0, 50)}..."`);

  // Dispatch reply with buffered block dispatcher
  try {
    await rt.channel.reply.dispatchReplyWithBufferedBlockDispatcher({
      ctx,
      cfg,
      dispatcherOptions: {
        responsePrefix: "",
        deliver: async (payload: any) => {
          try {
            const textToSend = payload.markdown || payload.text;
            if (!textToSend) {
              return;
            }

            const result = await sendFn(data.conversationId, textToSend);
            if (!result.ok) {
              throw new Error(result.error || "Reply send failed");
            }
          } catch (err: any) {
            log?.error?.(`[Oleap] Reply failed: ${err.message}`);
            throw err;
          }
        },
      },
    });
  } catch (dispatchErr: any) {
    log?.error?.(`[Oleap] Dispatch error: ${dispatchErr.message}`);
    throw dispatchErr;
  }
}
