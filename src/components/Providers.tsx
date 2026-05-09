"use client";

import { ConversationProvider } from "@elevenlabs/react";
import { ReactNode } from "react";

const AGENT_ID = process.env.NEXT_PUBLIC_ELEVENLABS_AGENT_ID;

export function Providers({ children }: { children: ReactNode }) {
  if (!AGENT_ID) {
    // Render a soft warning rather than crashing — the app still loads,
    // and the voice button surfaces the missing-config error inline.
    return <>{children}</>;
  }

  return (
    <ConversationProvider agentId={AGENT_ID}>{children}</ConversationProvider>
  );
}
