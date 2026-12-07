// VIB-14: the Lifecycle rail showed finished work as yellow or red (Dec 7, 2026).
// A signed agreement, pickup photos on file and a recorded Insurance Declined
// decision are shown as done, from the same facts as the checklist rows.
// In-memory fakes only; nothing here reads or writes a real database.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fakeDb } from "./fleet-fake-db";
import {
  PICKUP_PHOTOS_ON_FILE_LABEL,
  activationRequirements,
  hasSignedAgreement,
  isAgreementOfRunningRental,
  type DriverReadinessFacts,
} from "../src/lib/activation-readiness";
import { checklistEvidenceItems, railStageFacts, railStageNotes } from "../src/lib/checklist-readiness";
import { driverLifecycle } from "../src/lib/driver-lifecycle";
import { pickupPhotosOnFile } from "../src/lib/pickup-photos.server";
import type { EvidenceEvent } from "../src/lib/checklist-evidence";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const APP = "11111111-1111-4111-8111-111111111111";
const CAR = "car-1";
const RENTAL = "rental-now";

const facts = (over: Partial<DriverReadinessFacts> = {}): DriverReadinessFacts => ({
  status: "active",
  agreements: [],
  documents: [],
  paperAudits: [],
  interviewCompletedAt: "2026-12-01T12:00:00Z",
  insurance: { status: "missing", exceptionAllowed: false, settingPresent: true, settingReadable: true } as DriverReadinessFacts["insurance"],
  hasPassedInspection: false,
  evidence: {},
  rentalActive: true,
  ...over,
});
const signed = (rental_id: string | null) => ({ source: "rental", status: "signed", signed_at: "2026-12-06T21:47:56Z", voided_at: null, rental_id });
const event = (field: string, state: "collected" | "not_collected"): EvidenceEvent =>
  ({ id: `${field}-1`, applicationId: APP, field, state, revision: 1, expectedRevision: 0, supersedesId: null, source: state === "collected" ? "other" : null, note: "", actor: "Staff", occurredAt: "2026-12-07T18:47:00Z" }) as unknown as EvidenceEvent;

function rail(f: DriverReadinessFacts, events: EvidenceEvent[] = [], isManager = true) {
  const requirements = activationRequirements(f);
  const inspectionPassed = f.hasPassedInspection === true;
  const items = checklistEvidenceItems({
    applicationId: APP, documents: [], events, requirements, rentalActive: f.rentalActive === true, inspectionPassed,
    pickupPhotosOnFile: f.pickupPhotosOnFile === true,
  });
  return { items, requirements, facts: railStageFacts({ requirements, items, isManager, inspectionPassed }) };
}

describe("Agreement: signed is green", () => {
  test("the cause: starting a rental links the agreement to it, and a linked agreement read as unsigned", () => {
    expect(hasSignedAgreement(facts({ agreements: [signed(RENTAL)] }))).toBe(false);
    expect(hasSignedAgreement(facts({ agreements: [signed(RENTAL)], activeRentalIds: [RENTAL] }))).toBe(true);
  });

  test("signed with no vault copy and no check-off: green on the rail and the checklist row, caption Signed", () => {
    const r = rail(facts({ agreements: [signed(RENTAL)], activeRentalIds: [RENTAL] }));
    expect(r.facts.agreementSigned).toBe(true);
    expect(r.facts.agreementDone).toBe(true);
    expect(r.facts.agreementTone).toBe("green");
    expect(r.items.find((i) => i.field === "agreement")?.tone).toBe("green");
    const notes = railStageNotes({ facts: r.facts, fleet: { agreement: { caption: "Sent By FLEET", title: "x" } } });
    expect(notes.agreement?.caption).toBe("Signed");
  });

  test("signed before pickup (not linked yet) is green too", () => {
    const r = rail(facts({ status: "approved", rentalActive: false, agreements: [signed(null)] }));
    expect(r.facts.agreementTone).toBe("green");
  });

  test("an agreement from an earlier rental, a voided one or an unsigned one never counts", () => {
    expect(isAgreementOfRunningRental(signed("rental-old"), [RENTAL])).toBe(false);
    expect(isAgreementOfRunningRental({ ...signed(RENTAL), voided_at: "2026-12-07T00:00:00Z" }, [RENTAL])).toBe(false);
    expect(isAgreementOfRunningRental({ ...signed(RENTAL), status: "sent", signed_at: null }, [RENTAL])).toBe(false);
    expect(isAgreementOfRunningRental({ ...signed(RENTAL), source: "owner" }, [RENTAL])).toBe(false);
    const r = rail(facts({ status: "approved", rentalActive: false, agreements: [signed("rental-old")] }));
    expect(r.facts.agreementSigned).toBe(false);
    expect(r.facts.agreementTone).toBe("red");
  });

  test("unsigned keeps FLEET's caption; a check-off alone stays yellow, never green", () => {
    const sent = rail(facts({ status: "approved", rentalActive: false }));
    expect(railStageNotes({ facts: sent.facts, fleet: { agreement: { caption: "Sent By FLEET", title: "x" } } }).agreement?.caption).toBe("Sent By FLEET");
    const checked = rail(facts({ status: "approved", rentalActive: false, evidence: { agreement: "collected" } }), [event("agreement", "collected")]);
    expect(checked.facts.agreementSigned).toBe(false);
    expect(checked.facts.agreementTone).toBe("yellow");
  });
});

