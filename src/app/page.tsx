"use client";

import { useEffect, useRef, useState } from "react";
import {
  useConversation,
  useConversationClientTool,
} from "@elevenlabs/react";
import {
  Mic,
  MicOff,
  Loader2,
  Wallet as WalletIcon,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/Button";
import { useWallet } from "@/lib/useWallet";
import {
  findToken,
  signAndSendTransaction,
  getNetwork,
  buildSolTransfer,
  requestAirdrop,
  type TokenInfo,
} from "@/lib/solana";
import { cn, shortAddr, spokenNumber } from "@/lib/utils";

interface TranscriptLine {
  id: number;
  role: "user" | "agent" | "system";
  text: string;
  ts: number;
}

interface PendingSwap {
  fromSymbol: string;
  toSymbol: string;
  fromAmount: number;
  fromMint: string;
  toMint: string;
  decimals: number;
}

const NETWORK = getNetwork();
const SOLSCAN_BASE =
  NETWORK === "mainnet" ? "https://solscan.io" : "https://solscan.io";
const SOLSCAN_CLUSTER_QS = NETWORK === "mainnet" ? "" : "?cluster=devnet";

let nextLineId = 1;

export default function HomePage() {
  const wallet = useWallet();
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [lastSig, setLastSig] = useState<string | null>(null);
  const [pendingSwap, setPendingSwap] = useState<PendingSwap | null>(null);

  // Refs so client tools always see latest values without re-registering
  const walletRef = useRef(wallet);
  walletRef.current = wallet;
  const pendingSwapRef = useRef(pendingSwap);
  pendingSwapRef.current = pendingSwap;

  const pushLine = (role: TranscriptLine["role"], text: string) => {
    setTranscript((t) => [
      ...t,
      { id: nextLineId++, role, text, ts: Date.now() },
    ]);
  };

  // ---------- Voice agent setup ----------

  const {
    status,
    isListening,
    isSpeaking,
    startSession,
    endSession,
    isMuted,
    setMuted,
  } = useConversation({
    onConnect: () => pushLine("system", "Voice agent connected."),
    onDisconnect: () => pushLine("system", "Voice agent disconnected."),
    onMessage: (msg: { source: "user" | "ai"; message: string }) => {
      if (msg.source === "user") pushLine("user", msg.message);
      else pushLine("agent", msg.message);
    },
    onError: (message: string) => {
      pushLine("system", `⚠️ ${message}`);
    },
  });

  // ---------- Client tools (the agent calls these by name) ----------

  // Tool: check_balance
  useConversationClientTool("check_balance", async (params) => {
    const w = walletRef.current;
    if (!w.connected) return "Wallet not connected. Please connect first.";

    await w.refreshBalances();
    const balances = walletRef.current.balances;

    if (params && typeof params === "object" && "symbol" in params) {
      const symbol = String(params.symbol).toUpperCase();
      const b = balances.find((x) => x.symbol === symbol);
      if (!b) return `${symbol} balance is zero.`;
      return `Your ${symbol} balance is ${spokenNumber(b.amount)} ${symbol}.`;
    }

    if (balances.length === 0) return "No balances found.";
    const lines = balances
      .map((b) => `${spokenNumber(b.amount)} ${b.symbol}`)
      .join(", ");
    return `Your wallet has: ${lines}.`;
  });

  // Tool: prepare_swap (agent describes a desired swap; we build the tx)
  useConversationClientTool("prepare_swap", async (params) => {
    const w = walletRef.current;
    if (!w.connected) return "Wallet not connected. Please connect first.";

    if (!params || typeof params !== "object")
      return "Invalid swap parameters.";

    const p = params as Record<string, unknown>;
    const amountRaw = Number(p.amount ?? p.from_amount ?? p.fromAmount);
    const fromSym = String(
      p.from_symbol ?? p.from_token ?? p.fromToken ?? p.from ?? ""
    );
    const toSym = String(
      p.to_symbol ?? p.to_token ?? p.toToken ?? p.to ?? ""
    );

    if (!isFinite(amountRaw) || amountRaw <= 0)
      return "I need a positive amount to swap.";
    if (!fromSym || !toSym)
      return "Tell me which two tokens to swap and which direction.";

    const fromTok: TokenInfo | undefined = findToken(fromSym);
    const toTok: TokenInfo | undefined = findToken(toSym);
    if (!fromTok)
      return `I don't know the token "${fromSym}". Try SOL or USDC.`;
    if (!toTok) return `I don't know the token "${toSym}". Try SOL or USDC.`;
    if (fromTok.mint === toTok.mint)
      return `That's the same token on both sides.`;

    setPendingSwap({
      fromSymbol: fromTok.symbol,
      toSymbol: toTok.symbol,
      fromAmount: amountRaw,
      fromMint: fromTok.mint,
      toMint: toTok.mint,
      decimals: fromTok.decimals,
    });

    return `Pending swap: ${spokenNumber(amountRaw)} ${fromTok.symbol} into ${toTok.symbol}. Say "confirm" to sign and submit, or "cancel" to abort.`;
  });

  // Tool: confirm_swap
  useConversationClientTool("confirm_swap", async () => {
    const w = walletRef.current;
    if (!w.connected) return "Wallet not connected.";

    const swap = pendingSwapRef.current;
    if (!swap) return "There is no pending swap to confirm.";

    pushLine("system", `Building transaction for ${swap.fromSymbol} → ${swap.toSymbol}…`);

    // Convert human amount to raw (integer with decimals)
    const rawAmount = BigInt(
      Math.floor(swap.fromAmount * 10 ** swap.decimals)
    ).toString();

    try {
      const res = await fetch("/api/swap-build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          inputMint: swap.fromMint,
          outputMint: swap.toMint,
          amount: rawAmount,
          taker: w.address,
        }),
      });
      const data = (await res.json()) as {
        transaction?: string;
        outAmount?: string;
        priceImpactPct?: string;
        error?: string;
      };
      if (!res.ok || !data.transaction) {
        const msg = data.error ?? "Swap build failed.";
        pushLine("system", `⚠️ ${msg}`);
        setPendingSwap(null);
        return `Swap failed to build: ${msg}`;
      }

      pushLine("system", "Awaiting wallet signature in Phantom…");
      const sig = await signAndSendTransaction(data.transaction);
      setLastSig(sig);
      setPendingSwap(null);
      void w.refreshBalances();

      pushLine("system", `✅ Tx submitted: ${shortAddr(sig, 6)}`);

      const outAmt = data.outAmount
        ? Number(data.outAmount) / 10 ** (findToken(swap.toSymbol)?.decimals ?? 6)
        : undefined;

      return outAmt !== undefined
        ? `Swap submitted on chain. You received approximately ${spokenNumber(outAmt)} ${swap.toSymbol}. Transaction signature: ${sig.slice(0, 8)}.`
        : `Swap submitted on chain. Transaction signature: ${sig.slice(0, 8)}.`;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown swap error";
      pushLine("system", `⚠️ ${msg}`);
      setPendingSwap(null);
      return `Swap failed: ${msg}`;
    }
  });

  // Tool: cancel_swap
  useConversationClientTool("cancel_swap", async () => {
    if (!pendingSwapRef.current) return "There was no pending swap.";
    setPendingSwap(null);
    return "Swap cancelled.";
  });

  // Tool: send_sol — primary devnet-executable action
  // The agent can call this for "send 0.01 SOL to <address>".
  useConversationClientTool("send_sol", async (params) => {
    const w = walletRef.current;
    if (!w.connected || !w.address) return "Wallet not connected.";
    if (!params || typeof params !== "object") return "Invalid send parameters.";

    const p = params as Record<string, unknown>;
    const amount = Number(p.amount);
    const to = String(p.to ?? p.recipient ?? p.address ?? "");

    if (!isFinite(amount) || amount <= 0) return "I need a positive amount of SOL to send.";
    if (!to) return "Tell me which address to send the SOL to.";
    if (to.length < 32 || to.length > 44) return "That doesn't look like a valid Solana address.";

    pushLine("system", `Building SOL transfer of ${spokenNumber(amount)} → ${shortAddr(to, 6)}…`);

    try {
      const rawTx = await buildSolTransfer(w.address, to, amount);
      pushLine("system", "Awaiting wallet signature in Phantom…");
      const sig = await signAndSendTransaction(rawTx);
      setLastSig(sig);
      void w.refreshBalances();
      pushLine("system", `✅ Sent: ${shortAddr(sig, 6)}`);
      return `Sent ${spokenNumber(amount)} SOL. Transaction signature ${sig.slice(0, 8)}.`;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transfer failed";
      pushLine("system", `⚠️ ${msg}`);
      return `Transfer failed: ${msg}`;
    }
  });

  // Tool: airdrop — devnet-only convenience for empty wallets
  useConversationClientTool("airdrop", async () => {
    const w = walletRef.current;
    if (!w.connected || !w.address) return "Wallet not connected.";
    if (NETWORK !== "devnet") return "Airdrop is only available on devnet. Switch networks first.";

    pushLine("system", `Requesting 1 SOL devnet airdrop…`);
    try {
      const sig = await requestAirdrop(w.address, 1);
      setLastSig(sig);
      // Devnet airdrops settle in a few seconds — give it a beat then refresh
      setTimeout(() => void w.refreshBalances(), 3000);
      pushLine("system", `✅ Airdrop requested: ${shortAddr(sig, 6)}`);
      return `Requested 1 SOL airdrop. Balance should update in a few seconds.`;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Airdrop failed";
      pushLine("system", `⚠️ ${msg}`);
      return `Airdrop failed: ${msg}. Devnet faucet may be rate-limited.`;
    }
  });

  // ---------- Voice button click ----------

  const isConnected = status === "connected";

  const onMicClick = () => {
    if (isConnected) {
      endSession();
      return;
    }

    const w = walletRef.current;
    const ctx = w.connected
      ? `User wallet: ${w.address}. Network: ${NETWORK}. The user has connected their Phantom wallet and you can call tools with their address.`
      : `User has not connected a wallet yet. Tell them to click 'Connect Phantom' before asking for a swap.`;

    startSession({
      connectionType: "websocket",
      dynamicVariables: {
        wallet_address: w.address ?? "",
        network: NETWORK,
        wallet_connected: w.connected ? "yes" : "no",
      },
      overrides: {
        agent: {
          firstMessage: w.connected
            ? `VoxTrade ready on ${NETWORK}. Your wallet is connected. What would you like to do?`
            : `VoxTrade ready. Connect your Phantom wallet first, then tell me what you want to do.`,
        },
      },
    });

    pushLine("system", ctx);
  };

  // ---------- Render ----------

  return (
    <main className="flex flex-1 flex-col">
      <Header wallet={wallet} />

      <section className="flex flex-1 flex-col items-center justify-center px-6 py-16 sm:py-24">
        <div className="w-full max-w-3xl">
          <Hero />

          <div className="mt-12 flex justify-center">
            <MicOrb
              status={status}
              isSpeaking={isSpeaking}
              isListening={isListening}
              isMuted={isMuted}
              onClick={onMicClick}
            />
          </div>

          <div className="mt-4 flex justify-center gap-2">
            {isConnected && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setMuted(!isMuted)}
              >
                {isMuted ? <MicOff size={14} /> : <Mic size={14} />}
                {isMuted ? "Unmute" : "Mute"}
              </Button>
            )}
            {wallet.connected && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void wallet.refreshBalances()}
                disabled={wallet.refreshingBalances}
              >
                <RefreshCw
                  size={14}
                  className={cn(wallet.refreshingBalances && "animate-spin")}
                />
                Refresh balances
              </Button>
            )}
          </div>

          {pendingSwap && (
            <div className="mt-8 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/5 p-4 text-center fade-in">
              <div className="text-[10px] uppercase tracking-wider text-[var(--accent)]">
                Pending swap — say &ldquo;confirm&rdquo; or &ldquo;cancel&rdquo;
              </div>
              <div className="mt-1 text-lg font-semibold">
                {spokenNumber(pendingSwap.fromAmount)} {pendingSwap.fromSymbol}{" "}
                <span className="text-[var(--fg-muted)]">→</span>{" "}
                {pendingSwap.toSymbol}
              </div>
            </div>
          )}

          {lastSig && (
            <div className="mt-4 text-center text-xs text-[var(--fg-muted)]">
              Last tx{" "}
              <a
                href={`${SOLSCAN_BASE}/tx/${lastSig}${SOLSCAN_CLUSTER_QS}`}
                target="_blank"
                rel="noreferrer noopener"
                className="mono inline-flex items-center gap-1 text-[var(--accent-2)] hover:text-[var(--accent)]"
              >
                {shortAddr(lastSig, 6)}
                <ExternalLink size={11} />
              </a>
            </div>
          )}

          <div className="mt-12 grid gap-6 lg:grid-cols-[1fr_300px]">
            <Transcript lines={transcript} />
            <BalancesCard
              balances={wallet.balances}
              connected={wallet.connected}
              address={wallet.address}
              onAirdrop={async () => {
                if (!wallet.address) return;
                pushLine("system", "Requesting 1 SOL devnet airdrop…");
                try {
                  const sig = await requestAirdrop(wallet.address, 1);
                  setLastSig(sig);
                  setTimeout(() => void wallet.refreshBalances(), 3000);
                  pushLine("system", `✅ Airdrop requested: ${shortAddr(sig, 6)}`);
                } catch (e) {
                  const msg = e instanceof Error ? e.message : "Airdrop failed";
                  pushLine("system", `⚠️ ${msg}`);
                }
              }}
            />
          </div>

          <Hints />
        </div>
      </section>

      <footer className="mt-auto border-t border-[var(--border)]/60 px-6 py-6 text-center text-xs text-[var(--fg-faint)]">
        VoxTrade · Talk to your Solana wallet · Built for Dev3pack 2026 ·{" "}
        <span className="rounded-full border border-[var(--border-strong)] px-1.5 py-0.5 mono uppercase tracking-wider">
          {NETWORK}
        </span>
      </footer>
    </main>
  );
}

