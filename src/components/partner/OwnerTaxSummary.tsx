import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { AppSelect } from "@/components/ui/app-select";
import { useViewAsServerFn } from "@/components/portal/view-as-context";
import { getMyOwnerTaxSummary } from "@/lib/owner-tax-summary.functions";
import { OWNER_TAX_NOTE, ownerTaxSummaryCsv, ownerTaxYears } from "@/lib/owner-tax-summary";
import { etToday } from "@/lib/money-rules";

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * Owner portal > Earnings > Tax Summary (plan upgrade 11, Dolmar t985u, Dec 4 2026).
 * Pick a year, see the totals, download a CSV for a tax preparer. Real data only.
 */
export function OwnerTaxSummary({ previewData }: { previewData: { previewPartnerId?: string } }) {
  const fetchSummary = useViewAsServerFn(getMyOwnerTaxSummary);
  const years = ownerTaxYears(etToday());
  const [year, setYear] = useState(years[0]!);
  const q = useQuery({ queryKey: ["partner", "tax-summary", year, previewData.previewPartnerId ?? ""], queryFn: () => fetchSummary({ data: { year, ...previewData } }) });
  const r = q.data && !q.data.locked ? q.data : null;
  const s = r?.summary;
  function download() {
    if (!r || !s) return;
    const blob = new Blob([ownerTaxSummaryCsv(s, r.feeLabel)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tax-summary-${s.year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const cells = s && r ? [
    { label: "Revenue", value: money(s.total.revenue) },
    { label: r.feeLabel, value: money(s.total.fee) },
    { label: "Earnings", value: money(s.total.earnings) },
    { label: "Your Expenses", value: money(s.total.expenses) },
    { label: "Net", value: money(s.total.net) },
    { label: "Paid Out", value: money(s.paidOut) },
  ] : [];
  return (
    <section className="rounded-xl border border-border bg-white p-5" data-testid="owner-tax-summary">
      <div className="flex flex-wrap items-center gap-3">
        <FileText className="h-5 w-5 text-muted-foreground" />
        <h3 className="text-[16px] font-semibold">Tax Summary</h3>
        <div className="grid w-full grid-cols-2 gap-3 sm:ml-auto sm:flex sm:w-auto sm:items-center sm:gap-2">
          <AppSelect aria-label="Year" value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="h-9 w-full sm:w-28">
            {years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
          </AppSelect>
          <button type="button" onClick={download} disabled={!s?.hasData} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-white px-3 text-[13px] font-medium disabled:opacity-50" data-testid="owner-tax-download">
            <Download className="h-4 w-4" /> Download CSV
          </button>
        </div>
      </div>
      {q.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Loading</p> : null}
      {q.isError ? <p className="mt-3 text-sm text-real-red">Could Not Load The Tax Summary.</p> : null}
      {q.data?.locked ? <p className="mt-3 text-sm text-muted-foreground">Available Once Your Account Is Active</p> : null}
      {s && !s.hasData ? <p className="mt-4 rounded-lg bg-soft p-5 text-center text-sm text-muted-foreground" data-testid="owner-tax-empty">No Earnings In {s.year}</p> : null}
      {s?.hasData ? (
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {cells.map((c) => (
            <div key={c.label} className="rounded-lg bg-soft px-3 py-2.5">
              <dt className="text-[11.5px] text-muted-foreground">{c.label}</dt>
              <dd className="mt-0.5 text-[15px] font-semibold tabular-nums">{c.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="mt-3 text-[12px] text-muted-foreground">Rent Only. {OWNER_TAX_NOTE}</p>
    </section>
  );
}
