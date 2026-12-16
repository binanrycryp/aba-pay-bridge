<p align="center">
  <a href="https://mengleap.pkay.fun">
    <picture>
      <source srcset="github/aba-pay-bridge-lg.png" media="(prefers-color-scheme: dark)">
      <source srcset="github/logo.png" media="(prefers-color-scheme: light)">
      <img src=".github/aba-pay-bridge-lg.png" alt="Aba Pay Bridge" width="120">
    </picture>
  </a>
</p>

<p align="center">ABA Pay Bridge</p>
  </a>
</p>


Utilize the features offered by ABA Mechain by connecting the official ABA bot to a group; the group should include the 'ABA Pay Bridge' bot, which is designed to capture messages sent by ABA


## Configuration (`.env`)

Already created and git-ignored; see `.env.example` for the template.

| Key | Meaning |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Token from @BotFather |
| `ALLOWED_CHAT_IDS` | Comma-separated chat ids to accept, e.g. `-5442659881`. Empty = accept all |
| `WEBHOOK_URL` | Target endpoint. Empty = log only |
| `WEBHOOK_SECRET` | Optional; sent as `X-Bridge-Secret` so the receiver can verify the call |
| `POLL_TIMEOUT_SECONDS` | Long-poll timeout (default 25) |
| `ONLY_ABA_NOTIFICATIONS` | `true` = forward only messages classified as ABA notifications |

## Run

```bash
npm run check       # 1. preflight (token, chat access, settings)
npm run receiver    # 2. terminal A: local webhook at http://127.0.0.1:4000/webhook
npm run start       # 3. terminal B: the bridge
npm run selftest    # optional: 15 offline checks of the pipeline + receiver
```

Point `WEBHOOK_URL` at any other endpoint (ngrok, webhook.site, your service) to forward there.

## Testing procedure

1. **Connectivity** — `npm run start` should print `connected {"bot":"@…","can_read_all_group_messages":…}`
   and `listening for updates`.
2. **Normal group message** — send `hello` in the group as a human. Terminal B should print
   `message received … type: group_message` and the receiver should print the payload.
3. **ABA bot message** — trigger an ABA Pay notification into the group (e.g. a small real
   payment or whatever the merchant flow uses). Terminal B should print `type: aba_notification`.
   If nothing appears in Terminal B for the ABA message but step 2 worked, the bot-to-bot
   limitation below is the cause — not the forwarder.
4. **Evidence** — every raw Telegram update is in `logs/updates.jsonl`, every forward attempt
   in `logs/forwarded.jsonl`, every received payload in `logs/webhook-received.jsonl`.

Classifying a message as `aba_notification` happens when any of these holds:
the sender is a bot whose username/name contains "aba", a forward origin mentions "aba", or
the text contains an amount plus a payment keyword. Everything else is `group_message`.
Set `ONLY_ABA_NOTIFICATIONS=true` to forward only the former.

## Expected webhook payload

```json
{
  "source": "telegram",
  "message_type": "aba_notification",
  "chat_id": "-5442659881",
  "message_id": 101,
  "text": "ABA Bank: You received $12.50 from ...",
  "sender": { "id": 777, "is_bot": true, "username": "ABAPayBot", "first_name": "ABA Pay", "name": "ABA Pay" },
  "forward_origin": null,
  "chat_title": "ABA Pay Bridge",
  "message_date": "2026-12-16T04:05:24.000Z",
  "received_at": "2026-12-16T04:05:24.542Z",
  "signals": { "senderIsAba": true, "forwardedFromAba": false, "paymentText": true }
}
```

The first five fields are the contract from the plan; the rest are diagnostics.

## Two Telegram rules that decide whether this POC can work

1. **Privacy mode (action needed on your bot).** `npm run check` reports
   `can_read_all_group_messages: false` for `@abapaybridgebot`, so right now it only sees
   commands and replies to it. Fix it in one of two ways:
   - **@BotFather** → `/setprivacy` → select the bot → **Disable**, then remove and re-add the
     bot to the group (Telegram only applies the change on re-join), **or**
   - make the bot a **group admin** (admin bots receive all group messages).

   Re-run `npm run check` to confirm it shows `true`.

2. **Bot-to-bot messages (the plan's known limitation).** Telegram does not deliver messages
   sent by *other bots* to bots. ABA's notifications come from a bot, so even with privacy mode
   disabled, `getUpdates` is very likely to never contain them while human messages do.
   If that happens, record it: step 2 passes, step 3 stays empty, `logs/updates.jsonl` contains
   only human messages. A workaround outside this POC's scope would be a user account
   (MTProto) reader or an official ABA/Khmer Gateway integration.

## Coffee fund

```bash
Solana : 4buPWPRvpMKXcn1TFzsZUutK1jvHEZuoAH7jgpT4xKMu

Ethereum : 0x6ee335be826b12db0c2ae8601fa166795a91f488

BNB Chain : 0x6ee335be826b12db0c2ae8601fa166795a91f488

# Thanks for buying me a coffee!
```
