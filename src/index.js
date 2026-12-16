/**
 * ABA Pay bridge — long-polls Telegram for group messages and forwards
 * each one to WEBHOOK_URL. See README.md and aba-pay-bridge-pln.md.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createForwarder } from './forwarder.js';
import { handleUpdate } from './pipeline.js';

const API = 'https://api.telegram.org';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createTelegram(token) {
  const call = async (method, params = {}, { timeoutMs = 15_000 } = {}) => {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({ ok: false, error_code: res.status, description: 'non-JSON response' }));
    if (!data.ok) {
      const err = new Error(`${method} failed: ${data.error_code ?? res.status} ${data.description ?? ''}`.trim());
      err.errorCode = data.error_code ?? res.status;
      err.description = data.description ?? '';
      throw err;
    }
    return data.result;
  };
  return { call };
}

async function main() {
  const cfg = loadConfig();
  const log = createLogger(cfg.root, 'bridge');
  const tg = createTelegram(cfg.token);
  const forward = createForwarder(cfg);
  const stateFile = resolve(log.logDir, 'state.json');
  const effectiveCfg = { ...cfg };

  log.info('starting', {
    allowed_chat_ids: cfg.allowedChatIds,
    webhook_url: cfg.webhookUrl || '(none — log only)',
    only_aba_notifications: cfg.onlyAbaNotifications,
    poll_timeout_s: cfg.pollTimeoutSeconds,
  });

  // 1) Identify the bot and report group visibility settings.
  let me;
  try {
    me = await tg.call('getMe');
  } catch (err) {
    if (err.errorCode === 401) {
      log.error('Telegram rejected the bot token (401). Check TELEGRAM_BOT_TOKEN in .env');
      process.exit(1);
    }
    throw err;
  }
  log.info('connected', {
    bot: `@${me.username}`,
    id: me.id,
    can_read_all_group_messages: me.can_read_all_group_messages,
    can_join_groups: me.can_join_groups,
  });
  if (!me.can_read_all_group_messages) {
    log.warn(
      'privacy mode is ON: the bot only sees commands (/...) and replies to its own messages. '
      + 'In @BotFather: /setprivacy -> select bot -> Disable, then remove + re-add the bot to the group '
      + '(or make the bot a group admin).',
    );
  }

  // 2) Polling requires no webhook. If one is set, getUpdates would return 409.
  const hookInfo = await tg.call('getWebhookInfo').catch(() => null);
  if (hookInfo?.url) {
    log.warn('a webhook is registered for this bot; deleting it so long-polling works', { url: hookInfo.url });
    await tg.call('deleteWebhook', { drop_pending_updates: false });
  }

  // 3) Resume offset after restarts.
  let offset = 0;
  if (existsSync(stateFile)) {
    try {
      offset = Number(JSON.parse(readFileSync(stateFile, 'utf8')).offset) || 0;
    } catch { offset = 0; }
  }

  // A fixed chat id was given: log its title on first message; also accept
  // group -> supergroup migration ids that Telegram announces.
  let running = true;
  const stop = () => { running = false; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  log.info('listening for updates (Ctrl+C to stop)');
  let backoffMs = 1000;

  while (running) {
    let updates;
    try {
      updates = await tg.call(
        'getUpdates',
        { offset, timeout: cfg.pollTimeoutSeconds, allowed_updates: ['message', 'edited_message'] },
        { timeoutMs: (cfg.pollTimeoutSeconds + 15) * 1000 },
      );
      backoffMs = 1000;
    } catch (err) {
      if (err.errorCode === 401) {
        log.error('Telegram rejected the bot token (401). Stopping.');
        process.exit(1);
      }
      if (err.errorCode === 409) {
        log.error('409 conflict: another process is polling this bot (or a webhook is still set). Stop the other instance and retry.');
      } else {
        log.error('getUpdates failed; retrying', { error: String(err.message || err), backoff_ms: backoffMs });
      }
      await sleep(backoffMs);
      backoffMs = Math.min(backoffMs * 2, 30_000);
      continue;
    }

    for (const update of updates) {
      offset = Math.max(offset, update.update_id + 1);
      try {
        // A group migrating to a supergroup changes the chat id in real life.
        const migrated = update.message?.migrate_to_chat_id;
        if (migrated) {
          log.warn('group migrated to supergroup — put the new id in ALLOWED_CHAT_IDS', { new_chat_id: String(migrated) });
        }
        const result = await handleUpdate(update, effectiveCfg, { forward, log });
        if (result.action === 'skipped') log.info('skipped', { reason: result.reason });
        else if (result.action === 'filtered') log.info('filtered', { reason: result.reason });
      } catch (err) {
        log.error('failed handling update', { update_id: update.update_id, error: String(err?.stack || err) });
      }
    }

    if (updates.length > 0) {
      try {
        writeFileSync(stateFile, JSON.stringify({ offset, saved_at: new Date().toISOString() }), 'utf8');
      } catch (err) {
        log.warn('could not save offset', { error: String(err) });
      }
    }
  }

  log.info('stopped');
}

main().catch((err) => {
  console.error(`[bridge] FATAL ${err?.stack || err}`);
  process.exit(1);
});
