import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function shortAddr(addr: string, chars = 4): string {
  if (!addr) return "";
  if (addr.length <= chars * 2 + 3) return addr;
  return `${addr.slice(0, chars)}…${addr.slice(-chars)}`;
}

/**
 * Convert a number to "spoken" form so the LLM/TTS pronounces decimals
 * naturally. e.g. 0.123 -> "0 point 1 2 3"
 */
export function spokenNumber(n: number, maxDecimals = 4): string {
  if (!isFinite(n)) return "infinity";
  const fixed = n.toFixed(maxDecimals).replace(/0+$/, "").replace(/\.$/, "");
  return fixed;
}
