import { useCallback, useState } from "react";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";

/**
 * Saved navigation state only; never persist unsaved form values or evidence.
 * Outside a router (static previews and render tests) it keeps the value in
 * component state instead, so a panel renders the same either way.
 */
export function useAdminSearchState<T extends string>(key: string, fallback: T, allowed?: readonly T[]) {
  const router = useRouter({ warn: false });
  return router ? useUrlState(key, fallback, allowed) : useLocalState(fallback);
}

function useUrlState<T extends string>(key: string, fallback: T, allowed?: readonly T[]) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const raw = search[key];
  const value = typeof raw === "string" && (!allowed || allowed.includes(raw as T)) ? raw as T : fallback;
  const set = useCallback((next: T) => {
    void navigate({ to: "/admin", resetScroll: false, search: (prev: Record<string, unknown>) => ({ ...prev, [key]: next === fallback ? undefined : next }), replace: true } as never);
  }, [navigate, key, fallback]);
  return [value, set] as const;
}

function useLocalState<T extends string>(fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  const set = useCallback((next: T) => setValue(next), []);
  return [value, set] as const;
}
