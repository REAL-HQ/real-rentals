import { ShieldCheck } from "lucide-react";
import { FileUploader, type UploadFn } from "@/components/FileUploader";
import { AppSelect } from "@/components/ui/app-select";
import { CheckboxInput } from "@/components/ui/checkbox-input";
import { SmsConsentField } from "@/components/site/SmsConsentField";
import { INSURANCE_CONSENT_ITEMS } from "@/lib/insurance-consent";

/**
 * The checkbox sits under the text here, so the visible label says "above".
 * The logged evidence (INSURANCE_CONSENT_TEXT and VERSION) is unchanged and
 * identical to /apply; the server never stores browser text.
 */
export const RENEWAL_INSURANCE_CONSENT_LABEL = "I have read and agree to the Insurance Authorization above.";
import { US_STATES } from "@/lib/us-states";

export type RenewalFormValue = {
  address: string;
  city: string;
  state: string;
  zip: string;
  insuranceConsent: boolean;
  smsConsent: boolean;
};

const input = "h-11 w-full rounded-lg border border-border bg-white px-3 text-[15px] text-foreground";

/**
 * Renter-facing Renewal form. Pure: the route owns loading and saving.
 * Copy rules: no insurer, broker or GPS names; Reservation Fee, never deposit.
 */
export function RenewalForm({
  firstName,
  value,
  onChange,
  licenseOnFile,
  licenseName,
  uploadLicense,
  errors,
  busy,
  onSubmit,
}: {
  firstName: string | null;
  value: RenewalFormValue;
  onChange: (v: RenewalFormValue) => void;
  licenseOnFile: boolean;
  licenseName: string | null;
  uploadLicense: UploadFn;
  errors: string[];
  busy?: boolean;
  onSubmit: () => void;
}) {
  const set = (patch: Partial<RenewalFormValue>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-6" data-testid="renewal-form">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Welcome Back{firstName ? `, ${firstName}` : ""}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          You're already approved. Confirm a few details so we can set up your next rental.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Address</h2>
        <input className={input} placeholder="Street" value={value.address} onChange={(e) => set({ address: e.target.value })} aria-label="Street" />
        <div className="grid grid-cols-[1fr_96px_110px] gap-2">
          <input className={input} placeholder="City" value={value.city} onChange={(e) => set({ city: e.target.value })} aria-label="City" />
          <AppSelect value={value.state} onChange={(e) => set({ state: e.target.value })} aria-label="State" placeholder="State">
            <option value="">State</option>
            {US_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code}
              </option>
            ))}
          </AppSelect>
          <input className={input} placeholder="ZIP" inputMode="numeric" value={value.zip} onChange={(e) => set({ zip: e.target.value })} aria-label="ZIP" />
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">License</h2>
        <p className="text-sm text-muted-foreground">A clear photo of the front of your driver's license.</p>
        {licenseName || licenseOnFile ? <p className="text-sm text-green-700">Photo Received</p> : null}
        <FileUploader upload={uploadLicense} autoStart accept="image/*,application/pdf" camera multiple={false} maxFiles={1} disabled={busy} variant="inline" title={licenseName || licenseOnFile ? "Replace Photo" : "Add Photo"} />
      </section>

      <section className="rounded-xl border border-border bg-soft p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-real-red" />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-foreground">Insurance Authorization</div>
            <p className="mt-1 text-sm text-muted-foreground">Insurance is included, with the policy in your name.</p>
          </div>
        </div>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-[13px] leading-relaxed text-muted-foreground">
          {INSURANCE_CONSENT_ITEMS.map((item) => (
            <li key={item.title}>
              <span className="font-semibold text-foreground">{item.title}.</span> {item.text}
            </li>
          ))}
        </ol>
        <label className="mt-4 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-border bg-white p-3">
          <CheckboxInput checked={value.insuranceConsent} onChange={(e) => set({ insuranceConsent: e.target.checked })} boxClassName="mt-px" />
          <span className="text-sm font-medium text-foreground">{RENEWAL_INSURANCE_CONSENT_LABEL}</span>
        </label>
      </section>

      <SmsConsentField checked={value.smsConsent} onChange={(v) => set({ smsConsent: v })} />

      {errors.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-red-700" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}

      <button
        type="button"
        disabled={busy}
        onClick={onSubmit}
        className="h-12 w-full rounded-lg bg-[#111114] text-[15px] font-semibold text-white disabled:opacity-50"
        data-testid="renewal-submit"
      >
        {busy ? "Saving" : "Submit"}
      </button>
    </div>
  );
}
