import { getWallets } from "@wallet-standard/app";
import bs58 from "bs58";

type StandardWallet = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
type Account = StandardWallet["accounts"][number];
type Connect = { connect(): Promise<{ accounts: readonly Account[] }> };
type SignMessage = { signMessage(input: { account: Account; message: Uint8Array }): Promise<readonly { signature: Uint8Array }[]> };
type SignTransaction = {
  signTransaction(input: { account: Account; chain: string; transaction: Uint8Array }): Promise<readonly { signedTransaction: Uint8Array }[]>;
};

export function availableWallets() {
  return getWallets().get().filter(wallet => wallet.chains.some(chain => chain.startsWith("solana:")) &&
    "standard:connect" in wallet.features && "solana:signMessage" in wallet.features);
}

export async function connectWallet(wallet: StandardWallet) {
  const feature = wallet.features["standard:connect"] as Connect;
  const { accounts } = await feature.connect();
  const account = accounts.find(value => value.chains.includes("solana:mainnet")) || accounts.find(value => value.chains.some(chain => chain.startsWith("solana:")));
  if (!account) throw new Error("Your wallet did not return a Solana account.");
  return account;
}

export async function signMessage(wallet: StandardWallet, account: Account, message: string) {
  const feature = wallet.features["solana:signMessage"] as SignMessage;
  const [result] = await feature.signMessage({ account, message: new TextEncoder().encode(message) });
  return bs58.encode(result.signature);
}

export async function signTransaction(wallet: StandardWallet, account: Account, encoded: string) {
  const feature = wallet.features["solana:signTransaction"] as SignTransaction | undefined;
  if (!feature) throw new Error("This wallet does not support signing swaps.");
  const transaction = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  const [result] = await feature.signTransaction({ account, chain: "solana:mainnet", transaction });
  return btoa(String.fromCharCode(...result.signedTransaction));
}
