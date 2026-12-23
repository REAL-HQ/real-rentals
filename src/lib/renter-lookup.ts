import { etYmd, paymentVehicleId, type OwnerCharge, type OwnerPaymentLink, type OwnerPnlDirectory, type OwnerRentalLink, type VehicleSwapLink } from "@/lib/owner-pnl";

/**
 * Who paid an income line (t902u). One renter key everywhere in Accounting:
 * the renter's user id (rentals.driver_id, the id the Renter filter and the
 * renter names use). payments.driver_id is NOT that id: it references
 * applications(id), the renter's application (lead). Reading it as a user id
 * is why Stripe rows showed "No Renter" while the car clearly had a renter.
 *
 * Order, first answer wins:
 *  1. The payment's own renter (payments.driver_id, an application id or a user id).
 *  2. Stripe metadata on the charge or its invoice: renter / lead / rental id.
 *  3. The rental linked by rental_id (and, for charges, the subscription or customer).
 *  4. The rental that had the car on the payment date.
 * An application with no account yet keys by its application id, so it still
 * gets a name and a Renter filter entry. Read only.
 */

export type RenterHint = { renterId?: string | null; leadId?: string | null; rentalId?: string | null };
export type ApplicationRef = { id: string; userId: string | null; name?: string | null };

const NOT_RENTED = new Set(["cancelled", "canceled", "void", "voided", "pending", "reserved", "pending_reservation", "draft"]);

type Index = {
  users: Set<string>;
  appUser: Map<string, string>;
  rentalById: Map<string, OwnerRentalLink>;
  rentalsByVehicle: Map<string, OwnerRentalLink[]>;
  apps: Set<string>;
};
const cache = new WeakMap<object, Index>();

function index(directory: Pick<OwnerPnlDirectory, "rentals" | "people"> & { applications?: ApplicationRef[] }): Index {
  const hit = cache.get(directory);
  if (hit) return hit;
  const users = new Set<string>();
  const appUser = new Map<string, string>();
  for (const rental of directory.rentals) if (rental.driverId) users.add(rental.driverId);
  for (const app of directory.applications ?? []) {
    if (app.userId) { users.add(app.userId); appUser.set(app.id, app.userId); }
  }
  for (const rental of directory.rentals) {
    if (rental.applicationId && rental.driverId && !appUser.has(rental.applicationId)) appUser.set(rental.applicationId, rental.driverId);
  }
  const apps = new Set((directory.applications ?? []).map((app) => app.id));
  for (const person of directory.people ?? []) if (!apps.has(person.driverId)) users.add(person.driverId);
  const rentalById = new Map(directory.rentals.map((rental) => [rental.id, rental]));
  const rentalsByVehicle = new Map<string, OwnerRentalLink[]>();
  for (const rental of directory.rentals) {
    if (!rental.vehicleId) continue;
    const list = rentalsByVehicle.get(rental.vehicleId) ?? [];
    list.push(rental);
    rentalsByVehicle.set(rental.vehicleId, list);
  }
  const built: Index = { users, appUser, rentalById, rentalsByVehicle, apps };
  cache.set(directory, built);
  return built;
}

type Dir = Pick<OwnerPnlDirectory, "rentals" | "people"> & { applications?: ApplicationRef[]; swaps?: VehicleSwapLink[] };

/** A user id or an application id, as the one renter key. Null when it names nobody we know. */
export function renterKey(id: string | null | undefined, directory: Dir): string | null {
  const value = id?.trim();
  if (!value) return null;
  const ix = index(directory);
  const viaApp = ix.appUser.get(value);
  if (viaApp) return viaApp;
  if (ix.users.has(value)) return value;
  // An application with no account yet: its own id is the key.
  if (ix.apps.has(value)) return value;
  return null;
}

function renterOfRental(rental: OwnerRentalLink | undefined, directory: Dir): string | null {
  if (!rental) return null;
  return renterKey(rental.driverId, directory) ?? renterKey(rental.applicationId, directory);
}