// ---------- Header ----------

function Header({ wallet }: { wallet: ReturnType<typeof useWallet> }) {
  return (
    <header className="border-b border-[var(--border)]/60 px-6 py-4">
      <div className="mx-auto flex max-w-6xl items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-[var(--accent)]/15 text-[var(--accent)]">
            <Mic size={18} />
          </div>
          <span className="font-semibold tracking-tight">VoxTrade</span>
          <span className="ml-2 rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">
            {NETWORK}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {wallet.connected ? (
            <>
              <span className="mono hidden text-xs text-[var(--fg-muted)] sm:inline">
                {shortAddr(wallet.address ?? "", 4)}
              </span>
              <Button variant="outline" size="sm" onClick={() => void wallet.disconnect()}>
                Disconnect
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              onClick={() => void wallet.connect()}
              disabled={wallet.connecting}
            >
              {wallet.connecting ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> Connecting
                </>
              ) : (
                <>
                  <WalletIcon size={14} /> Connect Phantom
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

// ---------- Hero ----------

function Hero() {
  return (
    <div className="text-center">
      <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elev)] px-3 py-1 text-xs text-[var(--fg-muted)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] listen-pulse" />
        <span>Voice-first Solana DeFi · powered by ElevenLabs Agents</span>
      </div>
      <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
        Talk to your Solana wallet.
      </h1>
      <p className="mx-auto mt-5 max-w-2xl text-lg text-[var(--fg-muted)] text-balance">
        Connect Phantom. Hit the mic. Say what you want. VoxTrade builds the
        transaction, reads it back, and submits it on-chain after you confirm.
        No tabs, no popups, no typing.
      </p>
    </div>
  );
}

// ---------- Mic orb ----------

function MicOrb({
  status,
  isSpeaking,
  isListening,
  isMuted,
  onClick,
}: {
  status: string;
  isSpeaking: boolean;
  isListening: boolean;
  isMuted: boolean;
  onClick: () => void;
}) {
  const isConnected = status === "connected";
  const isConnecting = status === "connecting";

  let label = "Tap to talk";
  let pulseClass = "";
  let bg = "bg-[var(--accent)]";
  if (isSpeaking) {
    label = "Speaking…";
    pulseClass = "speak-pulse";
    bg = "bg-[var(--accent-2)]";
  } else if (isMuted && isConnected) {
    label = "Muted — unmute to speak";
    bg = "bg-[var(--fg-faint)]";
  } else if (isListening || isConnected) {
    label = "Listening…";
    pulseClass = "listen-pulse";
  } else if (isConnecting) {
    label = "Connecting…";
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={onClick}
        disabled={isConnecting}
        className={cn(
          "relative grid h-32 w-32 place-items-center rounded-full text-black transition-all",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)]",
          "disabled:cursor-not-allowed disabled:opacity-60",
          bg,
          pulseClass
        )}
        aria-label={isConnected ? "End voice session" : "Start voice session"}
      >
        {isConnecting ? (
          <Loader2 size={48} className="animate-spin" />
        ) : (
          <Mic size={48} />
        )}
      </button>
      <span className="text-sm text-[var(--fg-muted)]">{label}</span>
    </div>
  );
}

// ---------- Transcript ----------

function Transcript({ lines }: { lines: TranscriptLine[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [lines]);

  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elev)]">
      <div className="border-b border-[var(--border)] px-4 py-2 text-xs uppercase tracking-wider text-[var(--fg-muted)]">
        Transcript
      </div>
      <div ref={scrollRef} className="h-[280px] overflow-auto p-4">
        {lines.length === 0 ? (
          <p className="text-sm text-[var(--fg-faint)]">
            Tap the mic and start speaking. Examples on the right.
          </p>
        ) : (
          <ul className="space-y-2.5 text-sm">
            {lines.map((l) => (
              <li
                key={l.id}
                className={cn(
                  "fade-in",
                  l.role === "user" && "text-[var(--fg)]",
                  l.role === "agent" && "text-[var(--accent)]",
                  l.role === "system" && "text-[var(--fg-muted)] italic text-xs"
                )}
              >
                {l.role === "user" && <span className="mr-1.5 text-[var(--fg-faint)]">you:</span>}
                {l.role === "agent" && <span className="mr-1.5 text-[var(--accent-2)]">agent:</span>}
                {l.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------- Balances card ----------

function BalancesCard({
  balances,
  connected,
  address,
  onAirdrop,
}: {
  balances: { symbol: string; amount: number }[];
  connected: boolean;
  address: string | null;
  onAirdrop: () => void;
}) {
  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elev)]">
      <div className="border-b border-[var(--border)] px-4 py-2 text-xs uppercase tracking-wider text-[var(--fg-muted)]">
        Wallet
      </div>
      <div className="p-4 text-sm">
        {!connected ? (
          <p className="text-sm text-[var(--fg-faint)]">
            Connect Phantom to see balances and execute trades.
          </p>
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between text-xs text-[var(--fg-muted)]">
              <span className="mono truncate">{shortAddr(address ?? "", 5)}</span>
              {NETWORK === "devnet" && (
                <Button size="sm" variant="ghost" onClick={onAirdrop}>
                  Airdrop 1 SOL
                </Button>
              )}
            </div>
            {balances.length === 0 ? (
              <p className="text-sm text-[var(--fg-faint)]">
                No balances yet. {NETWORK === "devnet" && "Tap Airdrop above."}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {balances.map((b) => (
                  <li key={b.symbol} className="flex items-center justify-between">
                    <span className="text-[var(--fg-muted)]">{b.symbol}</span>
                    <span className="mono">{spokenNumber(b.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Hint chips ----------

function Hints() {
  const hints =
    NETWORK === "devnet"
      ? [
          `"What's my SOL balance?"`,
          `"Airdrop me one SOL"`,
          `"Send zero point zero one SOL to ALICE wallet"`,
          `"Confirm"`,
        ]
      : [
          `"What's my SOL balance?"`,
          `"Swap zero point one SOL for USDC"`,
          `"Confirm"`,
          `"Cancel"`,
        ];
  return (
    <div className="mt-12">
      <p className="mb-2 text-center text-xs uppercase tracking-wider text-[var(--fg-faint)]">
        Try saying
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {hints.map((h) => (
          <span
            key={h}
            className="rounded-full border border-[var(--border)] bg-[var(--bg-elev)] px-3 py-1 text-xs text-[var(--fg-muted)]"
          >
            {h}
          </span>
        ))}
      </div>
    </div>
  );
}
