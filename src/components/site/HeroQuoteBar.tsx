import { etToday } from "@/lib/money-rules";
import { AppSelect } from "@/components/ui/app-select";
import { PhoneLink } from "./PhoneLink";
import { ReactNode, useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import heroBg from "@/assets/hero-bg.jpg";
import { FadeUp } from "./FadeUp";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type CityOpt = { slug: string; label: string };

export function HeroQuoteBar({
  headline,
  subhead,
  eyebrow,
  presetCitySlug,
  presetCityLabel,
}: {
  headline: string;
  subhead: ReactNode;
  eyebrow?: string;
  presetCitySlug?: string;
  presetCityLabel?: string;
}) {
  const [cities, setCities] = useState<CityOpt[]>(
    presetCitySlug && presetCityLabel ? [{ slug: presetCitySlug, label: presetCityLabel }] : [],
  );
  const [city, setCity] = useState(presetCitySlug ?? "");
  const [pickup, setPickup] = useState("");
  const today = useMemo(() => etToday(), []);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("sites")
        .select("slug, title, status, markets(name, state)")
        .eq("is_published", true);
      const opts = ((data ?? []) as any[])
        .filter((r) => r.status === "live")
        .map((r) => {
          const name = r.markets?.name ?? r.title;
          const state = r.markets?.state;
          return { slug: r.slug as string, label: state ? `${name}, ${state}` : name };
        });
      // Ensure the preset city is present in the list even if it's not live yet
      if (presetCitySlug && !opts.find((o) => o.slug === presetCitySlug) && presetCityLabel) {
        opts.unshift({ slug: presetCitySlug, label: presetCityLabel });
      }
      setCities(opts);
    })();
  }, [presetCitySlug, presetCityLabel]);

  function submit() {
    const target = city || presetCitySlug;
    if (!target || !pickup) return;
    if (presetCitySlug && target === presetCitySlug) {
      document.getElementById("quote-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const qs = new URLSearchParams();
    qs.set("city", target);
    qs.set("pickup", pickup);
    window.location.href = `/apply?${qs.toString()}#quote-form`;
  }

  return (
    <section className="relative isolate overflow-hidden flex flex-col min-h-[620px] md:min-h-[88vh] px-6 md:px-12 pt-24 md:pt-32 pb-10 md:pb-16 text-center text-white">
      <div aria-hidden className="absolute inset-0 -z-20 bg-cover bg-center" style={{ backgroundImage: `url(${heroBg})` }} />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-black/80 via-black/15 to-black/90" />
      <FadeUp>
        {eyebrow && (
          <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red ">{eyebrow}</div>
        )}
        <h1 className="mt-4 text-[40px] md:text-[72px] leading-[1.02] font-semibold text-white drop-shadow-[0_2px_24px_rgba(0,0,0,0.6)]">
          {headline}
        </h1>
        <p className="mt-5 max-w-5xl mx-auto text-base leading-relaxed text-white/85 whitespace-pre-wrap md:text-xl">
          {subhead}
        </p>
      </FadeUp>

      <FadeUp delay={80} className="mt-auto w-full">
        <div className="mt-10 md:mt-16 max-w-5xl mx-auto bg-white rounded-2xl shadow-2xl shadow-black/40 p-5 md:p-6 text-left text-foreground">
          <div className="grid grid-cols-1 md:grid-cols-[1.4fr_1fr_auto] gap-3 md:gap-4 items-end">
            <SelectField
              label="City"
              value={city}
              onChange={setCity}
              placeholder="Select Your City"
              options={cities.map((c) => ({ value: c.slug, label: c.label }))}
            />
            {/* No return date. It is a contractual date and this is a lead bar. */}
            <DateField label="Start Date" min={today} value={pickup} onChange={setPickup} />
            <button
              type="button"
              onClick={submit}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-real-red text-white px-6 text-sm font-semibold h-[46px] hover:opacity-90 transition active:scale-95"
            >
              Get My Quote <ArrowRight className="w-4 h-4" />
            </button>
          </div>
          <p className="mt-4 text-center text-xs md:text-sm text-muted-foreground">
            Quick quote. Unlimited miles, insurance included, maintenance included, no deposit. We'll confirm your car on a fast call.
          </p>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Questions? Call{" "}
            <PhoneLink placement="hero" className="inline-flex min-h-11 items-center font-medium text-foreground/80 underline-offset-4 hover:text-foreground hover:underline" />
          </p>
        </div>
      </FadeUp>
    </section>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-[10px] md:text-[11px] tracking-[0.18em] text-muted-foreground font-semibold">{label}</span>
      <div className="relative mt-1.5">
        <AppSelect aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-auto w-full rounded-lg border border-border bg-white px-4 py-3 pr-3 text-sm font-medium text-foreground focus:outline-none focus:border-real-red"
        >
          {placeholder && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </AppSelect>
      </div>
    </label>
  );
}

function DateField({ label, value, onChange, min }: { label: string; value: string; onChange: (v: string) => void; min?: string }) {
  return (
    <label className="block">
      <span className="text-[10px] md:text-[11px] tracking-[0.18em] text-muted-foreground font-semibold">{label}</span>
      <DatePickerInput
        type="date"
        min={min}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded-lg border border-border bg-white px-4 py-3 text-sm font-medium text-foreground focus:outline-none focus:border-real-red"
      />
    </label>
  );
}