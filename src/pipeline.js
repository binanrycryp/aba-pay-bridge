/**
 * Turns a Telegram Update into the webhook payload described in
 * aba-pay-bridge-pln.md and forwards it. Kept free of Telegram network calls
 * so it can be exercised by tools/selftest.js.
 */

const PAYMENT_KEYWORDS = [
  'aba', 'paid', 'payment', 'received', 'transfer', 'transaction', 'invoice',
  'បង់ប្រាក់', 'បានបង់', 'គណនី', 'ប្រាក់ចូល',
];

function looksLikePayment(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  const hasMoney = /(\$\s*\d[\d,.]*|\b\d[\d,.]*\s*(usd|khr|riel|\$)\b|usd\s*\d)/i.test(text);
  const hasKeyword = PAYMENT_KEYWORDS.some((k) => lower.includes(k));
  return hasMoney && hasKeyword;
}

export function classifyMessage(message) {
  const from = message.from || {};
  const username = from.username || '';
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ');
  const text = message.text ?? message.caption ?? '';

  const senderIsAba = Boolean(from.is_bot) && /aba/i.test(`${username} ${name}`);
  const origin = message.forward_origin || null;
  const originName =
    origin?.sender_user?.username ||
    origin?.sender_user?.first_name ||
    origin?.chat?.username ||
    origin?.chat?.title ||
    origin?.sender_user_name ||
    '';
  const forwardedFromAba = /aba/i.test(originName);
  const paymentText = looksLikePayment(text);

  const messageType = senderIsAba || forwardedFromAba || paymentText ? 'aba_notification' : 'group_message';

  return {
    messageType,
    text,
    signals: { senderIsAba, forwardedFromAba, paymentText },
    sender: {
      id: from.id ?? null,
      is_bot: Boolean(from.is_bot),
      username: username || null,
      first_name: from.first_name ?? null,
      name: name || null,
    },
    forwardOrigin: origin
      ? { type: origin.type ?? null, name: originName || null, date: origin.date ?? null }
      : null,
  };
}

export function buildPayload(message, chat, { messageType = null, receivedAt = new Date() } = {}) {
  const info = classifyMessage(message);
  return {
    // Required contract from the plan
    source: 'telegram',
    message_type: messageType ?? info.messageType,
    chat_id: String(chat.id),
    message_id: message.message_id,
    text: info.text,
    // Diagnostic extras (useful when proving what actually arrived)
    sender: info.sender,
    forward_origin: info.forwardOrigin,
    chat_title: chat.title ?? null,
    message_date: message.date ? new Date(message.date * 1000).toISOString() : null,
    received_at: receivedAt.toISOString(),
    signals: info.signals,
  };
}

/**
 * @param {object} update  Telegram Update
 * @param {object} cfg     config from loadConfig()
 * @param {{ forward: Function, log: object }} deps
 */
export async function handleUpdate(update, cfg, deps) {
  const { forward, log } = deps;

  // Raw record first: proves what Telegram actually delivered.
  log.appendJsonl('updates.jsonl', { received_at: new Date().toISOString(), update });

  const message = update.message
    || update.edited_message
    || update.channel_post
    || update.edited_channel_post;
  if (!message) {
    return { action: 'skipped', reason: 'update has no message (join/leave/reaction/…)' };
  }

  const chat = message.chat || { id: null };
  if (cfg.allowedChatIds.length > 0 && !cfg.allowedChatIds.includes(String(chat.id))) {
    log.info('ignored message from unlisted chat', { chat_id: String(chat.id), chat_title: chat.title });
    return { action: 'skipped', reason: 'chat not in ALLOWED_CHAT_IDS', chat_id: String(chat.id) };
  }

  const payload = buildPayload(message, chat);
  const who = payload.sender.username ? `@${payload.sender.username}` : payload.sender.name || 'unknown';
  const preview = payload.text.replace(/\s+/g, ' ').slice(0, 120);

  log.info('message received', {
    chat_id: payload.chat_id,
    message_id: payload.message_id,
    sender: who,
    is_bot: payload.sender.is_bot,
    type: payload.message_type,
    preview,
  });

  if (cfg.onlyAbaNotifications && payload.message_type !== 'aba_notification') {
    return { action: 'filtered', reason: 'not an ABA notification', payload };
  }

  if (!cfg.webhookUrl) {
    log.warn('WEBHOOK_URL is empty; message logged only (no forward)');
    return { action: 'logged', reason: 'no webhook configured', payload };
  }

  const result = await forward(payload);
  if (result.ok) {
    log.info('forwarded', { message_id: payload.message_id, status: result.status, attempts: result.attempts });
    log.appendJsonl('forwarded.jsonl', {
      at: new Date().toISOString(), ok: true, status: result.status, attempts: result.attempts, payload,
    });
    return { action: 'forwarded', payload, result };
  }

  log.error('forward failed', { message_id: payload.message_id, error: result.error, status: result.status });
  log.appendJsonl('forwarded.jsonl', {
    at: new Date().toISOString(), ok: false, status: result.status ?? null, error: result.error, payload,
  });
  return { action: 'forward_failed', payload, result };
}
