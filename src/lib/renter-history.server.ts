/**
 * Reads behind the returning and swapped renter tags (renter-history.ts).
 *
 * Read-only. Any failed read returns no tags, so a list never shows a tag or
 * an amount it could not confirm. Callers decide `money` from the staff tier:
 * payments are Manager and Owner data.
 */
import { COUNTED_ID_BATCH, readCounted, readInIdBatches } from "./count-paged-read";
import { sumRentalRevenue } from "./driver-revenue";
import { loadDriverRevenue } from "./driver-revenue.server";
import { passThroughByPayment, TOLL_LINK_COLUMNS, tollLinkFromRow } from "./pass-through";
import { EMPTY_RENTER_HISTORY, buildRenterHistory, swapCompleted, type HistoryRental, type HistorySwap, type RenterHistory } from "./renter-history";

type Db = { from: (table: string) => any };

const str = (v: unknown) => (v == null || v === "" ? null : String(v));

/** "2015 Ford Fusion (EC20LK)": the plate tells two cars of the same year and model apart. */
export function vehicleHistoryLabel(v: { year?: unknown; make?: unknown; model?: unknown; license_plate?: unknown }): string {
  const name = [v.year, v.make, v.model].map((p) => String(p ?? "").trim()).filter(Boolean).join(" ") || "Unknown Car";
  const plate = String(v.license_plate ?? "").trim();
  return plate ? `${name} (${plate})` : name;
}

export async function loadRenterHistory(
  db: Db,
  opts: { today: string; money: boolean; applicationIds?: readonly string[]; lifetime?: Readonly<Record<string, number>> | null },
): Promise<RenterHistory> {
  try {
    const columns = "id,application_id,status,start_date,end_date,vehicle_id,created_at";
    const scoped = opts.applicationIds ? [...new Set(opts.applicationIds.filter(Boolean))] : null;
    if (scoped && !scoped.length) return EMPTY_RENTER_HISTORY;
    const rentalRead = scoped
      ? await readInIdBatches(
          scoped,
          (chunk, from, to) => db.from("rentals").select(columns, { count: "exact" }).in("application_id", chunk).order("id", { ascending: true }).range(from, to),
          COUNTED_ID_BATCH,
        )
      : await readCounted((from, to) => db.from("rentals").select(columns, { count: "exact" }).order("id", { ascending: true }).range(from, to));
    if (!rentalRead.ok || ("truncated" in rentalRead && rentalRead.truncated)) return EMPTY_RENTER_HISTORY;
    const rentals: HistoryRental[] = rentalRead.rows.map((r) => ({
      id: String(r["id"]),
      applicationId: str(r["application_id"]),
      status: str(r["status"]),
      startDate: str(r["start_date"]),
      endDate: str(r["end_date"]),
      vehicleId: str(r["vehicle_id"]),
      createdAt: str(r["created_at"]),
    }));

    const swapRead = await readCounted((from, to) =>
      db
        .from("rental_vehicle_swaps")
        .select("id,rental_id,from_vehicle_id,to_vehicle_id,status,completed_at", { count: "exact" })
        .eq("status", "completed")
        .order("id", { ascending: true })
        .range(from, to),
    );
    if (!swapRead.ok || swapRead.truncated) return EMPTY_RENTER_HISTORY;
    const rentalIds = new Set(rentals.map((r) => r.id));
    const swaps: HistorySwap[] = swapRead.rows
      .map((s) => ({
        rentalId: str(s["rental_id"]),
        fromVehicleId: str(s["from_vehicle_id"]),
        toVehicleId: str(s["to_vehicle_id"]),
        status: str(s["status"]),
        completedAt: str(s["completed_at"]),
      }))
      .filter((s) => swapCompleted(s) && !!s.rentalId && rentalIds.has(s.rentalId));

    // Only renters with more than one rentals row, or a swap, need labels and money.
    const perApp = new Map<string, HistoryRental[]>();
    for (const r of rentals) if (r.applicationId) perApp.set(r.applicationId, [...(perApp.get(r.applicationId) ?? []), r]);
    const swappedRentals = new Set(swaps.map((s) => s.rentalId));
    const candidates = [...perApp].filter(([, rows]) => rows.length > 1 || rows.some((r) => swappedRentals.has(r.id)));
    const candidateRentals = candidates.flatMap(([, rows]) => rows);
    if (!candidateRentals.length) return EMPTY_RENTER_HISTORY;
    const candidateIds = new Set(candidateRentals.map((r) => r.id));

    const vehicleIds = [
      ...new Set(
        [
          ...candidateRentals.map((r) => r.vehicleId),
          ...swaps.filter((s) => candidateIds.has(String(s.rentalId))).flatMap((s) => [s.fromVehicleId, s.toVehicleId]),
        ].filter((v): v is string => !!v),
      ),
    ];
    const vehicleLabels = new Map<string, string>();
    if (vehicleIds.length) {
      const vehicleRead = await readInIdBatches(
        vehicleIds,
        (chunk, from, to) => db.from("vehicles").select("id,year,make,model,license_plate", { count: "exact" }).in("id", chunk).order("id", { ascending: true }).range(from, to),
        COUNTED_ID_BATCH,
      );
      if (!vehicleRead.ok) return EMPTY_RENTER_HISTORY;
      for (const v of vehicleRead.rows) vehicleLabels.set(String(v["id"]), vehicleHistoryLabel(v));
    }

    let paidByRental: Map<string, number> | null = null;
    let lifetime: Readonly<Record<string, number>> | null = null;
    if (opts.money) {
      const paymentRead = await readInIdBatches(
        [...candidateIds],
        (chunk, from, to) =>
          db.from("payments").select("id,rental_id,net_collected,type,reason,status,amount,notes,stripe_payment_intent_id", { count: "exact" }).gt("net_collected", 0).in("rental_id", chunk).order("id", { ascending: true }).range(from, to),
        COUNTED_ID_BATCH,
      );
      if (opts.lifetime) lifetime = opts.lifetime;
      else {
        const totals = await loadDriverRevenue(db, candidates.map(([id]) => id));
        lifetime = totals.ok ? totals.totals : null;
      }
      // Money that could not be read is left off; the tags still show.
      if (paymentRead.ok && lifetime) {
        const tolls = await db.from("toll_charges").select(TOLL_LINK_COLUMNS).not("payment_id", "is", null).limit(5000);
        const passThrough = !tolls.error && Array.isArray(tolls.data)
          ? passThroughByPayment((tolls.data as Record<string, unknown>[]).map(tollLinkFromRow), paymentRead.rows.map((r) => ({ id: r["id"] == null ? null : String(r["id"]), notes: r["notes"] })))
          : null;
        paidByRental = sumRentalRevenue(paymentRead.rows, passThrough);
      }
      else lifetime = null;
    }

    return buildRenterHistory({
      rentals: candidateRentals,
      swaps,
      vehicleLabels,
      today: opts.today,
      paidByRental,
      lifetimeByApplication: lifetime,
    });
  } catch (err) {
    console.error("[renter-history] read failed", String((err as Error)?.message ?? err));
    return EMPTY_RENTER_HISTORY;
  }
}
