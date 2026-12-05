import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { openResumeLink } from "@/lib/applications.functions";
import { ApplicationWizard } from "@/components/site/ApplicationWizard";
import { ApplicantDocumentsPanel } from "@/components/site/ApplicantDocumentsPanel";
import { useResumeToken, storeResumeToken } from "@/lib/resume-token";
import { activeDeviceDraftToken, forgetDeviceDraft, rememberDeviceDraft } from "@/lib/device-draft";
import { WelcomeBack } from "@/components/site/WelcomeBack";
import { thankYouView } from "@/lib/secure-link-copy";
import { Logo } from "@/components/site/Logo";
import { portalLoginUrl } from "@/lib/portal-handoff";
import { StepOneThankYou } from "@/components/site/StepOneThankYou";
import { clearStepOneJustSubmitted, stepOneJustSubmitted } from "@/lib/step-one-thank-you";

export const Route = createFileRoute("/thank-you")({
  // `t` is a resume token, not an application id. The id used to travel here
  // and was the only thing standing between a forwarded link and somebody
  // else's application; see src/lib/resume-tokens.server.ts.
  validateSearch: (s: Record<string, unknown>): { t?: string } => {
    const t = typeof s.t === "string" ? s.t.trim() : "";
    return t ? { t } : {};
  },
  head: () => ({
    meta: [
      { title: "Your Application — REAL RENTALS" },
      { name: "description", content: "Finish your REAL RENTALS driver application." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Your Application — REAL RENTALS" },
      { property: "og:description", content: "Finish your REAL RENTALS driver application." },
    ],
  }),
  component: ThankYouPage,
});

type OpenState =
  | { kind: "wait" }
  | { kind: "missing" }
  | { kind: "expired" }
  | { kind: "wizard"; token: string; documentsOnly?: boolean }
  | { kind: "approved"; email: string };

const exchanges = new Map<string, Promise<{ token: string | null; portal?: { email: string } | null; documentsOnly?: boolean }>>();

function ThankYouPage() {
  const { t } = Route.useSearch();
  // The token is stashed for this tab and stripped from the address bar, so
  // the credential is not sitting in history, screenshots or any third-party
  // script's view of location.href. See resume-token.client.ts.
  const raw = useResumeToken(t);
  const open = useServerFn(openResumeLink);
  const [state, setState] = useState<OpenState>({ kind: "wait" });
  // Right after Step 1 the applicant sees the short thank-you page first;
  // "Upload Documents" opens Step 2 below. Resumed links go straight to Step 2.
  const [welcome, setWelcome] = useState(false);
  useEffect(() => {
    setWelcome(stepOneJustSubmitted());
  }, []);

  useEffect(() => {
    if (raw === undefined) return;
    // No token in the URL or this tab: a phone that discarded the tab, an app
    // switch, or the link opened in another browser tab. A draft this device
    // saved recently reopens without asking for a secure link (Dolmar, Dec 5).
    const fromDevice = raw ? null : activeDeviceDraftToken(Date.now());
    const token = raw || fromDevice;
    if (!token) {
      setState({ kind: "missing" });
      return;
    }
    if (fromDevice) storeResumeToken(fromDevice);
    let live = true;
    // One request per link even if the effect re-runs (Strict Mode, remount):
    // a second request for a single-use link would find it already used.
    let pending = exchanges.get(token);
    if (!pending) {
      pending = open({ data: { token: token } });
      exchanges.set(token, pending);
    }
    pending
      .then((r) => {
        if (!live) return;
        if (r.portal) {
          forgetDeviceDraft(token);
          setState({ kind: "approved", email: r.portal.email || "" });
          return;
        }
        if (r.token && r.token !== token) storeResumeToken(r.token);
        if (r.token && r.documentsOnly !== true) rememberDeviceDraft(r.token);
        if (r.token) setState({ kind: "wizard", token: r.token, documentsOnly: r.documentsOnly === true });
        else {
          // A dead or handed-off link is not kept on the device.
          forgetDeviceDraft(token);
          setState({ kind: "expired" });
        }
      })
      .catch(() => live && setState({ kind: "expired" }));
    return () => {
      live = false;
    };
  }, [raw, open]);

  const view =
    state.kind === "wait"
      ? thankYouView(undefined)
      : state.kind === "missing"
        ? thankYouView(null)
        : state.kind === "expired"
          ? thankYouView("")
          : state.kind === "approved"
            ? thankYouView(null, { email: state.email })
            : thankYouView(state.token);

  if (view === "wait") return null;
  if (view === "missing" || view === "expired") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-lg w-full">
          <WelcomeBack missing={view === "missing"} expired={view === "expired"} />
        </div>
      </div>
    );
  }

  if (view === "approved" && state.kind === "approved") {
    const href = portalLoginUrl(state.email || null);
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-lg w-full rounded-2xl border border-border bg-white p-8 text-center">
          <div className="flex justify-center">
            <Logo offset={false} />
          </div>
          <h1 className="mt-6 text-2xl font-semibold">Sign In To Your Driver Portal</h1>
          <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
            Your rental is underway. Sign in to your driver portal to see your payments, receipts and documents. We'll
            email you a sign-in code — no password needed.
          </p>
          <Link
            to="/login"
            search={state.email ? ({ email: state.email } as any) : ({} as any)}
            className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-real-red text-white px-6 py-2.5 text-sm font-medium"
          >
            Sign In To Your Driver Portal
          </Link>
          <p className="mt-4 text-xs text-muted-foreground break-all">{href}</p>
        </div>
      </div>
    );
  }

  if (state.kind !== "wizard") return null;
  // Approved, not picked up yet (t466u): documents only, no wizard.
  if (state.documentsOnly) return <ApplicantDocumentsPanel token={state.token} />;
  if (welcome) {
    return (
      <StepOneThankYou
        onContinue={() => {
          clearStepOneJustSubmitted();
          setWelcome(false);
          if (typeof window !== "undefined") window.scrollTo(0, 0);
        }}
      />
    );
  }
  return (
    // Matches /apply: one logo, carried by the wizard's own panel.
    <div className="min-h-screen bg-background">
      <ApplicationWizard token={state.token} />
    </div>
  );
}
