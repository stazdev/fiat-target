import type { VersionedTransaction } from "@solana/web3.js";

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";

function instructions(tx: VersionedTransaction) {
  const keys = tx.message.staticAccountKeys;
  return tx.message.compiledInstructions.map(ix => ({
    program: keys[ix.programIdIndex].toBase58(),
    data: Buffer.from(ix.data).toString("hex"),
  }));
}

/**
 * Wallets such as Phantom may add their own safety instructions or change priority fees when they sign,
 * so the signed bytes can differ from the quoted transaction. Accept the signed transaction only if it is
 * still the same swap: same fee payer and blockhash, and every quoted instruction other than compute-budget
 * settings is present, unchanged and in the same order.
 */
export function isSameSwap(quoted: VersionedTransaction, signed: VersionedTransaction) {
  if (!quoted.message.staticAccountKeys[0]?.equals(signed.message.staticAccountKeys[0])) return false;
  if (quoted.message.recentBlockhash !== signed.message.recentBlockhash) return false;
  const required = instructions(quoted).filter(ix => ix.program !== COMPUTE_BUDGET);
  let next = 0;
  for (const ix of instructions(signed)) {
    if (next < required.length && ix.program === required[next].program && ix.data === required[next].data) next++;
  }
  return required.length > 0 && next === required.length;
}
