import "./env";
import { setTimeout as delay } from "node:timers/promises";
import { getPrices, getRates } from "../lib/coingecko";
import { db, targetFromRow, type TargetRow } from "../lib/db";
import { freshPrice, money, nextObservation, TOKEN_LIST, tokens, type Market, type Token } from "../lib/market";

const key = process.env.COINGECKO_API_KEY;
if (!key) throw new Error("Set COINGECKO_API_KEY before starting the worker.");
const pool = db();
const ALERT_MAX_AGE_MINUTES = 30;
const market: Market = { prices: {}, rates: {}, ratesAt: 0 };
const channel = JSON.stringify({ channel: "CGSimplePrice" });
const stream = new URL("wss://stream.coingecko.com/v1");
stream.searchParams.set("x_cg_pro_api_key", key);
const streamTokens = new Map<string, Token>(TOKEN_LIST.map(token => [tokens[token].id, token]));
const lastStreaming: Partial<Record<Token, number>> = {};
let socket: WebSocket | undefined;
let reconnect: NodeJS.Timeout | undefined;
let retryMs = 1000;
let stopped = false;
let lastPoll = 0;
let lastRatePoll = 0;
let lastMaintenance = 0;

function connect() {
  if (stopped) return;
  socket = new WebSocket(stream);
  socket.addEventListener("message", event => {
    if (typeof event.data !== "string") return;
    let envelope;
    try { envelope = JSON.parse(event.data); } catch { return; }
    if (!envelope || typeof envelope !== "object") return;
    if (envelope.type === "welcome") {
      socket?.send(JSON.stringify({ command: "subscribe", identifier: channel }));
      return;
    }
    if (envelope.type === "confirm_subscription") {
      socket?.send(JSON.stringify({ command: "message", identifier: channel,
        data: JSON.stringify({ coin_id: [...streamTokens.keys()], vs_currencies: ["usd"], action: "set_tokens" }) }));
      return;
    }
    const price = envelope.message ?? envelope;
    const token = streamTokens.get(price.i);
    const usd = Number(price.p);
    const at = Number(price.t) * 1000;
    if (price.c !== "C1" || !token || price.vs !== "usd" || !Number.isFinite(usd) || usd <= 0 || !Number.isFinite(at) || at > Date.now() + 10_000) return;
    if (at <= (market.prices[token]?.at ?? 0)) return;
    retryMs = 1000;
    lastStreaming[token] = Date.now();
    market.prices[token] = { usd, change: typeof price.pp === "number" ? price.pp : null, at };
  });
  socket.addEventListener("close", () => {
    if (stopped) return;
    reconnect = setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 60_000);
  });
}

async function updateMarket() {
  const now = Date.now();
  const refreshRates = now - lastRatePoll >= 60_000;
  const fallback = now - lastPoll >= 30_000 &&
    (socket?.readyState !== WebSocket.OPEN || TOKEN_LIST.some(token => now - (lastStreaming[token] ?? 0) > 45_000));
  if (fallback) lastPoll = now;
  if (refreshRates) lastRatePoll = now;
  const attempts = [refreshRates && getRates().then(rates => { market.rates = rates; market.ratesAt = Date.now(); }),
    fallback && getPrices().then(prices => {
      for (const token of TOKEN_LIST) {
        const price = prices[token];
        if (price && price.at > (market.prices[token]?.at ?? 0)) market.prices[token] = price;
      }
    })];
  const results = await Promise.allSettled(attempts);
  if (results.some(result => result.status === "rejected")) console.warn("A CoinGecko request failed; stale samples are skipped.");
}

