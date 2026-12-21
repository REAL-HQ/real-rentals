import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AppSelect } from "@/components/ui/app-select";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, Field, inputCls } from "./modal";
import { getStripeEnvironment } from "@/lib/stripe";
import {
  createCustomPaymentLinkAction,
  listCustomPaymentLinkRentals,
  listCustomPaymentLinkRows,
} from "@/lib/custom-payment-link.functions";

type OpenRow = { id: string; type: string; status: string | null; dueDate: string | null; owed: number; amount: number; lateFees: number; invoiceId: string | null };

const money = (n: number) => `$${n.toFixed(2)}`;

function typeLabel(type: string): string {
  if (type === "rent") return "Rent";
  if (type === "late_fee") return "Late Fee";
  if (type === "toll") return "Toll";
  if (type === "damage") return "Damage";
  if (type === "fee") return "Fee";
  return "Other";
}

export function CustomPaymentLinkDialog({
  open, onClose, rentalId, driverName,
}: {
  open: boolean; onClose: () => void; rentalId?: string | null; driverName?: string | null;
}) {
  const listRentals = useServerFn(listCustomPaymentLinkRentals);
  const listRows = useServerFn(listCustomPaymentLinkRows);
  const createLink = useServerFn(createCustomPaymentLinkAction);
  const [rentals, setRentals] = useState<{ id: string; name: string }[]>([]);
  const [picked, setPicked] = useState(rentalId ?? "");
  const [rows, setRows] = useState<OpenRow[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [amount, setAmount] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUrl(null);
    setPicked(rentalId ?? "");
    setAmount("");
    setChecked({});
    setRows([]);
    setBusy(false);
    if (!rentalId) {
      listRentals({}).then((r) => setRentals(r)).catch(() => setRentals([]));
    }
  }, [open, rentalId, listRentals]);

  useEffect(() => {
    if (!open || !picked) { setRows([]); return; }
    listRows({ data: { rentalId: picked } }).then((r) => {
      setRows(r.rows);
      const next: Record<string, boolean> = {};
      for (const row of r.rows) next[row.id] = row.type !== "toll";
      setChecked(next);
    }).catch((e) => toast.error(e instanceof Error ? e.message : "Could Not Load Open Rows"));
  }, [open, picked, listRows]);

  const selected = useMemo(() => rows.filter((r) => checked[r.id]), [rows, checked]);
  const selectedTotal = useMemo(() => selected.reduce((s, r) => s + r.owed, 0), [selected]);

  useEffect(() => {
    if (selectedTotal > 0) setAmount(selectedTotal.toFixed(2));
  }, [selectedTotal]);

  if (!open) return null;

  const submit = async () => {
    if (!picked) { toast.error("Pick A Rental"); return; }
    if (!selected.length) { toast.error("Select Open Rows"); return; }
    const n = Number(amount);
    if (!(n >= 0.5)) { toast.error("Enter An Amount"); return; }
    setBusy(true);
    try {
      const res = await createLink({
        data: {
          rentalId: picked,
          paymentRowIds: selected.map((r) => r.id),
          amount: n,
          environment: getStripeEnvironment(),
        },
      });
      setUrl(res.url);
      toast.success("Payment Link Ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Create The Link");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="md" label="Payment Link">
      <ModalHeader title="Payment Link" subtitle={driverName ? driverName : "Open Balance"} onClose={onClose} />
      <ModalBody>
        {!rentalId ? (
          <Field label="Rental">
            <AppSelect className={inputCls} value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Rental">
              <option value="">Pick A Rental</option>
              {rentals.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </AppSelect>
          </Field>
        ) : null}
        <div className="space-y-2">
          <div className="text-[13px] font-medium text-foreground">Open Rows</div>
          {rows.length === 0 ? <p className="text-sm text-muted-foreground">No Open Rows</p> : rows.map((row) => (
            <label key={row.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!checked[row.id]} onChange={(e) => setChecked((c) => ({ ...c, [row.id]: e.target.checked }))} />
              <span>{typeLabel(String(row.type))} {row.dueDate ?? ""} {money(row.owed)}</span>
            </label>
          ))}
        </div>
        <Field label="Amount">
          <input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
        </Field>
        {url ? (
          <Field label="Link">
            <input className={inputCls} readOnly value={url} aria-label="Payment Link URL" />
          </Field>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={onClose}>Close</ModalButton>
        {url ? (
          <ModalButton variant="primary" onClick={() => { void navigator.clipboard.writeText(url); toast.success("Link Copied"); }}>Copy Link</ModalButton>
        ) : (
          <ModalButton variant="primary" disabled={busy} onClick={submit}>{busy ? "Creating" : "Create Link"}</ModalButton>
        )}
      </ModalFooter>
    </ModalShell>
  );
}
