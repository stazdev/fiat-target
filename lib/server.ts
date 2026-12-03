import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "./db";
import { getPrices, getRates } from "./coingecko";
import { demoMarket } from "./demo";
import type { Market } from "./market";

const SESSION = "fiat_session";
export const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const randomToken = () => randomBytes(32).toString("base64url");

export function sameSecret(left: string, right: string) {
  return timingSafeEqual(Buffer.from(digest(left)), Buffer.from(digest(right)));
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function sessionWallet() {
  const token = (await cookies()).get(SESSION)?.value;
  if (!token || !process.env.DATABASE_URL) return null;
  const result = await db().query<{ wallet_address: string }>(
    "SELECT wallet_address FROM sessions WHERE token_hash = $1 AND expires_at > now()", [digest(token)]);
  return result.rows[0]?.wallet_address ?? null;
}

export async function requireWallet() {
  const wallet = await sessionWallet();
  if (!wallet) throw new HttpError(401, "Connect your wallet to continue.");
  return wallet;
}

export async function startSession(wallet: string) {
  const token = randomToken();
  await db().query("INSERT INTO sessions VALUES ($1, $2, now() + interval '7 days')", [digest(token), wallet]);
  (await cookies()).set(SESSION, token, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", maxAge: 604800, path: "/" });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION)?.value;
  if (token && process.env.DATABASE_URL) await db().query("DELETE FROM sessions WHERE token_hash = $1", [digest(token)]);
  jar.delete(SESSION);
}

export async function loadMarket(): Promise<Market> {
  if (!process.env.COINGECKO_API_KEY) return demoMarket;
  if (process.env.DATABASE_URL) {
    const result = await db().query<{ data: Market }>("SELECT data FROM market_snapshot WHERE id = 1");
    const snapshot = result.rows[0]?.data;
    if (snapshot && Date.now() - snapshot.ratesAt < 100_000) return snapshot;
  }
  const [prices, rates] = await Promise.all([getPrices(20), getRates(60)]);
  return { mode: "live", prices, rates, ratesAt: Date.now() };
}

export function publicOrigin(request: Request) {
  return new URL(process.env.NEXT_PUBLIC_APP_URL || request.url).origin;
}
