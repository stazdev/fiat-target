import assert from "node:assert/strict";
import { test } from "node:test";
import { amountUnits, demoThreshold, freshPrice, meetsTarget, movement, nextObservation, realityCheck, type Market } from "../lib/market";

test("demo thresholds sit just past the live price on the side that already meets them", () => {
  assert.equal(demoThreshold("sell", 150), 149.7);
  assert.equal(demoThreshold("buy", 150), 150.3);
  assert.equal(meetsTarget("sell", 150, demoThreshold("sell", 150)), true);
  assert.equal(meetsTarget("buy", 150, demoThreshold("buy", 150)), true);
  assert.equal(demoThreshold("sell", 0.0000123456789), 0.0000123210);
});

test("reality check counts days, not hourly points", () => {
  const day = 86_400_000;
  const hourly = (start: number, values: number[]) => values.map((value, i) => [start + i * 3_600_000, value] as [number, number]);
  const points = [...hourly(0, [90, 101, 95]), ...hourly(day, [99, 98]), ...hourly(2 * day, [100, 120])];
  const sell = realityCheck(points, "sell", 100);
  assert.equal(sell.days, 3);
  assert.equal(sell.daysMet, 2);
  assert.equal(sell.lastMetAt, 2 * day + 3_600_000);
  assert.deepEqual(realityCheck(points, "buy", 80), { daysMet: 0, days: 3, lastMetAt: undefined });
});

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
  const market: Market = { prices: { SOL: { usd: 100, at: 1000, change: 0 } }, rates: { EUR: 0.9 }, ratesAt: 1000 };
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
