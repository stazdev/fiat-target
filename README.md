# Fiat Targets

Set buy and sell alerts for Solana tokens in the currency you think in. Review a fresh Jupiter swap after a target hits and sign it with your wallet.

**Live app:** https://fiat-target-production.up.railway.app/

## Run locally

Use Node.js 22 or later. Copy `.env.example` to `.env.local` if it does not already exist, then add your CoinGecko Pro key as `COINGECKO_API_KEY`.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000) to see real CoinGecko prices and history. Postgres is needed for wallet sign-in and saved targets. The worker is needed for background target checks.

```sh
npm test
npm run typecheck
npm run build
```

## Configure targets, alerts, and swaps

Keep credentials in the ignored `.env.local` file or in the hosting provider's environment settings. Restart the app and worker after changing their settings.

1. For `DATABASE_URL`, open your Supabase project and choose **Connect → Session pooler** for an IPv4-compatible Postgres URI. Replace the password placeholder with your database password and use the provider's TLS settings. Run `npm run db:migrate`. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Run `npm run worker` in a separate terminal. For deployment, use a Next.js-compatible host and an always-on Node.js worker. Provide the same Postgres and CoinGecko settings to both.
3. For Telegram, send `/newbot` to [BotFather](https://t.me/BotFather). Save the token as `TELEGRAM_BOT_TOKEN` and the bot username as `TELEGRAM_BOT_USERNAME`. Run `openssl rand -hex 32` to make your own `TELEGRAM_WEBHOOK_SECRET`. Set `NEXT_PUBLIC_APP_URL` to your app's public HTTPS origin and register the webhook as described below. [Telegram bot setup](https://core.telegram.org/bots/tutorial)
4. For `JUPITER_API_KEY`, create a team and generate a key in the Jupiter Developer Portal. Jupiter also permits keyless requests at a lower rate for testing. Connect your Solana wallet and review a quote after a target hits. [Jupiter setup](https://developers.jup.ag/docs/portal/setup)

### Register the Telegram webhook

With the app running at its public HTTPS URL, use the following command to call Telegram's [setWebhook](https://core.telegram.org/bots/api#setwebhook) endpoint with the values from `.env.local`.

```sh
node --env-file=.env.local --input-type=module <<'JS'
const { NEXT_PUBLIC_APP_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET } = process.env;
if (!NEXT_PUBLIC_APP_URL || !TELEGRAM_BOT_TOKEN || !TELEGRAM_WEBHOOK_SECRET) {
  throw new Error("Set the app URL, bot token, and webhook secret in .env.local.");
}
const url = new URL("/api/telegram/webhook", NEXT_PUBLIC_APP_URL);
if (url.protocol !== "https:") throw new Error("Telegram requires a public HTTPS app URL.");
const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: url.href, secret_token: TELEGRAM_WEBHOOK_SECRET }),
});
if (!response.ok || !(await response.json()).ok) {
  throw new Error(`Telegram registration failed (HTTP ${response.status}).`);
}
console.log("Telegram webhook registered.");
JS
```

Open **Connect Telegram** in the app and press **Start** in the bot chat.

## Try it with demo mode

Connect a wallet and Telegram, choose **New target**, and turn on **Demo mode**. The server sets the target 0.2% past the live price, on the side that already meets it, so it hits on the next two fresh price updates. The Telegram alert, labeled as a demo, usually arrives within a minute. Demo targets still open a real Jupiter swap, so the form suggests a small amount, such as 0.01 SOL.

### Wallet note

Solflare currently blocks swaps on the hosted app with a "Scam site detected" warning. The domain isn't on Solflare's public blocklists, so this looks like an automated flag on the shared Railway domain. Use Phantom or Backpack to test swaps. Phantom swaps are tested on mainnet ([example](https://solscan.io/tx/3WoAxw9xeZP35N4MAC3apEqhJ5Z77cpywENcDFkCAjcZX3KuFv6Ax9vXdzzCQATZXBDDD3a9uqbJiQpk9G2Lqhnf)). Wallet sign-in, targets, and Telegram alerts work in any wallet. Every swap is a standard Jupiter transaction that needs only your signature, and the app never holds funds or keys.

## How CoinGecko API is used

The worker subscribes to [CGSimplePrice](https://docs.coingecko.com/websocket/cgsimpleprice) for SOL, JUP, and BONK. It batches USD prices through [Simple Price](https://docs.coingecko.com/reference/simple-price) when the stream is unavailable and derives USD-to-fiat reference rates from [Exchange Rates](https://docs.coingecko.com/reference/exchange-rates). The same USD price and exchange-rate calculation powers alerts and the dashboard. Targets require two fresh observations on the qualifying side. A stale price or rate resets the confirmation streak.

[Market Chart](https://docs.coingecko.com/reference/coins-id-market-chart) powers price history and the reality check in target creation. It fetches 90 days of history in the chosen currency and reports how many of those days the target price was reached, for example "Reached on 14 of the last 90 days." **Why did it move?** shows the token's USD move, the exchange-rate move, and the combined change since creation. CoinGecko values are market references and can differ from an executable swap quote.

## How Solana is used

Wallet sign-in uses an expiring, single-use signed challenge. The server stores revocable session tokens as hashes and checks target ownership before returning an order. [Jupiter Swap v2](https://developers.jup.ag/docs/swap) provides the quote and transaction. The user signs it in their own wallet. Live swaps use USDC against the chosen token and expose the confirmed signature on the receipt.

The price worker uses a conditional database update to record each hit and queue its Telegram notification together. The alert link opens the owned target in the app for review. If a signed Jupiter submission times out, the target is held for reconciliation to avoid sending a second swap on the same target.
