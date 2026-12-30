import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  FIRST_NAME_TOKEN,
  WAITLIST_TEXT_LABELS,
  fillWaitlistText,
  waitlistTextProblem,
  type WaitlistTextKind,
  type WaitlistTextTemplates as T,
} from "@/lib/waitlist-texts";
import { getWaitlistTextTemplates, saveWaitlistTextTemplates } from "@/lib/waitlist-texts.functions";

// Settings → Automations → Waitlist Texts. The switches (Car Taken Text,
// Waitlist Car Available Text) are in the Automations list. Saving never sends.

const KINDS: WaitlistTextKind[] = ["carTaken", "carAvailable"];
const input = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm";

export function WaitlistTextTemplatesView(props: {
  t: T;
  defaults: T | null;
  busy: boolean;
  onChange: (t: T) => void;
  onSave: () => void;
}) {
  const { t, defaults, busy, onChange, onSave } = props;
  return (
    <section className="rounded-2xl border border-[#EDEDF0] bg-white p-4" data-testid="waitlist-text-templates">
      <h3 className="text-[15px] font-semibold text-[#111114]">Waitlist Texts</h3>
      <div className="mt-3 space-y-4">
        {KINDS.map((k) => {
          const problem = waitlistTextProblem(t[k]);
          return (
            <div key={k} className="rounded-xl border border-[#EDEDF0] p-3" data-testid={`waitlist-text-${k}`}>
              <div className="flex items-center justify-between gap-2">
                <h4 className="whitespace-nowrap text-sm font-semibold text-[#111114]">{WAITLIST_TEXT_LABELS[k]}</h4>
                <div className="flex items-center gap-3">
                  <button type="button" className="whitespace-nowrap rounded-full border border-[#EDEDF0] px-2.5 py-0.5 text-xs font-medium text-[#55555E]"
                    onClick={() => onChange({ ...t, [k]: `${t[k]}${t[k].endsWith(" ") || !t[k] ? "" : " "}${FIRST_NAME_TOKEN}` })}>
                    Insert {FIRST_NAME_TOKEN}
                  </button>
                  {defaults ? (
                    <button type="button" className="whitespace-nowrap text-xs text-[#55555E] underline" onClick={() => onChange({ ...t, [k]: defaults[k] })}>Reset To Default</button>
                  ) : null}
                </div>
              </div>
              <label className="mt-2 block text-xs font-medium text-muted-foreground">Text</label>
              <textarea className={input} rows={4} value={t[k]} onChange={(e) => onChange({ ...t, [k]: e.target.value })} aria-label={`${WAITLIST_TEXT_LABELS[k]} Text`} />
              <label className="mt-2 block text-xs font-medium text-muted-foreground">Preview</label>
              <p className="rounded-lg bg-[#F7F7F8] px-3 py-2 text-[13px] leading-relaxed text-[#111114]">{fillWaitlistText(t[k], "Jordan Smith")}</p>
              {problem ? <p className="mt-1 text-xs text-[#D03020]">{problem}</p> : null}
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end">
        <button type="button" disabled={busy || KINDS.some((k) => !!waitlistTextProblem(t[k]))} onClick={onSave}
          className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-[#D03020] px-4 text-sm font-semibold text-white hover:bg-[#B52818] disabled:opacity-50">
          {busy ? "Saving…" : "Save Texts"}
        </button>
      </div>
    </section>
  );
}

export function WaitlistTextTemplates() {
  const load = useServerFn(getWaitlistTextTemplates);
  const save = useServerFn(saveWaitlistTextTemplates);
  const [t, setT] = useState<T | null>(null);
  const [defaults, setDefaults] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    load().then((r) => { setT(r.templates); setDefaults(r.defaults); }).catch(() => toast.error("Could Not Load Waitlist Texts"));
  }, [load]);

  if (!t) return <p className="text-sm text-muted-foreground">Loading Waitlist Texts…</p>;

  const submit = async () => {
    setBusy(true);
    try {
      await save({ data: t });
      toast.success("Waitlist Texts Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };

  return <WaitlistTextTemplatesView t={t} defaults={defaults} busy={busy} onChange={setT} onSave={submit} />;
}
