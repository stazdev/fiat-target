import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { QueryResultRow } from "pg";
import { cookies } from "next/headers";
import { db } from "./db";
import { getPrices, getRates } from "./coingecko";
import type { Market } from "./market";

const SESSION = "fiat_session";
export const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const randomToken = () => randomBytes(32).toString("base64url");

export function sameSecret(left: string, right: string) {
  return timingSafeEqual(Buffer.from(digest(left)), Buffer.from(digest(right)));
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public appUrl?: string) { super(message); }
}

export async function walletQuery<Row extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]) {
  try {
    return await db().query<Row>(sql, values);
  } catch (error) {
    const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
    const safeCode = code && /^[A-Z0-9_]+$/.test(code) ? code :
      error instanceof Error && /timeout/i.test(error.message) ? "TIMEOUT" : "UNKNOWN";
    console.error("Wallet database request failed:", safeCode);

    if (safeCode === "42P01") {
      throw new HttpError(503, "The wallet tables are missing. Run the database migration and try again.", "wallet_database");
    }
    if (safeCode === "28P01" || safeCode === "28000" || safeCode === "42501") {
      throw new HttpError(503, "The database refused access. Check the server’s Postgres settings and try again.", "wallet_database");
    }
    throw new HttpError(503, "Fiat Targets couldn’t reach its database. Try the connection again in a moment.", "wallet_database");
  }
}

export async function sessionWallet() {
  const token = (await cookies()).get(SESSION)?.value;
  if (!token || !process.env.DATABASE_URL) return null;
  const result = await walletQuery<{ wallet_address: string }>(
    "SELECT wallet_address FROM sessions WHERE token_hash = $1 AND expires_at > now()", [digest(token)]);
  return result.rows[0]?.wallet_address ?? null;
}

export async function requireWallet() {
  const wallet = await sessionWallet();
  if (!wallet) throw new HttpError(401, "Connect your wallet to continue.");
  return wallet;
}

export async function startSession(wallet: string, origin: string) {
  const token = randomToken();
  await walletQuery("INSERT INTO sessions VALUES ($1, $2, now() + interval '7 days')", [digest(token), wallet]);
  (await cookies()).set(SESSION, token, { httpOnly: true, sameSite: "strict", secure: origin.startsWith("https:"), maxAge: 604800, path: "/" });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION)?.value;
  if (token && process.env.DATABASE_URL) await walletQuery("DELETE FROM sessions WHERE token_hash = $1", [digest(token)]);
  jar.delete(SESSION);
}

export async function loadMarket(): Promise<Market> {
  if (!process.env.COINGECKO_API_KEY) throw new HttpError(503, "CoinGecko is not configured.");
  if (process.env.DATABASE_URL) {
    try {
      const result = await db().query<{ data: Market }>("SELECT data FROM market_snapshot WHERE id = 1");
      const snapshot = result.rows[0]?.data;
      if (snapshot && Date.now() - snapshot.ratesAt < 100_000) return snapshot;
    } catch {
      // The public dashboard can use CoinGecko directly while Postgres is unavailable.
    }
  }
  try {
    const [prices, rates] = await Promise.all([getPrices(20), getRates(60)]);
    return { prices, rates, ratesAt: Date.now() };
  } catch {
    throw new HttpError(503, "CoinGecko data is temporarily unavailable.");
  }
}
