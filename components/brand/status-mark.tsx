"use client";

import { useId } from "react";

import { useModemStatus } from "@/hooks/use-modem-status";
import { cn } from "@/lib/utils";

export type MarkState = "connected" | "connecting" | "offline";

// Shared status store, so the mark adds no request of its own.
export function useMarkState(): MarkState {
  const { data, isLoading, isStale, error } = useModemStatus();
  if (error && isStale) return "offline";
  if (isLoading || !data) return "connecting";
  const conn = data.connectivity?.status;
  if (conn === "disconnected") return "offline";
  if (
    conn === "recovery" ||
    data.system_state === "initializing" ||
    data.system_state === "recovery_in_progress"
  ) {
    return "connecting";
  }
  return "connected";
}

// The QManager mark (geometry and tones of public/qmanager-mark.svg) showing the connection state.
export function StatusMark({ className }: { className?: string }) {
  return <StatusMarkView state={useMarkState()} className={className} />;
}

// The same mark for a caller that already knows the state (the pre-login overview reads its
// own public status; calling the authenticated store from there would 401).
export function StatusMarkView({ state, className }: { state: MarkState; className?: string }) {
  const notch = useId();
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      data-state={state}
      className={cn(
        state === "offline" && "mark-fade motion-reduce:animate-none motion-reduce:opacity-40",
        state === "connected" && "mark-breathe motion-reduce:animate-none",
        className,
      )}
    >
      <defs>
        <mask id={notch} maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48">
          <rect width="48" height="48" fill="white" />
          <path d="M24 24 L40.617 40.617" stroke="black" strokeWidth="14" strokeLinecap="round" />
        </mask>
      </defs>
      <g mask={`url(#${notch})`}>
        <circle
          cx="24"
          cy="24"
          r="18.5"
          stroke="#2b7fff"
          style={{ stroke: "oklch(0.623 0.214 259.815)" }}
          strokeWidth="7"
          opacity={state === "connecting" ? 0.35 : 1}
        />
        {state === "connecting" ? (
          <circle
            cx="24"
            cy="24"
            r="18.5"
            stroke="#1447e6"
            style={{ stroke: "oklch(0.488 0.243 264.376)" }}
            strokeWidth="7"
            strokeDasharray="30 87"
            strokeLinecap="round"
            className="mark-spin motion-reduce:animate-none"
          />
        ) : null}
      </g>
      <path
        d="M24 24 L40.617 40.617"
        stroke="#1447e6"
        style={{ stroke: "oklch(0.488 0.243 264.376)" }}
        strokeWidth="7"
        strokeLinecap="round"
      />
    </svg>
  );
}
