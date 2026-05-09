import {
  Connection,
  PublicKey,
  VersionedTransaction,
  TransactionMessage,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";

/**
 * Solana helpers for VoxTrade.
 *
 * We talk to Phantom directly through `window.solana` (Phantom's official
 * provider injection), avoiding the heavy `@solana/wallet-adapter-*` stack.
 * Saves ~2MB of bundle and 30+ deps for a single-wallet hackathon demo.
 *
 * Network is configurable via NEXT_PUBLIC_SOLANA_NETWORK (defaults to devnet).
 */

// ---------- Network config ----------

export type Network = "devnet" | "mainnet";

export function getNetwork(): Network {
  const v = (process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet").toLowerCase();
  return v === "mainnet" || v === "mainnet-beta" ? "mainnet" : "devnet";
}

export function getRpcUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
  if (explicit) return explicit;
  return getNetwork() === "mainnet"
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com";
}

export function getConnection(): Connection {
  return new Connection(getRpcUrl(), "confirmed");
}

// ---------- Phantom wallet (window.solana) ----------

interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: { toBase58(): string; toString(): string } | null;
  isConnected: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58(): string; toString(): string };
  }>;
  disconnect: () => Promise<void>;
  signTransaction: <T extends VersionedTransaction>(tx: T) => Promise<T>;
  signAllTransactions: <T extends VersionedTransaction>(txs: T[]) => Promise<T[]>;
  signMessage: (message: Uint8Array, encoding?: string) => Promise<{ signature: Uint8Array }>;
  on: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    solana?: PhantomProvider;
    phantom?: { solana?: PhantomProvider };
  }
}

export function getPhantom(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  // Phantom injects on both window.solana and window.phantom.solana
  const provider = window.phantom?.solana ?? window.solana;
  if (provider?.isPhantom) return provider;
  return null;
}

export async function connectPhantom(): Promise<string> {
  const provider = getPhantom();
  if (!provider) {
    throw new Error("Phantom wallet not detected. Install it from phantom.com.");
  }
  const result = await provider.connect();
  return result.publicKey.toBase58();
}

export async function disconnectPhantom(): Promise<void> {
  const provider = getPhantom();
  if (!provider) return;
  try {
    await provider.disconnect();
  } catch {
    // Phantom sometimes throws if already disconnected — ignore
  }
}

export async function signAndSendTransaction(rawTxBase64: string): Promise<string> {
  const provider = getPhantom();
  if (!provider) throw new Error("Phantom not connected.");
  const conn = getConnection();

  const txBytes = Uint8Array.from(Buffer.from(rawTxBase64, "base64"));
  const tx = VersionedTransaction.deserialize(txBytes);

  const signed = await provider.signTransaction(tx);
  const sig = await conn.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });

  // Best-effort confirmation; we don't block forever on devnet flakiness.
  try {
    await conn.confirmTransaction(sig, "confirmed");
  } catch {
    // continue — sig is still valid for explorer lookup
  }

  return sig;
}

// ---------- Native SOL transfer (works on devnet) ----------

/**
 * Build a versioned transaction that transfers SOL from `from` to `to`.
 * Returns base64 — same shape `signAndSendTransaction` expects.
 */
export async function buildSolTransfer(
  fromAddress: string,
  toAddress: string,
  amountSol: number
): Promise<string> {
  const conn = getConnection();
  const fromPk = new PublicKey(fromAddress);
  const toPk = new PublicKey(toAddress);
  const lamports = Math.floor(amountSol * LAMPORTS_PER_SOL);

  if (lamports <= 0) throw new Error("Amount must be greater than zero.");

  const ix = SystemProgram.transfer({
    fromPubkey: fromPk,
    toPubkey: toPk,
    lamports,
  });

  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: fromPk,
    recentBlockhash: blockhash,
    instructions: [ix],
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);

  return Buffer.from(tx.serialize()).toString("base64");
}

/**
 * Request a devnet airdrop of SOL. Only works on devnet.
 * Devnet faucet rate-limits aggressively — fail gracefully.
 */
