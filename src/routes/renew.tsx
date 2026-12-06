import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/site/Logo";
import { RenewalForm, type RenewalFormValue } from "@/components/site/RenewalForm";
import { useResumeToken } from "@/lib/resume-token";
import { getRenewal, requestRenewalUpload, submitRenewal } from "@/lib/returning-renter.functions";
import { renewalProblems } from "@/lib/returning-renter";
import type { RenewalView } from "@/lib/returning-renter.server";

/**
 * Returning renter Renewal link (/renew?t=...). Same token as every renter
 * link; the token leaves the address bar on first paint (useResumeToken).
 */
export const Route = createFileRoute("/renew")({
  validateSearch: (s: Record<string, unknown>): { t?: string } => {
    const t = typeof s.t === "string" ? s.t.trim() : "";
    return t ? { t } : {};
  },
  component: RenewPage,
  head: () => ({
    meta: [
      { title: "Welcome Back | REAL RENTALS" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
});

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf" };

function RenewPage() {
  const { t } = Route.useSearch();
  const token = useResumeToken(t);
  const load = useServerFn(getRenewal);
  const grant = useServerFn(requestRenewalUpload);
  const submit = useServerFn(submitRenewal);
  const [view, setView] = useState<RenewalView | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [value, setValue] = useState<RenewalFormValue>({ address: "", city: "", state: "", zip: "", insuranceConsent: false, smsConsent: false });
  const [licensePath, setLicensePath] = useState<string | null>(null);
  const [licenseName, setLicenseName] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (token === undefined) return;
    if (!token) {
      setFatal("This link is no longer open. Text or email us and we'll send a new one.");
      return;
    }
    load({ data: { token } })
      .then((v) => {
        setView(v);
        setDone(v.completed);
        setValue((cur) => ({ ...cur, address: v.address ?? "", city: v.city ?? "", state: v.state ?? "", zip: v.zip ?? "" }));
      })
      .catch((e) => setFatal(e instanceof Error ? e.message : "This link is no longer open."));
  }, [token, load]);

  async function uploadLicense(file: File) {
    if (!token) throw new Error("This link is no longer open.");
    const ext = EXT[file.type] ?? (file.name.split(".").pop() ?? "jpg").toLowerCase();
    const g = await grant({ data: { token, ext: ext as any } });
    const up = await supabase.storage.from(g.bucket).uploadToSignedUrl(g.path, g.uploadToken, file, { contentType: file.type || undefined });
    if (up.error) throw new Error("The photo didn't upload. Try again.");
    setLicensePath(g.path);
    setLicenseName(file.name);
  }

  async function onSubmit() {
    if (!token || !view) return;
    const local = renewalProblems({ ...value, licensePath }, view.licenseOnFile);
    setErrors(local);
    if (local.length) return;
    setBusy(true);
    try {
      const res = await submit({ data: { token, ...value, licensePath } });
      if (!res.ok) setErrors(res.errors);
      else setDone(true);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : "Something went wrong. Try again."]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-6">
      <div className="mb-6"><Logo /></div>
      {fatal ? (
        <p className="text-sm text-foreground">{fatal}</p>
      ) : !view ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : done ? (
        <div data-testid="renewal-done">
          <h1 className="text-2xl font-semibold text-foreground">All Set</h1>
          <p className="mt-2 text-sm text-muted-foreground">Thanks. We'll reach out to choose your car and pickup time.</p>
        </div>
      ) : (
        <RenewalForm
          firstName={view.firstName}
          value={value}
          onChange={setValue}
          licenseOnFile={view.licenseOnFile}
          licenseName={licenseName}
          uploadLicense={uploadLicense}
          errors={errors}
          busy={busy}
          onSubmit={() => void onSubmit()}
        />
      )}
    </main>
  );
}
