import type { Market, Target, Token } from "./market";

export const demoMarket: Market = {
  mode: "demo",
  prices: {
    SOL: { usd: 155.2608695652, change: 2.48, at: 0 },
    JUP: { usd: 0.6847826087, change: -1.24, at: 0 },
    BONK: { usd: 0.0000241, change: 5.32, at: 0 },
  },
  rates: { USD: 1, EUR: 0.92, GBP: 0.78, NGN: 1548.2, INR: 86.2, JPY: 149.8, BRL: 5.64, CAD: 1.42 },
  ratesAt: 0,
};

export const demoTargets: Target[] = [
  { id: "demo-sol", token: "SOL", currency: "EUR", direction: "sell", threshold: 160, amount: "2",
    status: "armed", createdAt: "2026-12-01T09:00:00Z", baseUsd: 151.5, baseRate: 0.916 },
  { id: "demo-jup", token: "JUP", currency: "EUR", direction: "buy", threshold: 0.55, amount: "50",
    status: "armed", createdAt: "2026-12-01T10:00:00Z", baseUsd: 0.695, baseRate: 0.916 },
];

const shape = [34, 37, 36, 40, 44, 40, 47, 49, 48, 58, 60, 54, 51, 53, 65, 72, 64, 66, 62, 74, 77, 69, 75, 77, 85, 81, 90, 94, 87, 90, 99, 95, 103, 105, 101, 109, 116, 113, 119, 117, 124];

export function demoHistory(token: Token, days: number, amount: number): [number, number][] {
  const end = Date.UTC(2026, 11, 3, 12);
  return shape.map((p, i) => {
    const wave = days === 1 ? p : p + 10 * Math.sin(i / (days === 7 ? 3.5 : 2));
    return [end - (1 - i / (shape.length - 1)) * days * 86_400_000,
      amount * (1 + (i === shape.length - 1 ? 0 : (wave - 124) * (token === "JUP" ? -1 : 1) * (days === 1 ? 0.0006 : 0.002)))];
  });
}