async function evaluateTargets() {
  const result = await pool.query<TargetRow>("SELECT * FROM targets WHERE status = 'armed'");
  for (const row of result.rows) {
    const target = targetFromRow(row);
    const sample = freshPrice(market, target.token, target.currency);
    const previous = { count: row.match_count, version: Number(row.sample_version) };
    const observation = nextObservation(previous, target, sample);
    if (observation.count === previous.count && observation.version === previous.version) continue;
    const hit = observation.count >= 2 && sample;
    if (hit) {
      await pool.query(`WITH triggered AS (
        UPDATE targets SET status = 'hit', match_count = $2, sample_version = $3, hit_at = now(), hit_price = $4
        WHERE id = $1 AND status = 'armed' AND sample_version = $5 AND match_count = $6 RETURNING id
      ) INSERT INTO alert_jobs (target_id) SELECT id FROM triggered`,
      [row.id, observation.count, observation.version, hit.fiat, previous.version, previous.count]);
    } else {
      await pool.query("UPDATE targets SET match_count=$2, sample_version=$3 WHERE id=$1 AND status='armed' AND sample_version=$4 AND match_count=$5",
        [row.id, observation.count, observation.version, previous.version, previous.count]);
    }
  }
}

async function deliverAlerts() {
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const app = process.env.NEXT_PUBLIC_APP_URL;
  if (!bot || !app) return;
  // An alert that could not go out promptly (usually because Telegram was not linked yet) is no longer news.
  // Expire it so linking Telegram later does not deliver an old "target reached" message.
  await pool.query(`UPDATE alert_jobs SET state = 'failed'
    WHERE state = 'pending' AND created_at < now() - make_interval(mins => $1)`, [ALERT_MAX_AGE_MINUTES]);
  const { rows } = await pool.query<Pick<TargetRow, "id" | "direction" | "token" | "currency" | "threshold" | "hit_price" | "demo"> &
    { job_id: string; telegram_chat_id: string; attempts: number }>(`WITH batch AS (
      SELECT j.id FROM alert_jobs j JOIN targets t ON t.id = j.target_id JOIN users u ON u.wallet_address = t.wallet_address
      WHERE j.state = 'pending' AND j.next_attempt_at <= now() AND t.status = 'hit' AND u.telegram_chat_id IS NOT NULL
      ORDER BY j.id LIMIT 10 FOR UPDATE OF j SKIP LOCKED
    ), claimed AS (
      UPDATE alert_jobs j SET state = 'sending', attempts = j.attempts + 1 FROM batch WHERE j.id = batch.id RETURNING j.*
    ) SELECT c.id AS job_id, c.attempts, t.id, t.direction, t.token, t.currency, t.threshold, t.hit_price, t.demo, u.telegram_chat_id
      FROM claimed c JOIN targets t ON t.id = c.target_id JOIN users u ON u.wallet_address = t.wallet_address`);
  for (const row of rows) {
    let state = "failed";
    try {
      const response = await fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(6000),
        body: JSON.stringify({ chat_id: row.telegram_chat_id,
          text: `${row.demo ? "Demo target: " : ""}${row.token} reached ${money(Number(row.hit_price), row.currency)}. Your ${row.direction} target was ${money(Number(row.threshold), row.currency)}. Data by CoinGecko API.`,
          reply_markup: { inline_keyboard: [[{ text: "Review swap", url: new URL(`/execute/${row.id}`, app).href }]] } }),
      });
      if (response.ok && (await response.json()).ok) state = "sent";
      else if (response.status === 429 && row.attempts < 4) state = "pending";
    } catch {
      console.warn("Telegram delivery could not be confirmed.");
    }
    await pool.query("UPDATE alert_jobs SET state=$2, next_attempt_at=now() + interval '60 seconds' WHERE id=$1", [row.job_id, state]);
  }
}

function stop() {
  stopped = true;
  clearTimeout(reconnect);
  socket?.close();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
connect();
console.log("Fiat Targets price worker started.");
while (!stopped) {
  try {
    await updateMarket();
    await pool.query("INSERT INTO market_snapshot VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data", [market]);
    await evaluateTargets();
    await deliverAlerts();
    if (Date.now() - lastMaintenance > 60 * 60_000) {
      await pool.query(`DELETE FROM auth_challenges WHERE expires_at < now();
        DELETE FROM sessions WHERE expires_at < now();
        DELETE FROM telegram_links WHERE expires_at < now();
        DELETE FROM swap_orders WHERE NOT submitted AND expires_at < now() - interval '1 day';`);
      lastMaintenance = Date.now();
    }
  } catch (error) {
    console.error("Worker iteration failed", error instanceof Error ? error.name : "unknown");
  }
  if (!stopped) await delay(5000);
}
await pool.end();
