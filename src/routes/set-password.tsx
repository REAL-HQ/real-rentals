import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AdminScale } from "@/components/admin/AdminScale";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/site/Logo";
import { Eye, EyeOff, Loader2, ShieldCheck, AlertTriangle } from "lucide-react";

/**
 * Where a set-password or reset link lands.
 *
 * Both arrive the same way: Supabase consumes the one-time token and drops the
 * visitor here already holding a recovery session. So the only thing this page
 * has to do is wait for that session to exist and then set a password on it.
 *
 * It handles the invite sent at Reserved and the Forgot Password link from
 * /login identically — an invite is a recovery link for an account that has
 * never had a password, which is the same transaction.
 */
const SET_PASSWORD_NEXT = ["/portal", "/owner", "/admin", "/login"] as const;
type SetPasswordNext = (typeof SET_PASSWORD_NEXT)[number];

export const Route = createFileRoute("/set-password")({
  validateSearch: (s: Record<string, unknown>): { next?: SetPasswordNext } => ({
    // Invites sent before the Owner Portal moved say next=/partner.
    next: s.next === "/partner" ? "/owner" : SET_PASSWORD_NEXT.includes(s.next as SetPasswordNext) ? (s.next as SetPasswordNext) : undefined,
  }),
  head: () => ({
    meta: [{ title: "Set Your Password — REAL RENTALS" }, { name: "robots", content: "noindex" }],
  }),
  component: ScaledSetPasswordPage,
});

type Phase = "waiting" | "ready" | "no-session" | "saved";

/** A back-office screen: shown at 90% like the rest of the back office (AdminScale). Phones are not scaled. */
function ScaledSetPasswordPage() {
  return (
    <>
      <AdminScale />
      <SetPasswordPage />
    </>
  );
}

function SetPasswordPage() {
  const navigate = useNavigate();
  const { next } = Route.useSearch();
  const [phase, setPhase] = useState<Phase>("waiting");
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let settled = false;
    const params = new URLSearchParams(window.location.search);
    const tokenHash = (params.get("token_hash") || "").trim();
    const type = (params.get("type") || "recovery") as "recovery" | "invite" | "signup" | "magiclink" | "email" | "email_change";

    const ready = () => {
      settled = true;
      setPhase("ready");
    };

    // A drivereal.com confirm/reset link carries token_hash. Verify it here
    // so the page works even if the visitor skipped /auth/confirm.
    if (tokenHash) {
      supabase.auth.verifyOtp({ token_hash: tokenHash, type }).then(({ error }) => {
        if (error) setPhase("no-session");
        else ready();
      });
    }

    // The session may already be established by the time this mounts, or it
    // may arrive moments later as the client parses the link. Listen for both.
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) ready();
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (session) ready();
    });

    // A link that was already used, or has expired, leaves no session at all.
    // Say so rather than showing a password box that cannot work.
    const timer = setTimeout(() => {
      if (!settled) setPhase("no-session");
    }, 4000);

    return () => {
      sub.subscription.unsubscribe();
      clearTimeout(timer);
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (pw.length < 8) return setErr("Use at least 8 characters.");
    if (pw !== confirm) return setErr("Those two passwords don't match.");
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setSaving(false);
    if (error) return setErr(error.message);
    setPhase("saved");
  }

  if (phase === "waiting") {
    return (
      <Shell>
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        <p className="mt-4 text-sm text-muted-foreground">Checking your link…</p>
      </Shell>
    );
  }

  if (phase === "no-session") {
    return (
      <Shell>
        <AlertTriangle className="w-10 h-10 text-real-red" strokeWidth={1.5} />
        <h1 className="mt-5 text-2xl font-semibold">That Link Has Expired</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Password links can only be used once, and they don't last long. Request a fresh one and
          it'll be in your inbox in a moment.
        </p>
        <Link
          to="/login"
          className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-real-red text-white px-6 py-2.5 text-sm font-medium"
        >
          Get A New Link
        </Link>
      </Shell>
    );
  }

  if (phase === "saved") {
    return (
      <Shell>
        <ShieldCheck className="w-10 h-10 text-real-red" strokeWidth={1.5} />
        <h1 className="mt-5 text-2xl font-semibold">You're All Set</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Your password is saved and you're signed in.
        </p>
        <button
          type="button"
          onClick={() => navigate({ to: next ?? "/login" })}
          className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-real-red text-white px-6 py-2.5 text-sm font-medium"
        >
          Continue
        </button>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-3xl font-semibold">Set Your Password</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Pick something you'll remember — this is how you'll get back in.
      </p>
      <form onSubmit={submit} className="mt-8 space-y-3 text-left">
        <div className="relative">
          <input
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            type={showPw ? "text" : "password"}
            required
            minLength={8}
            autoComplete="new-password"
            placeholder="New password"
            className="w-full bg-soft rounded-lg px-5 py-3 pr-12 text-sm"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? "Hide password" : "Show password"}
            className="absolute inset-y-0 right-3 flex items-center text-muted-foreground hover:text-foreground"
          >
            {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        <input
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          type={showPw ? "text" : "password"}
          required
          autoComplete="new-password"
          placeholder="Confirm password"
          className="w-full bg-soft rounded-lg px-5 py-3 text-sm"
        />
        {err && <div className="text-sm text-real-red">{err}</div>}
        <button
          disabled={saving}
          className="w-full min-h-11 rounded-lg bg-real-red text-white py-3 text-sm font-medium hover:bg-red-700 transition disabled:opacity-50 inline-flex items-center justify-center gap-2"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          Save Password
        </button>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-6 py-12 bg-background">
      <div className="w-full max-w-sm flex flex-col items-center text-center">
        <div className="mb-8">
          <Logo offset={false} />
        </div>
        {children}
      </div>
    </div>
  );
}
