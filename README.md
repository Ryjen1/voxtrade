# VoxTrade

> **Talk to your Solana wallet.** Voice in → AI agent → real on-chain transaction.
> The first voice-native Solana DeFi interface. No tabs, no popups, no typing.

Built for **Dev3pack Global Hackathon 2026**.

---

## What it does

Connect Phantom. Hit the mic. Say what you want.

- *"What's my SOL balance?"* → spoken back
- *"Airdrop me one SOL"* → devnet faucet (devnet only)
- *"Send zero point zero one SOL to <address>"* → builds tx → asks for confirmation → signs in Phantom → submits on-chain
- *"Swap zero point one SOL for USDC"* → Jupiter quote → confirm → sign → submit (mainnet)
- *"Confirm"* / *"Cancel"* → explicit transaction approval

The agent always reads the action back to you before executing. No surprise transactions.

---

## Why this exists

DeFi UX is broken. Even seasoned traders juggle 12 tabs, 4 wallet popups, and slippage settings just to do a single swap. **97% of crypto-curious people bounce at the first wallet interaction.** Mobile crypto is even worse — typing addresses on a phone keyboard is unusable.

Voice is the right interface for transactional crypto. Mobile-native, accessibility-friendly, and faster than typing for known operations. VoxTrade is the proof that this works on Solana today.

---

## Architecture

```
[Phone / Browser]
   │
   ├── Phantom (window.solana — no SDK overhead)
   │
   ├── Mic → ElevenLabs Conversational AI agent
   │     ↓
   │   (speech to text → LLM intent parsing → tool calls)
   │     ↓
   │   tool: check_balance(symbol?)        → Solana RPC → spoken readback
   │   tool: send_sol({ amount, to })      → buildSolTransfer → sign → submit
   │   tool: prepare_swap({ amount, ... }) → stage swap; ask for confirm
   │   tool: confirm_swap()                → Jupiter /v2/order → sign → submit
   │   tool: cancel_swap()                 → reset pending swap
   │   tool: airdrop()                     → devnet faucet
   │     ↓
   │   ElevenLabs TTS streams response audio
   │
   └── UI: voice orb (listening / speaking pulse), live transcript,
       pending swap card, balance list, transaction signatures
```

**Why no `@solana/wallet-adapter-*`:** Single-wallet hackathon demo, Phantom only. We talk to `window.solana` directly, saving 30+ deps and ~2MB of bundle.

**Why no Jupiter SDK:** Server-side `/api/swap-build` proxies the Jupiter Swap V2 `/order` endpoint. Smaller client bundle, no API key in browser, easier to swap data sources later.

---

## ⚠️ Setup requires registering 6 client tools in the ElevenLabs dashboard

Without this step, the agent will *talk* but won't *do* anything. The tool names below must match exactly (case-sensitive snake_case).

Open your agent at https://elevenlabs.io/app/agents → Tools → Add → Client tool, six times:

### 1. `check_balance`

**Description:** *Check the user's wallet balance. Call this when they ask 'what's my balance' or 'how much SOL do I have'. Returns the balance(s) as natural English.*

**Parameters:**
| name | type | required | description |
|---|---|---|---|
| `symbol` | string | no | Optional symbol filter, e.g. "SOL" or "USDC". If omitted, returns all balances. |

### 2. `send_sol`

**Description:** *Send SOL from the user's wallet to a Solana address. Use this when the user says "send X SOL to <address>" or similar. The user has already confirmed by issuing the command — sign and submit immediately.*

**Parameters:**
| name | type | required | description |
|---|---|---|---|
| `amount` | number | yes | Amount of SOL to send. |
| `to` | string | yes | Destination Solana address (32-44 base58 characters). |

### 3. `prepare_swap`

**Description:** *Prepare a token swap for the user to confirm. Whenever the user asks to swap, trade, or exchange one token for another, call this tool with the parsed intent. After this, ask the user to confirm with "yes" or "confirm" before calling confirm_swap.*

**Parameters:**
| name | type | required | description |
|---|---|---|---|
| `amount` | number | yes | Amount of the input token. |
| `from_symbol` | string | yes | Symbol of the input token (e.g. "SOL"). |
| `to_symbol` | string | yes | Symbol of the output token (e.g. "USDC"). |

### 4. `confirm_swap`

**Description:** *Submit the pending swap to the blockchain. Only call this after the user has explicitly confirmed by saying 'yes', 'do it', 'confirm', or 'go ahead'.*

**No parameters.**

### 5. `cancel_swap`

**Description:** *Cancel the pending swap. Call when the user says 'no', 'cancel', 'stop', 'abort', or similar.*

**No parameters.**

### 6. `airdrop`

**Description:** *Request a 1-SOL devnet airdrop. Devnet only. Use this when the user asks to be airdropped or to fund their wallet for testing.*

**No parameters.**

After saving, return to VoxTrade and reload the page.

---

## Run it

### Prerequisites

- Node 20+ (developed on Node 24)
- pnpm 9+
- ElevenLabs account with a Conversational AI agent (steps above)
- Phantom wallet browser extension

### Install + run

```bash
pnpm install
cp .env.example .env.local
# Edit .env.local — paste your agent ID
pnpm dev
```

Visit http://localhost:3000.

### Production build

```bash
pnpm build
pnpm start
```

---

## Demo flow (60 seconds for judges)

1. **Open the page on a phone or laptop.** Big mic orb in the center.
2. **Click "Connect Phantom".** Wallet links.
3. **Tap the mic, allow microphone.** Orb pulses purple ("listening").
4. *"What's my SOL balance?"* → orb pulses teal ("speaking"), agent reads it back.
5. *"Airdrop me one SOL"* → tx flows live, balance updates 3 seconds later.
6. *"Send zero point zero one SOL to **<some address>**"* → agent confirms the address and amount → judge says *"yes"* → Phantom popup → signature → tx hash appears with Solscan link.
7. Open Solscan from the link to verify the on-chain transaction.

**That's the moment.** Judge speaks; money moves; verifies on chain. No demo theater.

---

## Tracks

- **ElevenLabs** (primary) — Conversational AI agent + TTS is the entire interface
- **Solana Mobile** — voice is mobile-native UX (works perfectly on a Seeker)
- **AI/ML** — LLM intent parsing + tool calling
- **DeFi** — real swap execution via Jupiter
- **Solana** main track

---

## What's *not* in the MVP

By design, to ship in time:

- No cross-chain (LI.FI integration is ~4h — out of scope)
- No multi-step intents ("swap then bridge then check")
- No real-money safeguards beyond Phantom's own confirmation popup
- No native React Native shell — web is mobile-responsive enough for Seeker browser

---

## Credits

Built solo in ~12 hours for **Dev3pack Global Hackathon 2026**.
Stack: Next.js 16, TypeScript, Tailwind v4, Solana web3.js, Jupiter Swap V2, ElevenLabs Conversational AI + React SDK.
