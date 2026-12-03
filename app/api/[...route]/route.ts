import { randomUUID } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { z } from "zod";
import { getHistory } from "../../../lib/coingecko";
import { db, targetFromRow, type TargetRow } from "../../../lib/db";
import { amountUnits, CURRENCY_LIST, freshPrice, TOKEN_LIST, tokens } from "../../../lib/market";
import { digest, endSession, HttpError, loadMarket, publicOrigin, randomToken, requireWallet, sameSecret, sessionWallet, startSession } from "../../../lib/server";
import { executeSwap, quoteSwap } from "../../../lib/swap";

type Context = { params: Promise<{ route: string[] }> };
export const maxDuration = 90;
const tokenSchema = z.enum(TOKEN_LIST);
const currencySchema = z.enum(CURRENCY_LIST);
const inputSchema = z.object({ token: tokenSchema, currency: currencySchema, direction: z.enum(["sell", "buy"]),
  threshold: z.number().positive().max(1e12), amount: z.string().max(20) });
const json = (data: unknown) => Response.json(data, { headers: { "Cache-Control": "no-store" } });

function address(value: unknown) {
  const wallet = z.string().min(32).max(44).parse(value);
  try { return new PublicKey(wallet).toBase58(); }
  catch { throw new HttpError(400, "Invalid Solana wallet address."); }
}

function fail(error: unknown) {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof z.ZodError || error instanceof SyntaxError) return Response.json({ error: "Check the values and try again." }, { status: 400 });
  console.error("API request failed", error instanceof Error ? error.name : "unknown");
  return Response.json({ error: "The service is temporarily unavailable." }, { status: 503 });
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
      if (!wallet) return json({ wallet: null, telegram: false, ready: Boolean(process.env.DATABASE_URL && process.env.COINGECKO_API_KEY) });
      const result = await db().query<{ telegram_chat_id: string | null }>("SELECT telegram_chat_id FROM users WHERE wallet_address = $1", [wallet]);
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
  const code = /^\/start ([A-Za-z0-9_-]{43})$/.exec(text)?.[1];
  const chat = update.message?.chat;
  if (code && chat?.type === "private" && Number.isSafeInteger(chat.id)) {
    await db().query(`WITH linked AS (DELETE FROM telegram_links WHERE code_hash = $1 AND expires_at > now() RETURNING wallet_address)
      UPDATE users SET telegram_chat_id = $2 FROM linked WHERE users.wallet_address = linked.wallet_address
      AND NOT EXISTS (SELECT 1 FROM users existing WHERE existing.telegram_chat_id = $2 AND existing.wallet_address != linked.wallet_address)`,
      [digest(code), String(chat.id)]);
  }
  return json({ ok: true });
}

export async function POST(request: Request, context: Context) {
  const [route, action, operation] = (await context.params).route;
  try {
    if (route === "telegram" && action === "webhook") return await telegramWebhook(request);
    if (request.headers.get("origin") !== publicOrigin(request)) throw new HttpError(403, "Invalid request origin.");
    if (route === "auth") {
      if (action === "logout") { await endSession(); return json({ ok: true }); }
      if (!process.env.DATABASE_URL) throw new HttpError(503, "Wallet sign-in is available once the database is configured.");
      const body = await request.json();
      const wallet = address(body.wallet);
      if (action === "challenge") {
        const nonce = randomToken();
        const issued = new Date().toISOString();
        const message = `${new URL(publicOrigin(request)).host} wants you to sign in to Fiat Targets.\n\nWallet: ${wallet}\nOrigin: ${publicOrigin(request)}\nNonce: ${nonce}\nIssued: ${issued}\n\nThis message does not authorize a transaction.`;
        await db().query("INSERT INTO auth_challenges VALUES ($1, $2, $3, now() + interval '5 minutes')", [nonce, wallet, message]);
        return json({ nonce, message });
      }
      if (action === "verify") {
        const { nonce, signature } = z.object({ nonce: z.string().length(43), signature: z.string().min(80).max(90) }).parse(body);
        const result = await db().query<{ message: string }>(`DELETE FROM auth_challenges WHERE nonce = $1 AND wallet_address = $2
          AND expires_at > now() RETURNING message`, [nonce, wallet]);
        const message = result.rows[0]?.message;
        let bytes: Uint8Array;
        try { bytes = bs58.decode(signature); } catch { throw new HttpError(400, "Invalid wallet signature."); }
        if (!message || bytes.length !== 64 || !nacl.sign.detached.verify(new TextEncoder().encode(message), bytes, new PublicKey(wallet).toBytes())) {
          throw new HttpError(401, "Wallet verification failed. Connect again.");
        }
        await db().query("INSERT INTO users (wallet_address) VALUES ($1) ON CONFLICT DO NOTHING", [wallet]);
        await startSession(wallet);
        return json({ wallet });
      }
    }
    const wallet = await requireWallet();
    if (route === "targets" && !action) {
      const input = inputSchema.parse(await request.json());
      if (!amountUnits(input.amount, input.direction === "sell" ? tokens[input.token].decimals : 6)) throw new HttpError(400, "Enter a valid swap amount.");
      const market = await loadMarket();
      const sample = market.mode === "live" && freshPrice(market, input.token, input.currency);
      if (!sample) throw new HttpError(409, "Prices are delayed. Try again once the feed is fresh.");
      const result = await db().query<TargetRow>(`INSERT INTO targets (id, wallet_address, token, currency, direction, threshold, amount, base_usd, base_rate)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [randomUUID(), wallet, input.token, input.currency, input.direction, input.threshold, input.amount, sample.usd, sample.rate]);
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
      if (!bot || !/^\w+$/.test(bot) || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_WEBHOOK_SECRET) {
        throw new HttpError(503, "Telegram delivery has not been configured.");
      }
      const code = randomToken();
      await db().query(`INSERT INTO telegram_links VALUES ($1, $2, now() + interval '10 minutes')
        ON CONFLICT (wallet_address) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at`, [digest(code), wallet]);
      return json({ url: `https://t.me/${bot}?start=${code}` });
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
