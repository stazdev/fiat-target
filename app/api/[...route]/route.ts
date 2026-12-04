import { randomUUID } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { z } from "zod";
import { getHistory } from "../../../lib/coingecko";
import { db, targetFromRow, type TargetRow } from "../../../lib/db";
import { amountUnits, CURRENCY_LIST, demoThreshold, freshPrice, TOKEN_LIST, tokens } from "../../../lib/market";
import { configuredOrigin, trustedRequestOrigin } from "../../../lib/origin";
import { digest, endSession, HttpError, loadMarket, randomToken, requireWallet, sameSecret, sessionWallet, startSession, walletQuery } from "../../../lib/server";
import { executeSwap, quoteSwap } from "../../../lib/swap";

type Context = { params: Promise<{ route: string[] }> };
export const maxDuration = 90;
const tokenSchema = z.enum(TOKEN_LIST);
const currencySchema = z.enum(CURRENCY_LIST);
const inputSchema = z.object({ token: tokenSchema, currency: currencySchema, direction: z.enum(["sell", "buy"]),
  threshold: z.number().positive().max(1e12), amount: z.string().max(20), demo: z.boolean().optional() });
const json = (data: unknown) => Response.json(data, { headers: { "Cache-Control": "no-store" } });

function address(value: unknown) {
  const wallet = z.string().min(32).max(44).parse(value);
  try { return new PublicKey(wallet).toBase58(); }
  catch { throw new HttpError(400, "Invalid Solana wallet address."); }
}

function fail(error: unknown) {
  const headers = { "Cache-Control": "no-store" };
  if (error instanceof HttpError) return Response.json({ error: error.message, code: error.code, appUrl: error.appUrl }, { status: error.status, headers });
  if (error instanceof z.ZodError || error instanceof SyntaxError) return Response.json({ error: "Check the values and try again." }, { status: 400, headers });
  console.error("API request failed", error instanceof Error ? error.name : "unknown");
  return Response.json({ error: "The service is temporarily unavailable. Try again shortly." }, { status: 503, headers });
}

async function ownedTarget(id: string, wallet: string) {
  const result = await db().query<TargetRow>("SELECT * FROM targets WHERE id = $1 AND wallet_address = $2", [z.uuid().parse(id), wallet]);
  if (!result.rows[0]) throw new HttpError(404, "Target not found.");
  return result.rows[0];
}

export async function GET(request: Request, context: Context) {
  const [route, id] = (await context.params).route;
  try {
    if (route === "market") return json(await loadMarket());
    if (route === "history") {
      const params = new URL(request.url).searchParams;
      const token = tokenSchema.parse(params.get("token"));
      const currency = currencySchema.parse(params.get("currency"));
      const days = z.enum(["1", "7", "30", "90"]).parse(params.get("days"));
      return json(await getHistory(token, currency, Number(days)));
    }
    if (route === "session") {
      const wallet = await sessionWallet();
      if (!wallet) {
        const ready = Boolean(process.env.DATABASE_URL && process.env.COINGECKO_API_KEY);
        if (ready) await walletQuery("SELECT 1 FROM auth_challenges LIMIT 0");
        return json({ wallet: null, telegram: false, ready });
      }
      const result = await walletQuery<{ telegram_chat_id: string | null }>("SELECT telegram_chat_id FROM users WHERE wallet_address = $1", [wallet]);
      return json({ wallet, telegram: Boolean(result.rows[0]?.telegram_chat_id), ready: Boolean(process.env.COINGECKO_API_KEY) });
    }
    if (route === "targets") {
      const wallet = await requireWallet();
      if (id) return json(targetFromRow(await ownedTarget(id, wallet)));
      const result = await db().query<TargetRow>("SELECT * FROM targets WHERE wallet_address = $1 ORDER BY created_at DESC", [wallet]);
      return json(result.rows.map(targetFromRow));
    }
    throw new HttpError(404, "Endpoint not found.");
  } catch (error) { return fail(error); }
}

