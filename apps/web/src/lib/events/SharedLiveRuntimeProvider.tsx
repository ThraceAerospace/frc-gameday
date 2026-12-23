"use client";

import { useEffect, type ReactNode } from "react";
import { registerSharedLiveRuntime } from "./sharedWorkerClient";

/**
 * Route-level lease keeps the SharedWorker available. The WebSocket opens
 * only after a component subscribes to a canonical event snapshot.
 */
export function SharedLiveRuntimeProvider({ children }: { children: ReactNode }) {
  useEffect(() => registerSharedLiveRuntime(), []);
  return children;
}
