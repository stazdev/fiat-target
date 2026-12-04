import pg from "pg";
import type { Target } from "./market";
import { supabaseRootCa } from "./supabase-ca";

let pool: pg.Pool | undefined;
export function db() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Database is not configured.");

  const url = new URL(connectionString);
  const hostedSupabase = url.hostname.endsWith(".pooler.supabase.com") || url.hostname.endsWith(".supabase.co");
  const hasTlsSettings = ["sslmode", "sslrootcert", "sslcert", "sslkey"].some(key => url.searchParams.has(key));
  pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 8000,
    keepAlive: true,
    ...(hostedSupabase && !hasTlsSettings ? { ssl: { ca: supabaseRootCa, rejectUnauthorized: true } } : {}),
  });
  pool.on("error", () => console.warn("An idle Postgres connection was lost. The pool will reconnect on the next request."));
  return pool;
}

export type TargetRow = {
  id: string; wallet_address: string; token: Target["token"]; currency: Target["currency"];
  direction: Target["direction"]; threshold: string; amount: string; status: Target["status"];
  created_at: Date; base_usd: string; base_rate: string; hit_price: string | null;
  sample_version: string; match_count: number; signature: string | null; received: string | null; demo: boolean;
};

export function targetFromRow(row: TargetRow): Target {
  return {
    id: row.id, token: row.token, currency: row.currency, direction: row.direction,
    threshold: Number(row.threshold), amount: row.amount, status: row.status,
    createdAt: row.created_at.toISOString(), baseUsd: Number(row.base_usd), baseRate: Number(row.base_rate),
    demo: Boolean(row.demo), hitPrice: row.hit_price ? Number(row.hit_price) : undefined,
    signature: row.signature ?? undefined, received: row.received ?? undefined,
  };
}