describe("Inspection: pickup photos on file is green", () => {
  const seed = (rentalStatus: string, media: Record<string, unknown>[]) =>
    fakeDb({
      rentals: [
        { id: RENTAL, application_id: APP, vehicle_id: CAR, status: rentalStatus },
        { id: "rental-old", application_id: APP, vehicle_id: CAR, status: "ended" },
      ],
      condition_media: media,
    });
  const photo = (over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), vehicle_id: CAR, rental_id: RENTAL, application_id: APP, phase: "checkout", caption: null, created_at: "2026-12-07T17:56:00Z", ...over });

  test("FLEET photos before pickup (reservation still open) count", async () => {
    expect(await pickupPhotosOnFile(seed("reserved", [photo()]) as never, { applicationId: APP, vehicleId: CAR })).toBe(true);
    expect(await pickupPhotosOnFile(seed("pending_reservation", [photo()]) as never, { applicationId: APP, vehicleId: CAR })).toBe(true);
  });

  test("photos uploaded after pickup (rental running) count", async () => {
    expect(await pickupPhotosOnFile(seed("active", [photo()]) as never, { applicationId: APP, vehicleId: CAR })).toBe(true);
  });

  test("a staff checklist photo added before any rental exists counts for that applicant only", async () => {
    const db = seed("cancelled", [photo({ rental_id: null, application_id: null, caption: `Pickup Inspection · ${APP}` })]);
    expect(await pickupPhotosOnFile(db as never, { applicationId: APP, vehicleId: CAR })).toBe(true);
    expect(await pickupPhotosOnFile(db as never, { applicationId: "someone-else", vehicleId: CAR })).toBe(false);
  });

  test("an earlier rental's photos, another car's, return photos, or no car never count", async () => {
    expect(await pickupPhotosOnFile(seed("active", [photo({ rental_id: "rental-old" })]) as never, { applicationId: APP, vehicleId: CAR })).toBe(false);
    expect(await pickupPhotosOnFile(seed("active", [photo({ vehicle_id: "car-2" })]) as never, { applicationId: APP, vehicleId: CAR })).toBe(false);
    expect(await pickupPhotosOnFile(seed("active", [photo({ phase: "checkin" })]) as never, { applicationId: APP, vehicleId: CAR })).toBe(false);
    expect(await pickupPhotosOnFile(seed("active", [photo()]) as never, { applicationId: APP, vehicleId: null })).toBe(false);
    expect(await pickupPhotosOnFile(seed("active", []) as never, { applicationId: APP, vehicleId: CAR })).toBe(false);
  });

  test("a failed read is never green, and the read writes nothing", async () => {
    expect(await pickupPhotosOnFile({ from: () => { throw new Error("down"); } } as never, { applicationId: APP, vehicleId: CAR })).toBe(false);
    expect(await pickupPhotosOnFile(fakeDb({ rentals: [] }, { missing: ["condition_media"] }) as never, { applicationId: APP, vehicleId: CAR })).toBe(false);
    expect(read("src/lib/pickup-photos.server.ts")).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  test("photos on file: rail and checklist row both green, labeled Photos On File, with or without the check-off", () => {
    for (const events of [[], [event("inspection", "collected")]]) {
      const r = rail(facts({ pickupPhotosOnFile: true }), events);
      expect(r.requirements.find((q) => q.key === "inspection")).toMatchObject({ met: false, detail: PICKUP_PHOTOS_ON_FILE_LABEL });
      expect(r.facts.inspectionTone).toBe("green");
      expect(r.facts.inspectionDone).toBe(true);
      expect(r.items.find((i) => i.field === "inspection")).toMatchObject({ tone: "green", label: PICKUP_PHOTOS_ON_FILE_LABEL });
    }
  });

  test("photos never pass the inspection: the activation row itself stays unmet", () => {
    const row = activationRequirements(facts({ pickupPhotosOnFile: true, rentalActive: false, status: "approved" })).find((q) => q.key === "inspection");
    expect(row?.met).toBe(false);
    expect(row?.enforcement).toBe("soft");
    // The server still raises the passed-inspection check separately from the photos.
    const fn = read("src/lib/rentals.functions.ts");
    expect(fn.indexOf("facts.pickupPhotosOnFile =")).toBeLessThan(fn.indexOf('code: "no_passed_inspection"'));
    expect(fn).toContain("if (!inspection) {\n        blockers.push({\n          code: \"no_passed_inspection\"");
  });

  test("no photos: a check-off alone stays yellow; nothing at all stays red; a real pass is green On File", () => {
    expect(rail(facts(), [event("inspection", "collected")]).facts.inspectionTone).toBe("yellow");
    expect(rail(facts()).facts.inspectionTone).toBe("red");
    const passed = rail(facts({ hasPassedInspection: true }));
    expect(passed.facts.inspectionTone).toBe("green");
    expect(passed.items.find((i) => i.field === "inspection")?.label).toBe("On File");
  });
});

