/**
 * Owner Claims tracker (Dolmar t993u, Dec 4 2026). Pure. Damage or incident
 * claims per vehicle and rental with a simple status path. The table
 * (vehicle_claims) ships as a migration that is applied separately; until it
 * exists every read returns available: false and the UI shows an empty state.
 * No insurer, broker or carrier field exists here on purpose.
 */
export const CLAIM_STATUSES = [
  { id: "open", label: "Open" },
  { id: "in_review", label: "In Review" },
  { id: "approved", label: "Approved" },
  { id: "paid", label: "Paid" },
  { id: "closed", label: "Closed" },
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]["id"];
export const CLAIM_STATUS_LABEL = Object.fromEntries(CLAIM_STATUSES.map((s) => [s.id, s.label])) as Record<ClaimStatus, string>;
export const CLAIM_PHOTO_BUCKET = "vehicle-docs";
export const CLAIM_PHOTO_LIMIT = 12;

export type VehicleClaim = {
  id: string;
  vehicleId: string;
  rentalId: string | null;
  title: string;
  status: ClaimStatus;
  amountClaimed: number;
  amountApproved: number | null;
  amountPaid: number | null;
  openedOn: string;
  decidedOn: string | null;
  paidOn: string | null;
  closedOn: string | null;
  notes: string | null;
  photoPaths: string[];
};

export const CLAIM_COLUMNS = "id,vehicle_id,rental_id,title,status,amount_claimed,amount_approved,amount_paid,opened_on,decided_on,paid_on,closed_on,notes,photo_paths";

const num = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

export function claimFromRow(r: Record<string, unknown>): VehicleClaim {
  const status = CLAIM_STATUSES.some((s) => s.id === r.status) ? (r.status as ClaimStatus) : "open";
  return {
    id: String(r.id), vehicleId: String(r.vehicle_id), rentalId: r.rental_id ? String(r.rental_id) : null,
    title: String(r.title ?? ""), status,
    amountClaimed: num(r.amount_claimed) ?? 0, amountApproved: num(r.amount_approved), amountPaid: num(r.amount_paid),
    openedOn: day(r.opened_on) ?? "", decidedOn: day(r.decided_on), paidOn: day(r.paid_on), closedOn: day(r.closed_on),
    notes: typeof r.notes === "string" ? r.notes : null,
    photoPaths: Array.isArray(r.photo_paths) ? (r.photo_paths as unknown[]).map(String) : [],
  };
}

/** PostgREST and Postgres both say so when the table has not been created yet. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /vehicle_claims/.test(String(error.message ?? "")) && /does not exist|could not find/i.test(String(error.message ?? ""));
}

export type ClaimInput = {
  id?: string | null; vehicleId: string; rentalId?: string | null; title: string; status: ClaimStatus;
  amountClaimed: number; amountApproved?: number | null; amountPaid?: number | null;
  openedOn: string; decidedOn?: string | null; paidOn?: string | null; closedOn?: string | null; notes?: string | null; photoPaths?: string[];
};

/** Row for insert or update. Status dates fill in on the day a status is first reached. */
export function claimRow(input: ClaimInput, today: string): Record<string, unknown> {
  const reached = (s: ClaimStatus) => CLAIM_STATUSES.findIndex((x) => x.id === input.status) >= CLAIM_STATUSES.findIndex((x) => x.id === s);
  return {
    vehicle_id: input.vehicleId,
    rental_id: input.rentalId || null,
    title: input.title.trim().slice(0, 120),
    status: input.status,
    amount_claimed: Math.round(input.amountClaimed * 100) / 100,
    amount_approved: input.amountApproved == null ? null : Math.round(input.amountApproved * 100) / 100,
    amount_paid: input.amountPaid == null ? null : Math.round(input.amountPaid * 100) / 100,
    opened_on: input.openedOn,
    decided_on: input.decidedOn ?? (reached("approved") ? today : null),
    paid_on: input.paidOn ?? (reached("paid") && input.status !== "closed" ? today : null),
    closed_on: input.closedOn ?? (input.status === "closed" ? today : null),
    notes: input.notes?.trim() ? input.notes.trim().slice(0, 4000) : null,
    photo_paths: (input.photoPaths ?? []).slice(0, CLAIM_PHOTO_LIMIT),
    updated_at: new Date().toISOString(),
  };
}

export function claimTotals(claims: readonly VehicleClaim[]): { open: number; claimed: number; paid: number } {
  return {
    open: claims.filter((c) => c.status !== "closed" && c.status !== "paid").length,
    claimed: Math.round(claims.reduce((s, c) => s + c.amountClaimed, 0) * 100) / 100,
    paid: Math.round(claims.reduce((s, c) => s + (c.amountPaid ?? 0), 0) * 100) / 100,
  };
}

/** Storage path for a claim photo. Never contains renter details. */
export function claimPhotoPath(vehicleId: string, fileName: string, rand: string): string {
  const ext = (fileName.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
  return `claims/${vehicleId}/${rand}.${ext}`;
}
