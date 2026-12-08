import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AdminScale } from "@/components/admin/AdminScale";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/site/Logo";
import { AppSelect } from "@/components/ui/app-select";
import { Eye, EyeOff, Loader2, MailCheck } from "lucide-react";
import { requestPortalSignIn, verifyPortalSignIn } from "@/lib/portal-signin.functions";
import { requestPasswordReset } from "@/lib/password-reset.functions";
import { rememberPayIntent } from "@/lib/portal-pay-link";
import { verifyLoginRole } from "@/lib/login-roles.functions";
import { LOGIN_ROLES, LOGIN_ROLE_MISSING, parseLoginRole, type LoginRoleId } from "@/lib/login-roles";
import { readLoginRolePreference, rememberLoginRole } from "@/lib/login-role-preference";

/**
 * Unified sign-in for Driver, Owner and Team / Admin. The main-site Login button
 * lands here. Accounts come from approval, invite or Reserved, never from
 * this page.
 *
 * Password is the shared method. Drivers can still use an email code or a
 * one-time link (existing handoff emails). After a successful sign-in the
 * selected role is checked on the server before anyone is sent into that area.
 */
export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>): { signin?: string; pay?: "balance"; email?: string; role?: LoginRoleId } => ({
    signin: typeof s.signin === "string" ? s.signin : undefined,
    pay: s.pay === "balance" ? "balance" : undefined,
    email:
      typeof s.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())
        ? s.email.trim().toLowerCase()
        : undefined,
    role: parseLoginRole(s.role),
  }),
  head: () => ({
    meta: [
      { title: "Sign In — REAL RENTALS" },
      { name: "description", content: "Sign in to your REAL RENTALS driver portal, owner portal or admin back office." },
      { property: "og:title", content: "Sign In — REAL RENTALS" },
      { property: "og:description", content: "Sign in to your REAL RENTALS account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ScaledLoginPage,
});

type Mode = "password" | "code" | "enter" | "forgot" | "forgotSent";

/** A back-office screen: shown at 90% like the rest of the back office (AdminScale). Phones are not scaled. */
function ScaledLoginPage() {
  return (
    <>
      <AdminScale />
      <LoginPage />
    </>
  );
}

function LoginPage() {
  const navigate = useNavigate();
  const { signin, pay, email: emailPrefill, role: rolePrefill } = Route.useSearch();
  useEffect(() => { if (pay === "balance") rememberPayIntent(window.localStorage); }, [pay]);
  const request = useServerFn(requestPortalSignIn);
  const verify = useServerFn(verifyPortalSignIn);
  const requestReset = useServerFn(requestPasswordReset);
  const checkRole = useServerFn(verifyLoginRole);
  const [role, setRole] = useState<LoginRoleId>(rolePrefill ?? "driver");
  useEffect(() => {
    let selected = rolePrefill ?? "driver";
    try {
      selected = readLoginRolePreference(window.localStorage, rolePrefill);
      if (rolePrefill) rememberLoginRole(window.localStorage, rolePrefill);
    } catch {
      // Storage can be unavailable; the role menu still works.
    }
    setRole(selected);
  }, [rolePrefill]);
  const [email, setEmail] = useState(emailPrefill ?? "");
  useEffect(() => { if (emailPrefill) setEmail(emailPrefill); }, [emailPrefill]);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [mode, setMode] = useState<Mode>("password");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [wait, setWait] = useState(0);
  const linkTried = useRef(false);

  async function goIfAllowed(selected: LoginRoleId, replace = false) {
    const r = await checkRole({ data: { role: selected } });
    if (!r.ok) {
      setErr(r.error ?? LOGIN_ROLE_MISSING[selected]);
      return false;
    }
    if (r.destination === "/portal") {
      await navigate({ to: "/portal", replace, ...(pay === "balance" ? { search: { pay: "balance" } as any } : {}) });
    } else if (r.destination === "/owner") {
      await navigate({ to: "/owner", replace });
    } else {
      await navigate({ to: "/admin", replace });
    }
    return true;
  }

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (data.session && !signin && rolePrefill) {
        await goIfAllowed(rolePrefill, true);
      }
    });
  }, [navigate, signin, rolePrefill]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function finish(tokenHash: string) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
    if (error) throw new Error("Sign-in is unavailable right now. Please try again.");
    const allowed = await goIfAllowed(role || "driver", true);
    if (!allowed) await supabase.auth.signOut();
  }

  useEffect(() => {
    if (!signin || linkTried.current) return;
    linkTried.current = true;
    setLoading(true);
    if (!role) setRole("driver");
    verify({ data: { token: signin } })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.error);
        await finish(r.tokenHash);
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : "That link is invalid or has expired.");
        setMode("password");
        navigate({ to: "/login", search: { signin: undefined, pay, role: role || "driver" }, replace: true });
      })
      .finally(() => setLoading(false));
  }, [signin]); // eslint-disable-line react-hooks/exhaustive-deps

  function needRole(): LoginRoleId | null {
    if (!role) {
      setErr("Choose whether you're signing in as a Driver, Owner or Team / Admin.");
      return null;
    }
    return role;
  }

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (!needRole()) return;
    setErr(null);
    setLoading(true);
    try {
      const r = await request({ data: { email: email.trim() } });
      setWait(r.retryAfter);
      setCode("");
      setMode("enter");
    } catch {
      setErr("We couldn't start sign-in just now. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    const selected = needRole();
    if (!selected) return;
    setErr(null);
    setLoading(true);
    try {
      const r = await verify({ data: { email: email.trim(), code } });
      if (!r.ok) throw new Error(r.error);
      const { error } = await supabase.auth.verifyOtp({ token_hash: r.tokenHash, type: "magiclink" });
      if (error) throw new Error("Sign-in is unavailable right now. Please try again.");
      const allowed = await goIfAllowed(selected, true);
      if (!allowed) await supabase.auth.signOut();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "That code didn't work.");
    } finally {
      setLoading(false);
    }
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    if (mode === "forgot") {
      await requestReset({ data: { email: email.trim() } });
      setLoading(false);
      setMode("forgotSent");
      return;
    }
    const selected = needRole();
    if (!selected) {
      setLoading(false);
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: pw });
    if (error) {
      setLoading(false);
      return setErr(error.message);
    }
    const allowed = await goIfAllowed(selected);
    if (!allowed) await supabase.auth.signOut();
    setLoading(false);
  }

  const input = "w-full min-h-11 bg-soft rounded-lg px-5 text-base";
  const primary =
    "w-full min-h-11 rounded-lg bg-real-red text-primary-foreground text-sm font-medium hover:opacity-90 transition disabled:opacity-50 inline-flex items-center justify-center gap-2";
  const quiet = "inline-flex min-h-11 items-center justify-center px-2 text-sm text-muted-foreground hover:text-foreground hover:underline";

  function RolePicker() {
    return (
      <div className="mt-6 text-left">
        <div className="text-[11px] font-medium tracking-wide text-muted-foreground">Sign In As</div>
        <AppSelect
          className="mt-2 w-full min-h-11 bg-white text-base"
          value={role}
          placeholder="Choose Driver, Owner Or Team / Admin"
          aria-label="Sign In As"
          data-testid="login-role-select"
          onChange={(e) => {
            const selected = parseLoginRole(e.target.value);
            if (!selected) return;
            setRole(selected);
            setErr(null);
            try { rememberLoginRole(window.localStorage, selected); } catch { /* Storage is optional. */ }
          }}
        >
          {LOGIN_ROLES.map((r) => (
            <option key={r.id} value={r.id}>{r.label}</option>
          ))}
        </AppSelect>
      </div>
    );
  }

  if (signin && loading) {
    return (
      <Shell>
        <Loader2 className="w-8 h-8 animate-spin mx-auto text-real-red" />
        <p className="mt-4 text-sm text-muted-foreground">Signing you in…</p>
      </Shell>
    );
  }

  if (mode === "forgotSent") {
    return (
      <Shell>
        <MailCheck className="w-10 h-10 text-real-red mx-auto" strokeWidth={1.5} />
        <h1 className="mt-5 text-2xl font-semibold">Check Your Email</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          If an account exists for <span className="font-medium text-foreground">{email}</span>, we've sent a link to set a new password.
        </p>
        <button type="button" onClick={() => setMode("password")} className="mt-6 inline-flex min-h-11 items-center text-sm text-real-red hover:underline font-medium">
          Back To Sign In
        </button>
      </Shell>
    );
  }

  if (mode === "enter") {
    return (
      <Shell>
        <MailCheck className="w-10 h-10 text-real-red mx-auto" strokeWidth={1.5} />
        <h1 className="mt-5 text-2xl font-semibold">Enter Your Code</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          If <span className="font-medium text-foreground">{email}</span> is on file with us, we've emailed a 6-digit code and a
          one-time sign-in link. They expire in 10 minutes.
        </p>
        <form onSubmit={submitCode} className="mt-6 space-y-3 text-left">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="6-Digit Code"
            placeholder="6-digit code"
            className={`${input} text-center tracking-[0.4em] text-lg`}
            required
          />
          {err && <div className="text-sm text-real-red">{err}</div>}
          <button disabled={loading || code.length !== 6} className={primary}>
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Sign In
          </button>
        </form>
        <p className="mt-4 text-xs text-muted-foreground">
          Not there? Check Spam or Promotions, or call (888) 833-8280 · team@drivereal.com
        </p>
        <div className="mt-4 flex flex-col items-center gap-2">
          <button type="button" disabled={wait > 0 || loading} onClick={() => sendCode()} className="text-sm text-real-red font-medium hover:underline disabled:text-muted-foreground disabled:no-underline">
            {wait > 0 ? `Send A New Code In ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}` : "Send A New Code"}
          </button>
          <button type="button" onClick={() => { setMode("password"); setErr(null); }} className={quiet}>
            Use A Different Email
          </button>
        </div>
      </Shell>
    );
  }

  const isForgot = mode === "forgot";
  return (
    <Shell>
      <h1 className="text-3xl font-semibold">{isForgot ? "Reset Your Password" : "Sign In"}</h1>
      {isForgot && (
        <p className="mt-2 text-sm text-muted-foreground">
          We'll email you a link to set a new one.
        </p>
      )}

      {!isForgot && <RolePicker />}

      <form onSubmit={mode === "code" ? sendCode : submitPassword} className="mt-8 space-y-3 text-left">
        <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required autoComplete="email" placeholder="Email" aria-label="Email" className={input} />
        {mode === "password" && (
          <div className="relative">
            <input
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              type={showPw ? "text" : "password"}
              required
              autoComplete="current-password"
              placeholder="Password"
              aria-label="Password"
              className={`${input} pr-12`}
            />
            <button type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground">
              {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        )}
        {err && <div className="text-sm text-real-red">{err}</div>}
        <button disabled={loading} className={primary}>
          {loading && <Loader2 className="w-4 h-4 animate-spin" />}
          {mode === "code" ? "Email Me A Code" : isForgot ? "Send Reset Link" : "Sign In"}
        </button>
      </form>

      <div className="mt-4 flex flex-col items-center gap-2">
        {!isForgot && role === "driver" && mode === "password" ? (
          <button type="button" onClick={() => { setMode("code"); setErr(null); }} className="inline-flex min-h-11 items-center text-sm text-real-red hover:underline font-medium">
            Email Me A Code Instead
          </button>
        ) : null}
        {mode === "code" ? (
          <button type="button" onClick={() => { setMode("password"); setErr(null); }} className={quiet}>
            Use My Password Instead
          </button>
        ) : (
          <button type="button" onClick={() => { setMode(isForgot ? "password" : "forgot"); setErr(null); }} className={quiet}>
            {isForgot ? "Back To Password Sign In" : "Forgot Your Password?"}
          </button>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-6 py-12 bg-background">
      <div className="w-full max-w-sm text-center">
        <div className="mb-8 flex justify-center">
          <Logo offset={false} />
        </div>
        {children}
      </div>
    </div>
  );
}
