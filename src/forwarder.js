/** Sends a payload to WEBHOOK_URL with a small retry/backoff. */

const ATTEMPTS = 3;
const TIMEOUT_MS = 10_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createForwarder({ webhookUrl, webhookSecret }, { fetchImpl = fetch } = {}) {
  return async function forward(payload) {
    if (!webhookUrl) return { ok: false, error: 'WEBHOOK_URL not configured', attempts: 0 };

    const headers = { 'content-type': 'application/json', 'user-agent': 'aba-pay-bridge/0.1' };
    if (webhookSecret) headers['x-bridge-secret'] = webhookSecret;

    let last = { ok: false, error: 'unknown', status: null, attempts: 0 };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const res = await fetchImpl(webhookUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const bodyText = await res.text().catch(() => '');
        if (res.ok) return { ok: true, status: res.status, attempts: attempt, response: bodyText.slice(0, 500) };
        last = { ok: false, status: res.status, error: `HTTP ${res.status} ${bodyText.slice(0, 200)}`, attempts: attempt };
        // 4xx (except 408/429) will not succeed on retry.
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break;
      } catch (err) {
        last = { ok: false, status: null, error: String(err?.message || err), attempts: attempt };
      }
      if (attempt < ATTEMPTS) await sleep(500 * attempt);
    }
    return last;
  };
}
