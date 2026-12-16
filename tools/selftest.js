/**
 * End-to-end self-test without Telegram: feeds synthetic updates through the
 * real pipeline + forwarder into a real local HTTP receiver and checks the
 * payloads that arrive. Run: npm run selftest
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { createForwarder } from '../src/forwarder.js';
import { handleUpdate } from '../src/pipeline.js';
import { createReceiver } from './webhook-receiver.js';

const GROUP_ID = '-5442659881';
const OTHER_GROUP_ID = '-1009999999999';

const receiver = createReceiver({ port: 0 });
const { port } = await receiver.ready;

const scratch = mkdtempSync(join(tmpdir(), 'aba-bridge-test-'));
const log = createLogger(scratch, 'selftest');
const cfg = loadConfig({
  overrides: {
    ALLOWED_CHAT_IDS: GROUP_ID,
    WEBHOOK_URL: `http://127.0.0.1:${port}/webhook`,
    WEBHOOK_SECRET: 'test-secret',
    ONLY_ABA_NOTIFICATIONS: 'false',
  },
});
const forward = createForwarder(cfg);

const now = Math.floor(Date.now() / 1000);
const updates = [
  {
    update_id: 1,
    message: {
      message_id: 101,
      date: now,
      chat: { id: Number(GROUP_ID), title: 'ABA Pay test group', type: 'group' },
      from: { id: 777, is_bot: true, username: 'ABAPayBot', first_name: 'ABA Pay' },
      text: 'ABA Bank: You received $12.50 from SOKHA CHAN (USD). Ref: ABA123456. Balance: $120.00',
    },
  },
  {
    update_id: 2,
    message: {
      message_id: 102,
      date: now,
      chat: { id: Number(GROUP_ID), title: 'ABA Pay test group', type: 'group' },
      from: { id: 888, is_bot: false, username: 'kaze', first_name: 'Kaze' },
      text: 'hello group, testing the bridge',
    },
  },
  {
    update_id: 3,
    message: {
      message_id: 103,
      date: now,
      chat: { id: Number(OTHER_GROUP_ID), title: 'Some other group', type: 'supergroup' },
      from: { id: 888, is_bot: false, username: 'kaze', first_name: 'Kaze' },
      text: 'should be ignored',
    },
  },
  {
    update_id: 4,
    message: {
      message_id: 104,
      date: now,
      chat: { id: Number(GROUP_ID), title: 'ABA Pay test group', type: 'group' },
      from: { id: 777, is_bot: true, username: 'ABAPayBot', first_name: 'ABA Pay' },
      caption: 'ABA Bank: payment received $5.00',
      photo: [{ file_id: 'x', width: 10, height: 10 }],
    },
  },
];

const results = [];
for (const u of updates) results.push(await handleUpdate(u, cfg, { forward, log }));

await new Promise((r) => setTimeout(r, 100));
await receiver.close();
rmSync(scratch, { recursive: true, force: true });

const checks = [];
const check = (name, cond, detail = '') => checks.push({ name, pass: Boolean(cond), detail });
const got = receiver.received.map((r) => r.payload);

check('receiver got 3 payloads (other chat ignored)', got.length === 3, `got ${got.length}`);
check('result actions: forwarded, forwarded, skipped, forwarded',
  results.map((r) => r.action).join(',') === 'forwarded,forwarded,skipped,forwarded',
  results.map((r) => r.action).join(','));

const aba = got[0] || {};
check('ABA message classified as aba_notification', aba.message_type === 'aba_notification', aba.message_type);
check('payload has required fields', ['source', 'message_type', 'chat_id', 'message_id', 'text'].every((k) => k in aba));
check('source is telegram', aba.source === 'telegram');
check('chat_id is the configured group (string)', aba.chat_id === GROUP_ID, aba.chat_id);
check('message_id preserved', aba.message_id === 101, String(aba.message_id));
check('text matches original', typeof aba.text === 'string' && aba.text.startsWith('ABA Bank: You received $12.50'));
check('sender marks bot + username', aba.sender?.is_bot === true && aba.sender?.username === 'ABAPayBot');

const human = got[1] || {};
check('human message classified as group_message', human.message_type === 'group_message', human.message_type);
check('human text preserved', human.text === 'hello group, testing the bridge');
check('human sender is not a bot', human.sender?.is_bot === false && human.sender?.username === 'kaze');

const photo = got[2] || {};
check('photo caption used as text', photo.text === 'ABA Bank: payment received $5.00', photo.text);

const secretHeaderOk = receiver.received.every((r) => r.secret_present === true);
check('X-Bridge-Secret header was sent', secretHeaderOk);

// Forwarder behaviour when the endpoint is down: should fail after 3 attempts.
const deadForward = createForwarder({ webhookUrl: 'http://127.0.0.1:1/webhook', webhookSecret: '' });
const dead = await deadForward({ probe: true });
check('forwarder reports failure when endpoint is unreachable', dead.ok === false && dead.attempts === 3, JSON.stringify(dead));

let failCount = 0;
for (const c of checks) {
  if (!c.pass) failCount++;
  console.log(`${c.pass ? 'PASS' : 'FAIL'} ${c.name}${c.detail && !c.pass ? `  (${c.detail})` : ''}`);
}
console.log(`\n${checks.length - failCount}/${checks.length} checks passed`);
process.exit(failCount ? 1 : 0);