describe("Insurance: a recorded Declined decision is never red", () => {
  test("declined: green on the rail with a Declined caption, the checklist rows met", () => {
    for (const decidedBy of ["renter", "company"] as const) {
      const r = rail(facts({ insuranceDecision: { decidedBy } }));
      expect(r.facts.insuranceComplete).toBe(true);
      expect(r.facts.insuranceTone).toBe("green");
      expect(r.facts.insuranceTone).not.toBe("red");
      expect(r.facts.insuranceDeclined).toBe(decidedBy === "renter" ? "Declined (Renter)" : "Declined (Company)");
      const notes = railStageNotes({ facts: r.facts, fleet: {} });
      expect(notes.insurance).toEqual({ caption: "Declined", title: `Insurance: ${r.facts.insuranceDeclined}` });
      expect(r.requirements.filter((q) => q.key === "insurance_verified" || q.key === "insurance_quote").every((q) => q.met === true)).toBe(true);
    }
  });

  test("no decision and nothing on file stays red with no Declined caption; verified insurance is green without it", () => {
    const none = rail(facts());
    expect(none.facts.insuranceTone).toBe("red");
    expect(railStageNotes({ facts: none.facts, fleet: {} }).insurance).toBeUndefined();
    const verified = rail(facts({ insurance: { status: "verified", exceptionAllowed: false, settingPresent: true, settingReadable: true } as DriverReadinessFacts["insurance"] }));
    expect(verified.facts.insuranceTone).toBe("green");
    expect(verified.facts.insuranceDeclined).toBeNull();
  });
});

describe("the whole rail for a renter like Adam", () => {
  test("signed agreement, declined insurance, photos on file, rental running: every stage after Approved is done", () => {
    const r = rail(facts({ agreements: [signed(RENTAL)], activeRentalIds: [RENTAL], insuranceDecision: { decidedBy: "renter" }, pickupPhotosOnFile: true }), [event("inspection", "collected"), event("pickup", "collected")]);
    const { stages } = driverLifecycle({
      contacted: true, screening: true, approved: true, rentalActive: true, reserved: true,
      agreement: r.facts.agreementDone, inspection: r.facts.inspectionDone, insuranceComplete: r.facts.insuranceComplete,
    });
    for (const key of ["agreement", "reserved", "insurance", "inspection", "pickup", "active"]) {
      expect(stages.find((s) => s.key === key)?.state).toBe("done");
    }
    expect([r.facts.agreementTone, r.facts.insuranceTone, r.facts.inspectionTone]).toEqual(["green", "green", "green"]);
  });

  test("a Coordinator sees the recorded facts, not saved check-offs", () => {
    const r = rail(facts({ agreements: [signed(RENTAL)], activeRentalIds: [RENTAL], pickupPhotosOnFile: true }), [event("inspection", "collected")], false);
    expect(r.facts.agreementDone).toBe(true);
    expect(r.facts.inspectionDone).toBe(true);
    const bare = rail(facts(), [event("inspection", "collected")], false);
    expect(bare.facts.inspectionDone).toBe(false);
  });

  test("the profile reads the rail from the shared rules", () => {
    const panel = read("src/components/admin/DriversPanel.tsx");
    expect(panel).toContain("const rail = railStageFacts({");
    expect(panel).toContain("inspection: rail.inspectionDone,");
    expect(panel).toContain("agreement: rail.agreementDone,");
    expect(panel).toContain("stageNotes={railStageNotes({ facts: rail,");
  });
});
