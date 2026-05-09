"use client";

import { useCallback, useEffect, useState } from "react";
import {
  connectPhantom,
  disconnectPhantom,
  getPhantom,
  getBalances,
  type Balance,
} from "./solana";

/**
 * Tiny wallet state hook. Mirrors `useWallet()` from wallet-adapter
 * but only handles Phantom and only what VoxTrade needs.
 */
export function useWallet() {
  const [address, setAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [refreshingBalances, setRefreshingBalances] = useState(false);

  // Try silent reconnect on mount (Phantom remembers approved sites)
  useEffect(() => {
    const provider = getPhantom();
    if (!provider) return;

    let cancelled = false;
    void provider
      .connect({ onlyIfTrusted: true })
      .then((res) => {
        if (cancelled) return;
        setAddress(res.publicKey.toBase58());
      })
      .catch(() => {
        // Silent failure — user just needs to click connect.
      });

    const handleDisconnect = () => {
      if (cancelled) return;
      setAddress(null);
      setBalances([]);
    };
    provider.on?.("disconnect", handleDisconnect);

    return () => {
      cancelled = true;
      provider.removeListener?.("disconnect", handleDisconnect);
    };
  }, []);

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(null);
    try {
      const addr = await connectPhantom();
      setAddress(addr);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connection failed");
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    await disconnectPhantom();
    setAddress(null);
    setBalances([]);
  }, []);

  const refreshBalances = useCallback(async () => {
    if (!address) return;
    setRefreshingBalances(true);
    try {
      const b = await getBalances(address);
      setBalances(b);
    } catch (e) {
      console.warn("balance refresh failed:", e);
    } finally {
      setRefreshingBalances(false);
    }
  }, [address]);

  // Auto-refresh balances when wallet connects
  useEffect(() => {
    if (!address) return;
    void refreshBalances();
  }, [address, refreshBalances]);

  return {
    address,
    connecting,
    connected: !!address,
    error,
    balances,
    refreshingBalances,
    connect,
    disconnect,
    refreshBalances,
  };
}
