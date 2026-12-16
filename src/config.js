import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Minimal .env parser: KEY=VALUE lines, # comments, optional quotes. */
function parseEnvFile(file) {
  const out = {};
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadConfig({ envFile = resolve(ROOT, '.env'), overrides = {} } = {}) {
  const fileEnv = existsSync(envFile) ? parseEnvFile(envFile) : {};
  const env = { ...fileEnv, ...process.env, ...overrides };

  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is missing (set it in .env)');

  const chatIds = (env.ALLOWED_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const pollTimeout = Number(env.POLL_TIMEOUT_SECONDS ?? 25);
  const webhookUrl = (env.WEBHOOK_URL || '').trim();

  return {
    root: ROOT,
    token,
    allowedChatIds: chatIds,
    webhookUrl,
    webhookSecret: (env.WEBHOOK_SECRET || '').trim(),
    pollTimeoutSeconds: Number.isFinite(pollTimeout) ? Math.min(50, Math.max(0, pollTimeout)) : 25,
    onlyAbaNotifications: String(env.ONLY_ABA_NOTIFICATIONS || '').toLowerCase() === 'true',
  };
}