async function telegramWebhook(request: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !sameSecret(request.headers.get("x-telegram-bot-api-secret-token") ?? "", secret)) throw new HttpError(403, "Invalid webhook.");
  const update = await request.json();
  const text = typeof update.message?.text === "string" ? update.message.text : "";
  const code = /^\/start\s+([A-Za-z0-9_-]{43})$/.exec(text.trim())?.[1];
  const chat = update.message?.chat;
  if (code && chat?.type === "private" && Number.isSafeInteger(chat.id)) {
    await db().query(`WITH linked AS (DELETE FROM telegram_links WHERE code_hash = $1 AND expires_at > now() RETURNING wallet_address)
      UPDATE users SET telegram_chat_id = $2 FROM linked WHERE users.wallet_address = linked.wallet_address
      AND NOT EXISTS (SELECT 1 FROM users existing WHERE existing.telegram_chat_id = $2 AND existing.wallet_address != linked.wallet_address)`,
      [digest(code), String(chat.id)]);
  }
  return json({ ok: true });
}

async function checkTelegramWebhook(botToken: string) {
  const origin = configuredOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (!origin?.startsWith("https://")) {
    throw new HttpError(503, "Set a public HTTPS app URL before connecting Telegram.", "telegram_unavailable");
  }
  const webhook = new URL("/api/telegram/webhook", origin);
  try {
    const [registration, callback] = await Promise.all([
      fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) }),
      fetch(webhook, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", redirect: "error", signal: AbortSignal.timeout(5000) }),
    ]);
    const info = await registration.json();
    if (!registration.ok || !info.ok || info.result?.url !== webhook.href) {
      throw new HttpError(503, "The bot webhook needs to be registered for the current app URL.", "telegram_unavailable");
    }
    if (callback.status !== 403 || (await callback.json()).error !== "Invalid webhook.") throw new Error("Webhook callback unavailable.");
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "The public app URL is unreachable. Try again once the tunnel or hosted app is back online.", "telegram_unavailable");
  }
}

