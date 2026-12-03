import { VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { db, type TargetRow } from "./db";
import { amountUnits, tokens, USDC, type Quote } from "./market";
import { digest, HttpError, loadMarket } from "./server";

async function jupiter<T>(path: string, body?: Record<string, string>): Promise<T> {
  const headers: Record<string, string> = {};
  if (process.env.JUPITER_API_KEY) headers["x-api-key"] = process.env.JUPITER_API_KEY;
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(`https://api.jup.ag/swap/v2/${path}`, {
    headers, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    cache: "no-store", signal: AbortSignal.timeout(body ? 65_000 : 12_000),
  });
  if (!response.ok) throw new HttpError(502, "Jupiter could not complete the request. Try again shortly.");
  return response.json();
}

export async function quoteSwap(target: TargetRow): Promise<Quote> {
  if (target.status !== "hit") throw new HttpError(409, "This target is not ready for review.");
  const pending = await db().query("SELECT 1 FROM swap_orders WHERE target_id = $1 AND submitted LIMIT 1", [target.id]);
  if (pending.rowCount) throw new HttpError(409, "A swap is awaiting confirmation. Check your wallet activity.");
  const token = tokens[target.token];
  const sell = target.direction === "sell";
  const input = sell ? target.token : "USDC";
  const output = sell ? "USDC" : target.token;
  const amount = amountUnits(target.amount, sell ? token.decimals : 6);
  if (!amount) throw new HttpError(400, "Invalid swap amount.");
  const params = new URLSearchParams({ inputMint: sell ? token.mint : USDC, outputMint: sell ? USDC : token.mint,
    taker: target.wallet_address, amount });
  const [order, market] = await Promise.all([
    jupiter<Pick<Quote, "transaction" | "requestId" | "inAmount" | "outAmount" | "otherAmountThreshold" | "slippageBps" | "priceImpactPct"> & { errorMessage?: string }>(`order?${params}`),
    loadMarket().catch(() => undefined),
  ]);
  if (!order.transaction || !order.requestId || order.errorMessage) {
    throw new HttpError(422, "No signable quote. Check the input balance and SOL for fees.");
  }
  const tx = VersionedTransaction.deserialize(Buffer.from(order.transaction, "base64"));
  await db().query("INSERT INTO swap_orders (request_id, target_id, message_hash, expected_out, expires_at) VALUES ($1, $2, $3, $4, now() + interval '45 seconds')",
    [order.requestId, target.id, digest(tx.message.serialize()), order.outAmount]);
  const rate = market?.mode === "live" ? market.rates[target.currency] : undefined;
  const usdc = Number(sell ? order.outAmount : order.inAmount) / 1e6;
  const units = Number(sell ? order.inAmount : order.outAmount) / 10 ** token.decimals;
  return { transaction: order.transaction, requestId: order.requestId, inAmount: order.inAmount, outAmount: order.outAmount,
    otherAmountThreshold: order.otherAmountThreshold, slippageBps: order.slippageBps, priceImpactPct: order.priceImpactPct,
    input, output, fiatPerToken: rate && units > 0 ? usdc * rate / units : undefined, quoteToken: target.token };
}

export async function executeSwap(target: TargetRow, requestId: string, signed: string) {
  if (target.status === "done" && target.signature) return { signature: target.signature, received: target.received };
  if (target.status !== "hit") throw new HttpError(409, "This target is not ready for review.");
  const tx = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
  const message = tx.message.serialize();
  const signer = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures)
    .findIndex(key => key.toBase58() === target.wallet_address);
  if (signer < 0 || !nacl.sign.detached.verify(message, tx.signatures[signer], tx.message.staticAccountKeys[signer].toBytes())) {
    throw new HttpError(400, "The swap signature does not match your wallet.");
  }
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query<TargetRow>("SELECT * FROM targets WHERE id = $1 FOR UPDATE", [target.id]);
    const current = locked.rows[0];
    if (!current || current.status !== "hit") throw new HttpError(409, "This target has already changed. Refresh before signing.");
    const pending = await client.query("SELECT 1 FROM swap_orders WHERE target_id = $1 AND submitted LIMIT 1", [target.id]);
    if (pending.rowCount) throw new HttpError(409, "A swap is awaiting confirmation. Check your wallet activity.");
    const claim = await client.query(`UPDATE swap_orders SET submitted = true WHERE request_id = $1 AND target_id = $2
      AND message_hash = $3 AND expires_at > now() AND NOT submitted RETURNING expected_out`, [requestId, target.id, digest(message)]);
    if (!claim.rowCount) throw new HttpError(409, "This quote expired or does not match. Request a fresh quote.");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  let result: { status: string; signature?: string; outputAmountResult?: string; totalOutputAmount?: string };
  try {
    result = await jupiter("execute", { requestId, signedTransaction: signed });
  } catch {
    throw new HttpError(502, "The swap status is unknown. Check your wallet activity before placing another swap.");
  }
  if (result.status !== "Success" || !result.signature) {
    if (result.status === "Failed" && !result.signature) await db().query("DELETE FROM swap_orders WHERE request_id = $1", [requestId]);
    throw new HttpError(422, "Jupiter did not confirm the swap. Check your wallet activity.");
  }
  const out = result.outputAmountResult ?? result.totalOutputAmount;
  const received = out ? (Number(out) / 10 ** (target.direction === "sell" ? 6 : tokens[target.token].decimals))
    .toLocaleString("en", { maximumFractionDigits: 9 }) : "Amount unavailable";
  await db().query("UPDATE targets SET status = 'done', signature = $2, received = $3 WHERE id = $1", [target.id, result.signature, received]);
  return { signature: result.signature, received };
}
