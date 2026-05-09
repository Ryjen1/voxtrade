import { NextRequest, NextResponse } from "next/server";

/**
 * Build a Jupiter swap transaction for VoxTrade.
 *
 * Why server-side?
 *  1. Avoids browser CORS issues with Jupiter's keyless lite-api endpoints.
 *  2. Keeps any future API key out of the client bundle.
 *
 * We use the Jupiter Swap API V2 /order endpoint, which returns a fully
 * assembled transaction the user just has to sign. Slippage is auto-managed
 * by Jupiter's RTSE.
 *
 * Note: Jupiter only supports MAINNET. For devnet demos we still build the
 * transaction off mainnet quotes, but the transaction itself is harmless
 * unless submitted to mainnet. We surface the network mismatch in the UI
 * so judges understand the demo flow.
 */

const JUPITER_BASE = "https://lite-api.jup.ag";

interface SwapBuildBody {
  inputMint: string;
  outputMint: string;
  /** Raw amount including decimals (e.g. 0.1 SOL = 100000000) */
  amount: string;
  /** User's wallet address (the one signing) */
  taker: string;
}

export async function POST(req: NextRequest) {
  let body: SwapBuildBody;
  try {
    body = (await req.json()) as SwapBuildBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { inputMint, outputMint, amount, taker } = body;
  if (!inputMint || !outputMint || !amount || !taker) {
    return NextResponse.json(
      { error: "Missing required fields: inputMint, outputMint, amount, taker." },
      { status: 400 }
    );
  }

  const url = new URL(`${JUPITER_BASE}/swap/v2/order`);
  url.searchParams.set("inputMint", inputMint);
  url.searchParams.set("outputMint", outputMint);
  url.searchParams.set("amount", amount);
  url.searchParams.set("taker", taker);
  // 1% slippage — generous enough for live demos on volatile pairs
  url.searchParams.set("slippageBps", "100");

  try {
    const res = await fetch(url.toString(), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { error: `Jupiter quote failed: ${errText.slice(0, 200)}` },
        { status: 502 }
      );
    }

    const data = (await res.json()) as {
      transaction?: string;
      requestId?: string;
      inAmount?: string;
      outAmount?: string;
      otherAmountThreshold?: string;
      priceImpactPct?: string;
      routePlan?: Array<{ swapInfo?: { label?: string } }>;
      errorCode?: number;
      errorMessage?: string;
      error?: string;
    };

    // Jupiter returns 200 even for soft failures — check error fields
    if (data.errorMessage || data.error) {
      return NextResponse.json(
        { error: data.errorMessage ?? data.error ?? "Jupiter rejected the order." },
        { status: 400 }
      );
    }

    if (!data.transaction) {
      return NextResponse.json(
        { error: "Jupiter returned no transaction (no route found)." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      transaction: data.transaction,
      requestId: data.requestId,
      inAmount: data.inAmount,
      outAmount: data.outAmount,
      priceImpactPct: data.priceImpactPct,
      routes: (data.routePlan ?? [])
        .map((r) => r.swapInfo?.label)
        .filter((x): x is string => !!x),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Swap build failed" },
      { status: 500 }
    );
  }
}