export async function POST(request: Request, context: Context) {
  const [route, action, operation] = (await context.params).route;
  try {
    if (route === "telegram" && action === "webhook") return await telegramWebhook(request);
    const origin = trustedRequestOrigin(request, process.env.NEXT_PUBLIC_APP_URL);
    if (!origin) throw new HttpError(403, "Open Fiat Targets from its current app link and try again.", "origin_mismatch",
      configuredOrigin(process.env.NEXT_PUBLIC_APP_URL));
    if (route === "auth") {
      if (action === "logout") { await endSession(); return json({ ok: true }); }
      if (!process.env.DATABASE_URL) throw new HttpError(503, "Wallet sign-in is available once the database is configured.");
      const body = await request.json();
      const wallet = address(body.wallet);
      if (action === "challenge") {
        const nonce = randomToken();
        const issued = new Date().toISOString();
        const message = `${new URL(origin).host} wants you to sign in to Fiat Targets.\n\nWallet: ${wallet}\nOrigin: ${origin}\nNonce: ${nonce}\nIssued: ${issued}\n\nThis message does not authorize a transaction.`;
        await walletQuery("INSERT INTO auth_challenges VALUES ($1, $2, $3, now() + interval '5 minutes')", [nonce, wallet, message]);
        return json({ nonce, message });
      }
      if (action === "verify") {
        const { nonce, signature } = z.object({ nonce: z.string().length(43), signature: z.string().min(80).max(90) }).parse(body);
        const result = await walletQuery<{ message: string }>(`DELETE FROM auth_challenges WHERE nonce = $1 AND wallet_address = $2
          AND expires_at > now() RETURNING message`, [nonce, wallet]);
        const message = result.rows[0]?.message;
        let bytes: Uint8Array;
        try { bytes = bs58.decode(signature); } catch { throw new HttpError(400, "Invalid wallet signature."); }
        if (!message || !message.includes(`\nOrigin: ${origin}\n`) || bytes.length !== 64 ||
          !nacl.sign.detached.verify(new TextEncoder().encode(message), bytes, new PublicKey(wallet).toBytes())) {
          throw new HttpError(401, "Request a new sign-in message and sign it in the wallet you selected.", "wallet_verification");
        }
        await walletQuery("INSERT INTO users (wallet_address) VALUES ($1) ON CONFLICT DO NOTHING", [wallet]);
        await startSession(wallet, origin);
        return json({ wallet });
      }
    }
    const wallet = await requireWallet();
    if (route === "targets" && !action) {
      const input = inputSchema.parse(await request.json());
      if (!amountUnits(input.amount, input.direction === "sell" ? tokens[input.token].decimals : 6)) throw new HttpError(400, "Enter a valid swap amount.");
      const market = await loadMarket();
      const sample = freshPrice(market, input.token, input.currency);
      if (!sample) throw new HttpError(409, "Prices are delayed. Try again once the feed is fresh.");
      const demo = input.demo === true;
      const threshold = demo ? demoThreshold(input.direction, sample.fiat) : input.threshold;
      const result = await db().query<TargetRow>(`INSERT INTO targets (id, wallet_address, token, currency, direction, threshold, amount, base_usd, base_rate, demo)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [randomUUID(), wallet, input.token, input.currency, input.direction, threshold, input.amount, sample.usd, sample.rate, demo]);
      return json(targetFromRow(result.rows[0]));
    }
    if (route === "targets" && action && operation) {
      const target = await ownedTarget(action, wallet);
      if (operation === "quote") return json(await quoteSwap(target));
      if (operation === "execute") {
        const body = z.object({ requestId: z.string().min(1).max(200), signedTransaction: z.string().min(1).max(4096) }).parse(await request.json());
        return json(await executeSwap(target, body.requestId, body.signedTransaction));
      }
      if (operation === "cancel" || operation === "rearm") {
        const status = operation === "cancel" ? "cancelled" : "armed";
        const allowed = operation === "cancel" ? ["armed", "hit"] : ["hit", "cancelled"];
        const result = await db().query<TargetRow>(`UPDATE targets SET status = $2, hit_at = NULL, hit_price = NULL, match_count = 0, sample_version = 0
          WHERE id = $1 AND status = ANY($3)
          AND NOT EXISTS (SELECT 1 FROM swap_orders WHERE target_id = $1 AND submitted) RETURNING *`, [target.id, status, allowed]);
        if (!result.rowCount) throw new HttpError(409, "The target has changed or a swap is awaiting confirmation.");
        await db().query("UPDATE alert_jobs SET state='failed' WHERE target_id=$1 AND state='pending'", [target.id]);
        await db().query("DELETE FROM swap_orders WHERE target_id=$1 AND NOT submitted", [target.id]);
        return json(targetFromRow(result.rows[0]));
      }
    }
    if (route === "telegram" && action === "link") {
      const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, "");
      const botToken = process.env.TELEGRAM_BOT_TOKEN;
      if (!bot || !/^\w+$/.test(bot) || !botToken || !process.env.TELEGRAM_WEBHOOK_SECRET) {
        throw new HttpError(503, "Telegram delivery has not been configured.", "telegram_unavailable");
      }
      await checkTelegramWebhook(botToken);
      const code = randomToken();
      const result = await db().query<{ expires_at: Date }>(`INSERT INTO telegram_links VALUES ($1, $2, now() + interval '10 minutes')
        ON CONFLICT (wallet_address) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at RETURNING expires_at`, [digest(code), wallet]);
      return json({ url: `https://t.me/${bot}?start=${code}`, expiresAt: result.rows[0].expires_at.toISOString() });
    }
    if (route === "telegram" && action === "unlink") {
      await db().query("UPDATE users SET telegram_chat_id = NULL WHERE wallet_address = $1", [wallet]);
      await db().query("DELETE FROM telegram_links WHERE wallet_address = $1", [wallet]);
      return json({ ok: true });
    }
    if (route === "account" && action === "delete") {
      await db().query("DELETE FROM users WHERE wallet_address = $1", [wallet]);
      await endSession();
      return json({ ok: true });
    }
    throw new HttpError(404, "Endpoint not found.");
  } catch (error) { return fail(error); }
}
