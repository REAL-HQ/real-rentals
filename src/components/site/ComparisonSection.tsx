import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { FadeUp } from "./FadeUp";
import { fmtDate } from "@/lib/date-format";
import { DEFAULT_COMPARISON, normalizeComparisonRows, parseComparison } from "@/lib/comparison-chart";

export function ComparisonSection({ siteId }: { siteId?: string }) {
  const [data, setData] = useState(DEFAULT_COMPARISON);

  useEffect(() => {
    async function load() {
      let query = supabase.from("site_content").select("value").eq("key", "comparison");
      if (siteId) {
        query = query.eq("site_id", siteId);
      } else {
        query = query.is("site_id", null);
      }
      const { data: row } = await query.maybeSingle();
      if (row?.value) {
        const parsed = parseComparison(row.value);
        if (parsed) setData({ ...parsed, rows: normalizeComparisonRows(parsed.rows) });
      }
    }
    load();
  }, [siteId]);

  const [colReal, colUber, colTrad] = data.columns;

  const cellToneClass = (text: string): string => {
    const t = text.toLowerCase().trim();
    const negative = t.startsWith("restrictive") || t.startsWith("not ") || t.startsWith("often") || t.startsWith("~$") || t.startsWith("call ") || t.startsWith("rental") || t === "varies" || t === "single platform";
    const positive = t === "yes" || t === "no" || t === "included" || t.startsWith("insurance included") || t.startsWith("maintenance included") || t.startsWith("unlimited") || t.startsWith("any ") || t.startsWith("as soon") || t.startsWith("local ") || t.startsWith("one low") || t.startsWith("no deposit");
    if (negative) return "text-[#D70015]";
    if (positive) return "text-[#1F7F36]";
    return "text-muted-foreground";
  };

  return (
    <section className="bg-soft py-14 md:py-20">
      <div className="container-real">
        <FadeUp className="text-center mb-10">
          <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red ">Why Drivers Choose Us</div>
          <h2 className="mt-3 text-3xl md:text-5xl">{data.title}</h2>
        </FadeUp>

        <FadeUp delay={60}>
          <div className="overflow-x-auto -mx-4 px-4 md:mx-0 md:px-0">
            <div className="min-w-[640px] rounded-2xl border border-border bg-white overflow-hidden shadow-sm">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="text-left px-5 md:px-6 py-5 text-[11px] font-semibold tracking-[0.2em] text-muted-foreground border-b border-border border-r bg-white w-[28%]">
                      Feature
                    </th>
                    <th className="px-5 md:px-6 py-5 text-center text-sm font-bold tracking-wider text-white bg-[#4CD964] border-b border-[#4CD964] border-r w-[24%]">
                      {colReal}
                    </th>
                    <th className="px-5 md:px-6 py-5 text-center text-[11px] font-semibold tracking-[0.2em] text-muted-foreground border-b border-border border-r bg-white w-[24%]">
                      {colUber}
                    </th>
                    <th className="px-5 md:px-6 py-5 text-center text-[11px] font-semibold tracking-[0.2em] text-muted-foreground border-b border-border bg-white w-[24%]">
                      {colTrad}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, i) => (
                    <tr
                      key={row.feature}
                      className={`group transition-colors ${
                        i % 2 === 1 ? "bg-soft/40" : "bg-white"
                      } hover:bg-muted/70`}
                    >
                      <td className="px-5 md:px-6 py-5 md:py-6 text-[15px] font-semibold text-foreground border-b border-border border-r">
                        {row.feature}
                      </td>
                      <td className={`px-5 md:px-6 py-5 md:py-6 text-center text-[15px] border-b border-border border-r bg-[rgba(76,217,100,0.14)] font-semibold ${cellToneClass(row.real)}`}>
                        {row.real}
                      </td>
                      <td className="px-5 md:px-6 py-5 md:py-6 text-center text-[14px] border-b border-border border-r text-foreground">
                        {row.uberlyft}
                      </td>
                      <td className="px-5 md:px-6 py-5 md:py-6 text-center text-[14px] border-b border-border text-foreground">
                        {row.traditional}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </FadeUp>

        <FadeUp delay={120}>
          {/* md: only. On one line this disclaimer is wider than a phone, which
              made the whole homepage scroll sideways — same pre-existing cause
              as the affiliation line above the fleet section. */}
          <p className="mt-6 text-xs text-muted-foreground text-center md:whitespace-nowrap">
            {data.disclaimer} As of {fmtDate(data.as_of_date)}.
          </p>
        </FadeUp>
      </div>
    </section>
  );
}
