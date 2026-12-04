import assert from "node:assert/strict";
import { test } from "node:test";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { isSameSwap } from "../lib/swap-check";

const payer = Keypair.generate().publicKey;
const swapProgram = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const guardProgram = Keypair.generate().publicKey;
const blockhash = "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM";

const swap = (data = [1, 2, 3]) => new TransactionInstruction({ programId: swapProgram, keys: [{ pubkey: payer, isSigner: true, isWritable: true }], data: Buffer.from(data) });
const transfer = () => SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 5000 });
const guard = () => new TransactionInstruction({ programId: guardProgram, keys: [], data: Buffer.from([9]) });
const fee = (microLamports: number) => ComputeBudgetProgram.setComputeUnitPrice({ microLamports });

function build(instructions: TransactionInstruction[], options: { payerKey?: PublicKey; recentBlockhash?: string } = {}) {
  return new VersionedTransaction(new TransactionMessage({
    payerKey: options.payerKey ?? payer, recentBlockhash: options.recentBlockhash ?? blockhash, instructions,
  }).compileToV0Message());
}

const sharedTransfer = transfer();
const quoted = build([fee(1000), sharedTransfer, swap()]);

test("a wallet may add guard instructions and change priority fees", () => {
  assert.equal(isSameSwap(quoted, quoted), true);
  assert.equal(isSameSwap(quoted, build([fee(5000), sharedTransfer, swap(), guard()])), true);
  assert.equal(isSameSwap(quoted, build([guard(), sharedTransfer, guard(), swap()])), true);
});

test("a different swap, payer, blockhash, or missing instruction is rejected", () => {
  assert.equal(isSameSwap(quoted, build([fee(1000), sharedTransfer, swap([1, 2, 4])])), false);
  assert.equal(isSameSwap(quoted, build([fee(1000), swap()])), false);
  assert.equal(isSameSwap(quoted, build([fee(1000), swap(), sharedTransfer])), false);
  assert.equal(isSameSwap(quoted, build([fee(1000), sharedTransfer, swap()], { recentBlockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi" })), false);
  const other = Keypair.generate().publicKey;
  assert.equal(isSameSwap(quoted, build([fee(1000), SystemProgram.transfer({ fromPubkey: other, toPubkey: payer, lamports: 1 }), sharedTransfer, swap()], { payerKey: other })), false);
});