export async function requestAirdrop(walletAddress: string, sol = 1): Promise<string> {
  if (getNetwork() !== "devnet") {
    throw new Error("Airdrop is only available on devnet.");
  }
  const conn = getConnection();
  const lamports = Math.floor(sol * LAMPORTS_PER_SOL);
  const sig = await conn.requestAirdrop(new PublicKey(walletAddress), lamports);
  // Best effort confirmation
  try {
    await conn.confirmTransaction(sig, "confirmed");
  } catch {
    // Airdrops can take a moment — caller will refresh balances
  }
  return sig;
}

// ---------- Token registry (devnet + mainnet common tokens) ----------

export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  /** Used for spoken pronunciation hints */
  aliases?: string[];
}

const MAINNET_TOKENS: Record<string, TokenInfo> = {
  SOL: {
    mint: "So11111111111111111111111111111111111111112",
    symbol: "SOL",
    name: "Wrapped SOL",
    decimals: 9,
    aliases: ["sol", "solana"],
  },
  USDC: {
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    symbol: "USDC",
    name: "USD Coin",
    decimals: 6,
    aliases: ["usdc", "u s d c", "usd coin", "usd"],
  },
  USDT: {
    mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    symbol: "USDT",
    name: "Tether USD",
    decimals: 6,
    aliases: ["usdt", "tether"],
  },
  BONK: {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    symbol: "BONK",
    name: "Bonk",
    decimals: 5,
    aliases: ["bonk"],
  },
  JUP: {
    mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    symbol: "JUP",
    name: "Jupiter",
    decimals: 6,
    aliases: ["jup", "jupiter"],
  },
};

const DEVNET_TOKENS: Record<string, TokenInfo> = {
  SOL: MAINNET_TOKENS.SOL,
  // Devnet USDC mint (a common test token used by faucets / Jupiter devnet)
  USDC: {
    mint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
    symbol: "USDC",
    name: "Devnet USDC",
    decimals: 6,
    aliases: ["usdc", "u s d c", "usd coin", "usd"],
  },
};

export function getTokens(): Record<string, TokenInfo> {
  return getNetwork() === "mainnet" ? MAINNET_TOKENS : DEVNET_TOKENS;
}

/**
 * Look up a token by symbol (case-insensitive) or by spoken alias.
 * Returns undefined if no match.
 */
export function findToken(input: string): TokenInfo | undefined {
  const tokens = getTokens();
  const norm = input.trim().toLowerCase().replace(/[^a-z0-9 ]/g, "");
  for (const t of Object.values(tokens)) {
    if (t.symbol.toLowerCase() === norm) return t;
    if (t.aliases?.some((a) => a.toLowerCase() === norm)) return t;
  }
  return undefined;
}

// ---------- Balance ----------

export interface Balance {
  symbol: string;
  amount: number;
  /** Lamports / raw amount, useful for tx construction */
  raw: bigint;
}

/**
 * Get SOL balance + the most-relevant SPL balances for the token registry.
 */
export async function getBalances(walletAddress: string): Promise<Balance[]> {
  const conn = getConnection();
  const owner = new PublicKey(walletAddress);

  const out: Balance[] = [];

  // Native SOL
  try {
    const lamports = await conn.getBalance(owner, "confirmed");
    out.push({
      symbol: "SOL",
      amount: lamports / 1_000_000_000,
      raw: BigInt(lamports),
    });
  } catch (e) {
    console.warn("SOL balance error:", e);
  }

  // SPL token balances (parsed)
  try {
    const tokenAccounts = await conn.getParsedTokenAccountsByOwner(owner, {
      programId: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
    });
    const tokens = getTokens();
    for (const acc of tokenAccounts.value) {
      const info = acc.account.data.parsed.info as {
        mint: string;
        tokenAmount: { amount: string; decimals: number; uiAmount: number };
      };
      // Match against our token registry
      const known = Object.values(tokens).find((t) => t.mint === info.mint);
      if (!known) continue;
      out.push({
        symbol: known.symbol,
        amount: info.tokenAmount.uiAmount,
        raw: BigInt(info.tokenAmount.amount),
      });
    }
  } catch (e) {
    console.warn("SPL balance error:", e);
  }

  return out;
}
