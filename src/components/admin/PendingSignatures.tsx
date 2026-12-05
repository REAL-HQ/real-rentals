import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { rowOpenProps, ROW_OPEN_CLASS } from "@/lib/row-click";
import { useServerFn } from "@tanstack/react-start";
import { getPendingSignatures } from "@/lib/agreement-pending-signatures.functions";
import { AGREEMENT_PENDING_SIGNATURE_ENABLED } from "@/lib/agreement-pending-signatures-flag";
import type { PendingSignatureList } from "@/lib/agreement-pending-signatures";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";

export function PendingSignatures() {
  if (AGREEMENT_PENDING_SIGNATURE_ENABLED !== true) return null;
  return <PendingSignaturesLive />;
}

function PendingSignaturesLive() {
  const navigate = useNavigate();
  const load = useServerFn(getPendingSignatures);
  const [list, setList] = useState<PendingSignatureList | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    load()
      .then((next) => {
        if (live) setList(next);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [load]);

  const sorted = useTableSort(list?.rows ?? [], {
    driver: { kind: "text", get: (row) => row.driverName },
    agreement: { kind: "text", get: (row) => row.title },
    status: { kind: "status", get: (row) => row.statusLabel },
    days: { kind: "number", get: (row) => row.daysWaiting, firstDir: "desc" },
    sent: { kind: "text", get: (row) => row.lastSentLabel },
  });

  if (error) return <p className="text-[13px] text-[#D03020]">Could Not Load Pending Signatures</p>;
  if (!list) return <p className="text-[13px] text-[#55555E]">Loading Pending Signatures</p>;

  return (
    <section className="mt-6 space-y-3" data-testid="pending-signatures">
      <div>
        <h3 className="text-[15px] font-semibold text-[#111114]">Pending Signatures</h3>
        <p className="text-[13px] text-[#55555E]">Days Waiting Use Eastern Dates</p>
      </div>
      {list.truncated ? (
        <p className="text-[12px] text-[#55555E]">Some Pending Signatures Were Not Loaded.</p>
      ) : null}
      {list.namesFailed ? (
        <p className="text-[12px] text-[#55555E]">Some Driver Names Were Not Checked.</p>
      ) : null}
      {list.rows.length === 0 ? (
        <p className="text-[13px] text-[#9A9AA3]">No Agreements Waiting For A Signature</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#EDEDF0] bg-white">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead className="border-b border-[#EDEDF0] text-[12px] text-[#55555E]">
              <tr>
                <SortableColumnHeader label="Driver" className="px-3 py-2 font-medium" {...sorted.header("driver")} />
                <SortableColumnHeader label="Agreement" className="px-3 py-2 font-medium" {...sorted.header("agreement")} />
                <SortableColumnHeader label="Status" className="px-3 py-2 font-medium" {...sorted.header("status")} />
                <SortableColumnHeader label="Days Waiting" className="px-3 py-2 font-medium" {...sorted.header("days")} />
                <SortableColumnHeader label="Last Sent" className="px-3 py-2 font-medium" {...sorted.header("sent")} />
              </tr>
            </thead>
            <tbody>
              {sorted.rows.map((row) => (
                <tr
                  key={row.agreementId}
                  className={`border-b border-[#EDEDF0] last:border-b-0 align-top ${row.driverSearch ? ROW_OPEN_CLASS : ""}`}
                  {...(row.driverSearch ? rowOpenProps(() => void navigate({ to: "/admin", search: row.driverSearch as never })) : {})}
                >
                  <td className="px-3 py-2">
                    {row.driverSearch ? (
                      <Link to="/admin" search={row.driverSearch} className="font-medium text-[#111114] underline">
                        {row.driverName}
                      </Link>
                    ) : (
                      <span className="text-[#55555E]">{row.driverName}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-[#111114]">{row.title}</td>
                  <td className="px-3 py-2 text-[#55555E]">{row.statusLabel}</td>
                  <td className="px-3 py-2 text-[#111114]">{row.daysWaiting == null ? "Unknown" : row.daysWaiting}</td>
                  <td className="px-3 py-2 text-[#55555E]">{row.lastSentLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
