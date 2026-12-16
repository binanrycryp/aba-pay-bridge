/** Preflight: verifies the token, bot group settings and access to each chat id. */
import { loadConfig } from '../src/config.js';

const API = 'https://api.telegram.org';
const call = async (token, method, params = {}) => {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({ ok: false, description: 'non-JSON response' }));
  return data;
};

const cfg = loadConfig();
let failed = false;

const me = await call(cfg.token, 'getMe');
if (!me.ok) {
  console.log(`FAIL getMe: ${me.error_code} ${me.description}`);
  process.exit(1);
}
const bot = me.result;
console.log(`OK   token valid — bot @${bot.username} (id ${bot.id})`);
console.log(`     can_read_all_group_messages: ${bot.can_read_all_group_messages}${bot.can_read_all_group_messages ? '' : '  <- privacy mode ON, see README'}`);

const hook = await call(cfg.token, 'getWebhookInfo');
if (hook.ok && hook.result?.url) {
  console.log(`WARN webhook registered (${hook.result.url}) — the bridge deletes it at startup to use polling`);
} else {
  console.log('OK   no webhook registered (long-polling available)');
}

if (cfg.allowedChatIds.length === 0) console.log('WARN ALLOWED_CHAT_IDS is empty — every chat will be accepted');

for (const id of cfg.allowedChatIds) {
  const chat = await call(cfg.token, 'getChat', { chat_id: id });
  if (chat.ok) {
    const c = chat.result;
    console.log(`OK   chat ${id}: type=${c.type} title=${JSON.stringify(c.title ?? c.username ?? c.first_name ?? '')}`);
  } else {
    failed = true;
    console.log(`FAIL chat ${id}: ${chat.error_code} ${chat.description}`);
  }
}

console.log(cfg.webhookUrl ? `OK   webhook target: ${cfg.webhookUrl}` : 'WARN WEBHOOK_URL is empty — messages will only be logged');
if (cfg.webhookUrl && /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(cfg.webhookUrl)) {
  console.log('     (local target — run `npm run receiver` in another terminal before the bridge)');
}

process.exit(failed ? 1 : 0);
