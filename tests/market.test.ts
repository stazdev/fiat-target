import assert from "node:assert/strict";
import { test } from "node:test";
import { amountUnits, freshPrice, meetsTarget, movement, nextObservation, type Market } from "../lib/market";

const initial = { count: 0, version: 0 };

test("sell and buy thresholds include equality", () => {
  assert.equal(meetsTarget("sell", 100, 100), true);
  assert.equal(meetsTarget("buy", 100, 100), true);
  assert.equal(meetsTarget("sell", 99, 100), false);
  assert.equal(meetsTarget("buy", 101, 100), false);
});

test("duplicate samples cannot confirm a crossing and a stale feed resets the streak", () => {
  const target = { direction: "sell", threshold: 100 } as const;
  const first = nextObservation(initial, target, { fiat: 101, version: 1 });
  assert.deepEqual(first, { count: 1, version: 1 });
  assert.deepEqual(nextObservation(first, target, { fiat: 102, version: 1 }), first);
  assert.deepEqual(nextObservation(first, target, undefined), { count: 0, version: 1 });
  assert.equal(nextObservation(first, target, { fiat: 102, version: 2 }).count, 2);
  assert.equal(nextObservation(first, target, { fiat: 99, version: 2 }).count, 0);
});

test("a currency-only move can cross a threshold", () => {
  const market: Market = { mode: "live", prices: { SOL: { usd: 100, at: 1000, change: 0 } }, rates: { EUR: 0.9 }, ratesAt: 1000 };
  const target = { direction: "sell", threshold: 95 } as const;
  const observed = nextObservation(initial, target, freshPrice(market, "SOL", "EUR", 1000));
  market.rates.EUR = 0.96;
  market.ratesAt = 2000;
  const crossed = nextObservation(observed, target, freshPrice(market, "SOL", "EUR", 2000));
  assert.deepEqual(crossed, { count: 1, version: 2000 });
  assert.equal(freshPrice(market, "SOL", "EUR", 121001), undefined);
});

test("movement combines both factors multiplicatively", () => {
  const result = movement(110, 0.99, 100, 0.9);
  assert.ok(Math.abs(result.crypto - 10) < 1e-9);
  assert.ok(Math.abs(result.fx - 10) < 1e-9);
  assert.ok(Math.abs(result.total - 21) < 1e-9);
});

test("swap amounts convert exactly to smallest token units", () => {
  assert.equal(amountUnits("0.000000001", 9), "1");
  assert.equal(amountUnits("1.200001", 6), "1200001");
  assert.equal(amountUnits("0.0000001", 6), null);
  assert.equal(amountUnits("0", 6), null);
  assert.equal(amountUnits("1e-3", 6), null);
});
