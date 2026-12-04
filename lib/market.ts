export const tokens = {
  SOL: { name: "Solana", id: "solana", mint: "So11111111111111111111111111111111111111112", decimals: 9 },
  JUP: { name: "Jupiter", id: "jupiter-exchange-solana", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6 },
  BONK: { name: "Bonk", id: "bonk", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6DpMExGkRLcF8bK", decimals: 5 },
} as const;

export const currencies = {
  EUR: "Euro", USD: "US Dollar", GBP: "British Pound", NGN: "Nigerian Naira",
  INR: "Indian Rupee", JPY: "Japanese Yen", BRL: "Brazilian Real", CAD: "Canadian Dollar",
} as const;
export type Token = keyof typeof tokens;
export type Currency = keyof typeof currencies;
export type Direction = "sell" | "buy";
export type TargetStatus = "armed" | "hit" | "done" | "cancelled";
export type TargetInput = { token: Token; currency: Currency; direction: Direction; threshold: number; amount: string };
/** With demo set, the server replaces the threshold with one just past the live price. */
export type NewTarget = TargetInput & { demo?: boolean };
export type Target = TargetInput & {
  id: string; status: TargetStatus; createdAt: string; baseUsd: number; baseRate: number; demo: boolean;
  hitPrice?: number; signature?: string; received?: string;
};
export type Price = { usd: number; change: number | null; at: number };
export type Market = {
  prices: Partial<Record<Token, Price>>;
  rates: Partial<Record<Currency, number>>;
  ratesAt: number;
};

export const TOKEN_LIST = Object.keys(tokens) as Token[];
export const CURRENCY_LIST = Object.keys(currencies) as Currency[];
export const STALE_MS = 120_000;
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export function money(value: number | undefined, currency: Currency) {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const tiny = value > 0 && value < 0.01;
  return new Intl.NumberFormat("en", {
    style: "currency", currency, currencyDisplay: "narrowSymbol",
    ...(tiny ? { minimumFractionDigits: 4, maximumFractionDigits: 9 } : {}),
  }).format(value);
}

export function amountUnits(amount: string, decimals: number) {
  if (!/^\d{1,9}(?:\.\d{1,9})?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  if (fraction.length > decimals) return null;
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  return units > 0n ? units.toString() : null;
}

export function freshPrice(market: Market, token: Token, currency: Currency, now = Date.now()) {
  const price = market.prices[token];
  const rate = market.rates[currency];
  if (!price || !rate || now - price.at > STALE_MS || now - market.ratesAt > STALE_MS) return undefined;
  return { usd: price.usd, rate, fiat: price.usd * rate, version: Math.max(price.at, market.ratesAt) };
}

export function meetsTarget(direction: Direction, value: number, threshold: number) {
  return direction === "sell" ? value >= threshold : value <= threshold;
}

export function nextObservation(
  previous: { count: number; version: number },
  target: Pick<Target, "direction" | "threshold">,
  sample?: { fiat: number; version: number },
) {
  if (!sample) return { count: 0, version: previous.version };
  if (sample.version <= previous.version) return previous;
  return { count: meetsTarget(target.direction, sample.fiat, target.threshold) ? previous.count + 1 : 0, version: sample.version };
}

/** Demo targets sit this far past the live price, on the side that already meets them, so they fire on the next confirmations. */
export const DEMO_OFFSET = 0.002;
export const DEMO_AMOUNTS: Record<Token, string> = { SOL: "0.01", JUP: "5", BONK: "100000" };

export function demoThreshold(direction: Direction, fiat: number) {
  return Number((fiat * (direction === "sell" ? 1 - DEMO_OFFSET : 1 + DEMO_OFFSET)).toPrecision(6));
}

/** Counts calendar days (UTC) on which any history point met the target. History can be hourly, so points are grouped by day. */
export function realityCheck(points: [number, number][], direction: Direction, threshold: number) {
  const days = new Set<string>();
  const met = new Set<string>();
  let lastMetAt: number | undefined;
  for (const [at, value] of points) {
    const day = new Date(at).toISOString().slice(0, 10);
    days.add(day);
    if (meetsTarget(direction, value, threshold)) {
      met.add(day);
      lastMetAt = Math.max(lastMetAt ?? 0, at);
    }
  }
  return { daysMet: met.size, days: days.size, lastMetAt };
}

export function movement(tokenUsd: number, rate: number, baseUsd: number, baseRate: number) {
  return { crypto: (tokenUsd / baseUsd - 1) * 100, fx: (rate / baseRate - 1) * 100, total: (tokenUsd * rate / (baseUsd * baseRate) - 1) * 100 };
}

export type Quote = {
  transaction: string; requestId: string; inAmount: string; outAmount: string;
  otherAmountThreshold: string; slippageBps: number; priceImpactPct: string;
  input: string; output: string; fiatPerToken?: number; quoteToken: string;
};
