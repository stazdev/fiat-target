import { CURRENCY_LIST, TOKEN_LIST, tokens, type Currency, type Market, type Token } from "./market";

async function coinGecko<T>(path: string, revalidate?: number): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("CoinGecko API is not configured.");
  const response = await fetch(`https://pro-api.coingecko.com/api/v3/${path}`, {
    headers: { "x-cg-pro-api-key": key },
    signal: AbortSignal.timeout(10_000),
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" }),
  });
  if (!response.ok) throw new Error("CoinGecko data is temporarily unavailable.");
  return response.json();
}

export async function getPrices(revalidate?: number): Promise<Market["prices"]> {
  const ids = TOKEN_LIST.map(token => tokens[token].id).join(",");
  const data = await coinGecko<Record<string, { usd?: number; usd_24h_change?: number; last_updated_at?: number }>>(
    `simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`, revalidate);
  const prices: Market["prices"] = {};
  for (const token of TOKEN_LIST) {
    const price = data[tokens[token].id];
    if (price?.usd && price.usd > 0 && price.last_updated_at) {
      prices[token] = { usd: price.usd, change: price.usd_24h_change ?? null, at: price.last_updated_at * 1000 };
    }
  }
  return prices;
}

export async function getRates(revalidate?: number): Promise<Market["rates"]> {
  const { rates } = await coinGecko<{ rates: Record<string, { value: number }> }>("exchange_rates", revalidate);
  const result: Market["rates"] = {};
  for (const currency of CURRENCY_LIST) {
    const value = rates[currency.toLowerCase()]?.value / rates.usd?.value;
    if (Number.isFinite(value) && value > 0) result[currency] = value;
  }
  return result;
}

export async function getHistory(token: Token, currency: Currency, days: number) {
  const response = await coinGecko<{ prices: [number, number][] }>(
    `coins/${tokens[token].id}/market_chart?vs_currency=${currency.toLowerCase()}&days=${days}`, days === 1 ? 300 : 3600);
  return response.prices.filter(([at, value]) => Number.isFinite(at) && Number.isFinite(value) && value > 0);
}
