import pg from "pg";
import type { Target } from "./market";

let pool: pg.Pool | undefined;
export function db() {
  if (!process.env.DATABASE_URL) throw new Error("Database is not configured.");
  return pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 5000 });
}

export type TargetRow = {
  id: string; wallet_address: string; token: Target["token"]; currency: Target["currency"];
  direction: Target["direction"]; threshold: string; amount: string; status: Target["status"];
  created_at: Date; base_usd: string; base_rate: string; hit_price: string | null;
  sample_version: string; match_count: number; signature: string | null; received: string | null;
};

export function targetFromRow(row: TargetRow): Target {
  return {
    id: row.id, token: row.token, currency: row.currency, direction: row.direction,
    threshold: Number(row.threshold), amount: row.amount, status: row.status,
    createdAt: row.created_at.toISOString(), baseUsd: Number(row.base_usd), baseRate: Number(row.base_rate),
    hitPrice: row.hit_price ? Number(row.hit_price) : undefined,
    signature: row.signature ?? undefined, received: row.received ?? undefined,
  };
}
