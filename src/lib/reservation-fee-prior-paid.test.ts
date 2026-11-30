import { describe, expect, it } from "vitest";
import { priorPaidReservationFee } from "./reservation-fee.server";

function fakeAdmin(rows: any[]) {
  const q: any = {
    select: () => q,
    eq: () => q,
    limit: async () => ({ data: rows, error: null }),
  };
  return { from: () => q } as any;
}

describe("priorPaidReservationFee (re-signed agreement after a vehicle switch)", () => {
  it("counts a Reservation Fee paid under an earlier agreement", async () => {
    const admin = fakeAdmin([{ id: "p1", amount: 50, status: "paid", rental_id: null, notes: "reservation_fee:old-agreement", reason: "reservation_fee" }]);
    expect(await priorPaidReservationFee(admin, "app", 50)).toEqual({ id: "p1", amount: 50 });
  });
  it("ignores a fee already credited to week 1 or kept for a missed pickup", async () => {
    expect(await priorPaidReservationFee(fakeAdmin([{ id: "p1", amount: 50, status: "paid", notes: "reservation_fee:a credited_week1:r" }]), "app", 50)).toBeNull();
    expect(await priorPaidReservationFee(fakeAdmin([{ id: "p1", amount: 50, status: "paid", notes: "reservation_fee:a kept:late" }]), "app", 50)).toBeNull();
  });
  it("does not count a smaller payment than the fee the new agreement prints", async () => {
    expect(await priorPaidReservationFee(fakeAdmin([{ id: "p1", amount: 25, status: "paid", notes: "reservation_fee:a" }]), "app", 50)).toBeNull();
  });
  it("returns null when nothing was paid", async () => {
    expect(await priorPaidReservationFee(fakeAdmin([]), "app", 50)).toBeNull();
  });
});
