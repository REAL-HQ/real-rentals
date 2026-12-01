// Light half of staff View As: the context and the drop-in useServerFn hook.
// Shared components (DocumentVault, ConditionUploader) import only this file,
// so admin bundles never pull in the portal read list or the demo data. The
// rules live in ./view-as.tsx, which provides `resolve` to this context.
import { createContext, useContext, useMemo } from "react";
import { useServerFn } from "@tanstack/react-start";
import type { ViewAsState } from "@/lib/driver-view-as";

export type ViewAsResolve = <F extends (...a: any[]) => Promise<any>>(fn: F, call: F) => F;
export type ViewAsContextValue = { state: ViewAsState; resolve: ViewAsResolve } | null;

export const ViewAsCtx = createContext<ViewAsContextValue>(null);

export function useViewAs(): ViewAsState | null {
  return useContext(ViewAsCtx)?.state ?? null;
}

/** True while staff are viewing the portal as a driver (demo or real). */
export function useViewOnly(): boolean {
  return useContext(ViewAsCtx) != null;
}

/** Drop-in for useServerFn in Driver Portal code. Plain useServerFn outside View As. */
export function useViewAsServerFn<F extends (...a: any[]) => Promise<any>>(fn: F): F {
  const call = useServerFn(fn as any) as unknown as F;
  const ctx = useContext(ViewAsCtx);
  return useMemo(() => (ctx ? ctx.resolve(fn, call) : call), [ctx, fn, call]);
}
