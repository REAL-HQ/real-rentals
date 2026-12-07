import { useCallback } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";

/** Saved navigation state only; never persist unsaved form values or evidence. */
export function useAdminSearchState<T extends string>(key: string, fallback: T, allowed?: readonly T[]) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const raw = search[key];
  const value = typeof raw === "string" && (!allowed || allowed.includes(raw as T)) ? raw as T : fallback;
  const set = useCallback((next: T) => {
    void navigate({ to: "/admin", search: (prev: Record<string, unknown>) => ({ ...prev, [key]: next === fallback ? undefined : next }), replace: true } as never);
  }, [navigate, key, fallback]);
  return [value, set] as const;
}