/** The single renter who had the car on that day (ET date), or null when none or more than one did. */
export function renterOnVehicleDate(vehicleId: string | null | undefined, day: string | null | undefined, directory: Dir): string | null {
  if (!vehicleId || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const found = new Set<string>();
  for (const rental of index(directory).rentalsByVehicle.get(vehicleId) ?? []) {
    if (NOT_RENTED.has((rental.status ?? "").trim().toLowerCase())) continue;
    const start = (rental.startDate ?? "").slice(0, 10);
    const end = (rental.endDate ?? "").slice(0, 10);
    if (!start || start > day) continue;
    if (end && end < day) continue;
    const who = renterOfRental(rental, directory);
    if (who) found.add(who);
  }
  return found.size === 1 ? [...found][0]! : null;
}

export function renterOfPayment(payment: OwnerPaymentLink, directory: Dir): string | null {
  const own = renterKey(payment.driverId, directory);
  if (own) return own;
  const ix = index(directory);
  const viaRental = payment.rentalId ? renterOfRental(ix.rentalById.get(payment.rentalId), directory) : null;
  if (viaRental) return viaRental;
  const day = (payment.paidDate ?? payment.dueDate ?? "").slice(0, 10);
  return renterOnVehicleDate(paymentVehicleId(payment, directory.rentals, directory.swaps ?? []), day, directory);
}

function single(ids: (string | null)[]): string | null {
  const set = new Set(ids.filter((id): id is string => !!id));
  return set.size === 1 ? [...set][0]! : null;
}

export function renterOfCharge(
  charge: OwnerCharge,
  directory: Dir & Pick<OwnerPnlDirectory, "payments">,
  vehicleId?: string | null,
): string | null {
  const named = (charge.paymentIds ?? []).map((id) => directory.payments.find((payment) => payment.id === id)).filter((payment): payment is OwnerPaymentLink => !!payment);
  const hits = named.length
    ? named
    : directory.payments.filter((payment) => (
      (charge.paymentIntentId && payment.paymentIntentId === charge.paymentIntentId)
      || (charge.invoiceId && payment.invoiceId === charge.invoiceId)
      || (charge.subscriptionId && payment.subscriptionId === charge.subscriptionId)
    ));
  // 1. The linked payment's own renter.
  const own = single(hits.map((payment) => renterKey(payment.driverId, directory)));
  if (own) return own;
  // 2. Stripe metadata on the charge or its invoice.
  const hint = charge.renterHint;
  if (hint) {
    const fromMeta = renterKey(hint.renterId, directory) ?? renterKey(hint.leadId, directory)
      ?? (hint.rentalId ? renterOfRental(index(directory).rentalById.get(hint.rentalId), directory) : null);
    if (fromMeta) return fromMeta;
  }
  // 3. The rental: the linked payment's rental_id, then the subscription, then the customer.
  const ix = index(directory);
  const viaRental = single(hits.map((payment) => (payment.rentalId ? renterOfRental(ix.rentalById.get(payment.rentalId), directory) : null)));
  if (viaRental) return viaRental;
  if (charge.subscriptionId) {
    const who = single(directory.rentals.filter((rental) => rental.subscriptionId === charge.subscriptionId).map((rental) => renterOfRental(rental, directory)));
    if (who) return who;
  }
  if (charge.customerId) {
    const who = single(directory.rentals.filter((rental) => rental.customerId === charge.customerId).map((rental) => renterOfRental(rental, directory)));
    if (who) return who;
  }
  // 4. Whoever had the car that day.
  const car = vehicleId ?? single(hits.map((payment) => paymentVehicleId(payment, directory.rentals, directory.swaps ?? [])));
  return renterOnVehicleDate(car, etYmd(new Date(charge.created * 1000)), directory);
}

/** Stripe metadata keys we accept for the renter, the lead and the rental. */
export function renterHintOf(...sources: unknown[]): RenterHint | undefined {
  const pick = (keys: string[]): string | null => {
    for (const source of sources) {
      if (!source || typeof source !== "object") continue;
      for (const key of keys) {
        const raw = (source as Record<string, unknown>)[key];
        if (typeof raw === "string" && raw.trim()) return raw.trim();
      }
    }
    return null;
  };
  const hint = {
    renterId: pick(["renter_id", "renterId", "renter", "driver_id", "driverId", "user_id", "userId"]),
    leadId: pick(["lead_id", "leadId", "application_id", "applicationId"]),
    rentalId: pick(["rental_id", "rentalId"]),
  };
  return hint.renterId || hint.leadId || hint.rentalId ? hint : undefined;
}
