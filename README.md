# Fiat Targets

Set buy and sell alerts for Solana tokens in the currency you think in. Review a fresh Jupiter swap after a target hits and sign it with your wallet.

## Run locally

Use Node.js 22 or later.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The demo works without credentials. Create a target, select **Test an alert**, open **Review swap**, and select **Simulate swap**. The receipt appears in **Activity**. Demo targets are saved in that browser.

```sh
npm test
npm run typecheck
npm run build
```

## Configure live mode

1. Copy the blank `.env.example` to `.env.local` and fill in values there. Set `NEXT_PUBLIC_APP_URL` to the exact app origin used in your browser, or omit it for local tests. Keep the environment file out of Git.
2. Set `DATABASE_URL` to a Postgres connection string and run `npm run db:migrate`. Use the database provider's TLS settings.
3. Set `COINGECKO_API_KEY` to a CoinGecko Pro API key. Start the web app and run `npm run worker` in a separate process. For hosting, use a Next.js-compatible web host and an always-on Node.js process for the worker. Provide the same database and CoinGecko settings to both.
4. For Telegram delivery, provide `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, and `TELEGRAM_WEBHOOK_SECRET`. Call Telegram's [setWebhook](https://core.telegram.org/bots/api#setwebhook) method with the public HTTPS URL ending in `/api/telegram/webhook` and the same `secret_token`. Open **Connect Telegram** in the live workspace and press **Start** in the bot chat.
5. Set `JUPITER_API_KEY` for production rate limits. Connect a supported Solana Wallet Standard wallet, create a target, and wait for a hit to review a quote. Use a small amount when verifying mainnet execution.

## How CoinGecko API is used

The worker subscribes to [CGSimplePrice](https://docs.coingecko.com/websocket/cgsimpleprice) for SOL, JUP, and BONK. It batches USD prices through [Simple Price](https://docs.coingecko.com/reference/simple-price) when the stream is unavailable and derives USD-to-fiat reference rates from [Exchange Rates](https://docs.coingecko.com/reference/exchange-rates). The same USD price and exchange-rate calculation powers alerts and the dashboard. Targets require two fresh observations on the qualifying side. A stale price or rate resets the confirmation streak.

[Market Chart](https://docs.coingecko.com/reference/coins-id-market-chart) powers price history and the historical check in target creation. **Why did it move?** shows the token's USD move, the exchange-rate move, and the combined change since creation. CoinGecko values are market references and can differ from an executable swap quote.

## How Solana is used

Wallet sign-in uses an expiring, single-use signed challenge. The server stores revocable session tokens as hashes and checks target ownership before returning an order. [Jupiter Swap v2](https://developers.jup.ag/docs/swap) provides the quote and transaction. The user signs it in their own wallet. Live swaps use USDC against the chosen token and expose the confirmed signature on the receipt.

The price worker uses a conditional database update to record each hit and queue its Telegram notification together. The alert link opens the owned target in the app for review. If a signed Jupiter submission times out, the target is held for reconciliation to avoid sending a second swap on the same target.
