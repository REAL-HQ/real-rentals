// After a publish, the old build's script files are removed. A tab opened before
// the publish then fails to load the next page or tab it opens (for example
// Bookings) and showed "This Page Didn't Load" until a full refresh. These
// helpers spot that case and refresh the page once to pick up the new build.

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading (?:CSS )?chunk [^ ]+ failed|is not a valid JavaScript MIME type|Failed to load module script/i;

/** True when an error means a script file from an older build is gone. */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const e = error as { name?: unknown; message?: unknown };
  const text = typeof error === "string" ? error : `${String(e.name ?? "")} ${String(e.message ?? "")}`;
  return CHUNK_ERROR.test(text);
}

export const CHUNK_RELOAD_KEY = "rr:chunk-reload-at";
/** One automatic refresh per minute at most, so a real outage cannot loop. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

type ReloadEnv = {
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  reload?: () => void;
  now?: () => number;
};

function browserEnv(): ReloadEnv {
  if (typeof window === "undefined") return {};
  let storage: ReloadEnv["storage"] = null;
  try { storage = window.sessionStorage; } catch { storage = null; }
  return { storage, reload: () => window.location.reload(), now: () => Date.now() };
}

/** Refresh the page once for a missing-chunk error. Returns true when a refresh started. */
export function reloadOnceForChunkError(error: unknown, env: ReloadEnv = browserEnv()): boolean {
  if (!isChunkLoadError(error) || !env.reload) return false;
  const now = (env.now ?? Date.now)();
  try {
    const last = Number(env.storage?.getItem(CHUNK_RELOAD_KEY) ?? 0);
    if (Number.isFinite(last) && last > 0 && now - last < CHUNK_RELOAD_WINDOW_MS) return false;
    env.storage?.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Storage blocked: still refresh once; the window guard is best effort.
  }
  env.reload();
  return true;
}

/** Wrap a dynamic import so a missing chunk refreshes the page instead of crashing it. */
export function loadWithChunkReload<T>(load: () => Promise<T>, env?: ReloadEnv): Promise<T> {
  return load().catch((error: unknown) => {
    if (reloadOnceForChunkError(error, env)) return new Promise<T>(() => {});
    throw error;
  });
}

let installed = false;
/** Vite fires vite:preloadError when a chunk it preloads is missing. */
export function installChunkReloadListener(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("vite:preloadError", (event: Event) => {
    const payload = (event as Event & { payload?: unknown }).payload;
    if (reloadOnceForChunkError(payload ?? new Error("Unable to preload CSS"))) event.preventDefault();
  });
}
