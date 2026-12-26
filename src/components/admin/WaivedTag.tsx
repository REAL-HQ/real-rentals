/** Small Waived tag on a charge a deal forgave. Title Case, one word. */
export function WaivedTag({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="ml-1 inline-flex items-center rounded-full bg-[#EEF2FF] px-1.5 py-0 text-[10px] font-medium text-[#3B5BDB]" data-testid="waived-tag">
      Waived
    </span>
  );
}

export function isWaivedCharge(row: { status?: unknown; notes?: unknown }): boolean {
  const status = String(row.status ?? "").toLowerCase();
  if (status === "waived") return true;
  return String(row.notes ?? "").includes("[fee-waiver]");
}
