// Owner and driver portal: top bar, Overview tab, owner Inbox (Dec 1, 2026).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  badgeLabel, countUnseen, feedSeenKey, initialsOf, isUnseen, portalDate, readSeen, searchPortalItems, sortFeed, writeSeen,
} from "../src/lib/portal-topbar";
import { PARTNER_PERIODS, deltaLabel, monthKeyBack, partnerPaidToDate, partnerPeriodTotals } from "../src/lib/partner-overview";
import {
  PARTNER_MESSAGE_COLUMNS, PARTNER_NOTIFICATION_COLUMNS, messagePreview, partnerBellFeed, partnerInboxFeed, toPartnerMessage, toPartnerNotification,
} from "../src/lib/partner-inbox";
import { driverDocAttention } from "../src/lib/driver-overview";
import { accountSectionFor, isAccountTab, partnerNavItemFor } from "../src/lib/partner-portal-nav";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const NOW = new Date("2026-12-01T15:00:00Z");

describe("portal top bar helpers", () => {
  test("search is case-insensitive, needs every word, and an empty query finds nothing", () => {
    const items = [
      { id: "1", label: "Payouts", group: "Section", tab: "payouts" },
      { id: "2", label: "2021 Toyota Camry", detail: "ABC1234", group: "Vehicle", tab: "vehicles" },
    ];
    expect(searchPortalItems(items, "")).toEqual([]);
    expect(searchPortalItems(items, "camry abc").map((i) => i.id)).toEqual(["2"]);
    expect(searchPortalItems(items, "PAY")[0].tab).toBe("payouts");
    expect(searchPortalItems(items, "nothing")).toEqual([]);
  });

  test("unseen counts ignore open actions and sort puts actions first, then newest", () => {
    const seen = Date.parse("2026-11-20T00:00:00Z");
    const feed = [
      { at: "2026-11-10", action: false },
      { at: "2026-11-25", action: false },
      { at: null, action: true },
      { at: "2026-11-30T10:00:00Z", action: false },
    ];
    expect(countUnseen(feed, seen)).toBe(2);
    expect(isUnseen(feed[2], seen)).toBe(false);
    const sorted = sortFeed(feed);
    expect(sorted[0].action).toBe(true);
    expect(sorted[1].at).toBe("2026-11-30T10:00:00Z");
  });

  test("badge, initials and date labels", () => {
    expect(badgeLabel(0)).toBe("0");
    expect(badgeLabel(9)).toBe("9");
    expect(badgeLabel(10)).toBe("9+");
    expect(initialsOf("Jordan Lee")).toBe("JL");
    expect(initialsOf(null, "sam.rivera@example.com")).toBe("SR");
    expect(initialsOf("", null)).toBe("U");
    expect(portalDate("2026-12-24")).toBe("Dec 24, 2026");
    expect(portalDate(null)).toBe("");
  });

  test("seen time round trips and survives broken storage", () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const key = feedSeenKey("partner", "inbox", "u1");
    expect(key).toBe("portal-partner-inbox-seen:u1");
    expect(readSeen(storage, key)).toBe(0);
    writeSeen(storage, key, 1234);
    expect(readSeen(storage, key)).toBe(1234);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readSeen(broken, key)).toBe(0);
    expect(() => writeSeen(broken, key, 1)).not.toThrow();
  });
});

describe("owner overview periods", () => {
  const month = (m: string, gross: number) => ({ month: m, grossRent: gross, partnerShare: gross / 2, partnerExpenseShare: 0, net: gross / 2 }) as never;

  test("period labels are short Title Case and month keys step back across a year", () => {
    expect(PARTNER_PERIODS.map((p) => p.label)).toEqual(["This Month", "Last Month", "Last 3 Months", "Last 6 Months"]);
    expect(monthKeyBack(NOW, 0)).toBe("2026-12");
    expect(monthKeyBack(NOW, 1)).toBe("2026-11");
    expect(monthKeyBack(NOW, 12)).toBe("2025-12");
  });

  test("totals sum the window and compare to the equally long prior window", () => {
    const months = [month("2026-12", 300), month("2026-11", 200), month("2026-10", 100), month("2026-09", 100)];
    const cur = partnerPeriodTotals(months, "this_month", NOW);
    expect(cur.gross).toBe(300);
    expect(cur.share).toBe(150);
    expect(cur.deltaPct).toBe(50);
    expect(partnerPeriodTotals(months, "last_3", NOW).gross).toBe(600);
    // The 6 month window has no prior window inside the loaded data.
    expect(partnerPeriodTotals(months, "last_6", NOW).deltaPct).toBeNull();
    expect(deltaLabel(50)).toBe("+50% vs prior");
    expect(deltaLabel(-20)).toBe("-20% vs prior");
    expect(deltaLabel(null)).toBe("");
  });
});

describe("owner inbox (read-only, existing tables)", () => {
  test("only whitelisted columns are selected and no phone or contact columns", () => {
    expect(PARTNER_MESSAGE_COLUMNS).toBe("id,subject,body,channel,direction,kind,created_at");
    expect(PARTNER_NOTIFICATION_COLUMNS).toBe("id,kind,title,body,read,created_at");
    for (const c of [PARTNER_MESSAGE_COLUMNS, PARTNER_NOTIFICATION_COLUMNS]) {
      expect(c).not.toMatch(/phone|to_|from_|email|driver|renter/);
    }
  });

  test("messages map to Real Rentals or You, and unknown channels or empty bodies are dropped", () => {
    const base = { id: "m1", subject: " Payout Sent ", body: "Your payout is on the way.", channel: "email", direction: "outbound", created_at: "2026-11-30T12:00:00Z" };
    expect(toPartnerMessage(base)?.from).toBe("Real Rentals");
    expect(toPartnerMessage(base)?.subject).toBe("Payout Sent");
    expect(toPartnerMessage({ ...base, direction: "inbound" })?.from).toBe("You");
    expect(toPartnerMessage({ ...base, channel: "internal_note" })).toBeNull();
    expect(toPartnerMessage({ ...base, direction: "internal" })).toBeNull();
    expect(toPartnerMessage({ ...base, body: "  " })).toBeNull();
    expect(toPartnerNotification({ id: "n1", kind: "payout", title: "", body: null, read: false, created_at: "2026-11-30" })).toBeNull();
  });

  test("inbox feed lists only messages from Real Rentals; the bell merges alerts and notices", () => {
    const m = (id: string, direction: string) => toPartnerMessage({ id, subject: "S", body: "B", channel: "email", direction, created_at: "2026-11-30T12:00:00Z" })!;
    const messages = [m("a", "outbound"), m("b", "inbound")];
    expect(partnerInboxFeed({ messages }).map((i) => i.id)).toEqual(["msg:a"]);
    expect(messagePreview(messages[0])).toBe("S");
    const n = toPartnerNotification({ id: "n1", kind: "payout", title: "Payout Sent", body: null, read: false, created_at: "2026-11-29T12:00:00Z" })!;
    const bell = partnerBellFeed([{ id: "x", kind: "bank", title: "Add Bank", body: null, at: null, action: true }], { notifications: [n] });
    expect(bell.map((i) => i.id)).toEqual(["x", "note:n1"]);
  });
});

describe("driver documents card", () => {
  const doc = (category: string, over: Record<string, unknown> = {}) => ({ id: category, category, label: null, expires_at: null, is_current: true, review_status: null, ...over }) as never;

  test("missing required files, expired, expiring and rejected files are flagged", () => {
    const none = driverDocAttention([], NOW);
    expect(none.map((d) => d.state)).toEqual(["missing", "missing", "missing"]);
    const all = [doc("license_front", { expires_at: "2026-12-10" }), doc("gig_profile"), doc("income", { review_status: "rejected" })];
    const states = driverDocAttention(all, NOW).map((d) => `${d.label}:${d.state}`);
    expect(states).toContain("Driver License:expiring");
    expect(states).toContain("Income Proof:rejected");
    expect(states).toContain("Income Proof:missing");
    expect(driverDocAttention([doc("license_front", { expires_at: "2026-11-01" }), doc("gig_profile"), doc("income")], NOW)[0].detail).toBe("Expired Nov 1, 2026");
    expect(driverDocAttention(null, NOW)).toEqual([]);
  });

  test("a clean set is all current and never says verified", () => {
    const ok = [doc("license_front", { expires_at: "2028-01-01" }), doc("gig_profile"), doc("income")];
    expect(driverDocAttention(ok, NOW)).toEqual([]);
  });
});

describe("owner account deep links", () => {
  test("bank, profile and alerts open under Account", () => {
    for (const t of ["account", "bank", "profile", "alerts"] as const) expect(isAccountTab(t)).toBe(true);
    expect(isAccountTab("payouts")).toBe(false);
    expect(partnerNavItemFor("bank")).toBe("settings");
    expect(partnerNavItemFor("vehicles")).toBe("vehicles");
    expect(accountSectionFor("bank")).toBe("bank");
    expect(accountSectionFor("account")).toBe("profile");
  });
});

describe("source guards", () => {
  const files = [
    "src/components/portal/PortalTopBar.tsx",
    "src/components/portal/OverviewCards.tsx",
    "src/components/portal/DriverOverview.tsx",
    "src/components/portal/use-feed-seen.ts",
    "src/components/partner/PartnerOverview.tsx",
    "src/components/partner/PartnerInbox.tsx",
    "src/lib/portal-topbar.ts",
    "src/lib/partner-overview.ts",
    "src/lib/partner-inbox.ts",
    "src/lib/partner-inbox.functions.ts",
    "src/lib/driver-overview.ts",
  ];

  test("no em dashes in labels, no native selects, no phone numbers, no forbidden words", () => {
    for (const f of files) {
      const src = read(f);
      const code = src.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code.includes("\u2014"), `${f} em dash`).toBe(false);
      expect(/<select[\s>]/.test(code), `${f} native select`).toBe(false);
      expect(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/.test(src), `${f} phone`).toBe(false);
      expect(/insur|broker|gps|kill ?switch|recover(y|ed)|(?<![\w-])tracking(?![\w-])/i.test(code), `${f} forbidden`).toBe(false);
    }
  });

  test("the owner inbox only reads, only from messages and notifications, scoped by partner", () => {
    const fn = read("src/lib/partner-inbox.functions.ts");
    expect(fn).toContain("requireSupabaseAuth");
    expect(fn).toContain('partnerScope(');
    expect(fn).toContain('.from("messages")');
    expect(fn).toContain('.from("notifications")');
    expect(fn).toContain("PARTNER_MESSAGE_COLUMNS");
    expect(fn).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect(fn).not.toMatch(/\.from\("(applications|documents|agreements|drivers)"\)/);
  });

  test("both portals keep Sign Out, the View As bar, and the shared top bar", () => {
    const partner = read("src/routes/owner.tsx");
    const portal = read("src/routes/portal.tsx");
    for (const src of [partner, portal]) {
      expect(src).toContain("Sign Out");
      expect(src).toContain("<PortalTopBar");
    }
    expect(partner).toContain('data-testid="partner-view-as"');
    expect(portal).toContain("driver-view-as");
    expect(partner).toContain("PartnerOverview");
    expect(portal).toContain("DriverOverviewPage");
    expect(portal).toContain("<Sheet");
  });

  test("top bar offers Add, Inbox, bell and avatar test ids and a mobile drawer button", () => {
    const bar = read("src/components/portal/PortalTopBar.tsx");
    for (const id of ["portal-top-bar", "portal-top-add", "portal-top-inbox", "portal-top-bell", "portal-top-avatar"]) expect(bar).toContain(id);
    expect(bar).toContain("Open Navigation");
    expect(bar).toContain("order-last");
  });

  test("the owner top bar has Add Vehicle, Inbox, notifications and a Settings, Logout menu", () => {
    const partner = read("src/routes/owner.tsx");
    expect(partner).toContain('label: "Add"');
    expect(partner).toMatch(/Add Vehicle/);
    expect(partner).toContain("inbox={");
    expect(partner).toContain("partnerBellFeed");
    for (const label of ['"Settings"', '"Log Out"']) expect(partner).toContain(label);
  });

  test("the driver Overview replaced the old Next Payment Due tile and vehicle block", () => {
    const portal = read("src/routes/portal.tsx");
    expect(portal).not.toContain('label="Next Payment Due"');
    expect(portal).toContain('label: "Overview"');
    expect(portal).toContain('queryKey: ["driver-billing"]');
  });

  test("Overview leads with the balance card, then My Vehicle and Weeks Rented", () => {
    const overview = read("src/components/portal/DriverOverview.tsx");
    expect(overview.indexOf("<DriverBalanceCard")).toBeGreaterThan(0);
    expect(overview.indexOf("<DriverBalanceCard")).toBeLessThan(overview.indexOf('testId="driver-card-vehicle"'));
    const ids = [...overview.matchAll(/testId="(driver-card-[^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(["driver-card-vehicle", "driver-card-next", "driver-card-due", "driver-card-weeks"]);
    expect(overview).toContain("xl:grid-cols-4");
    expect(overview).not.toContain("driver-card-autopay");
    expect(overview).not.toContain("driver-card-documents");
    expect(overview).toContain('testId="driver-overview-documents"');
    expect(overview).toContain('onNavigate("payments")');
  });

  test("the driver portal shows no Autopay or Next Charge copy", () => {
    const files = [
      "src/routes/portal.tsx",
      "src/components/portal/DriverOverview.tsx",
      "src/lib/driver-overview.ts",
      "src/lib/driver-help.ts",
    ];
    for (const f of files) {
      const src = read(f);
      expect(/autopay|auto-pay|auto pay|next charge/i.test(src), f).toBe(false);
    }
    // Payments still shows rate, card and Pay Now, under Payment, with the rental due date.
    const portal = read("src/routes/portal.tsx");
    expect(portal).toContain('font-semibold mb-4">Payment');
    expect(portal).toContain("Next Payment");
    expect(portal).toContain("Pay Now");
  });

  test("demo data fills the owner Inbox and the driver Documents card", () => {
    const demo = read("src/lib/driver-view-as-demo.ts");
    expect(demo).toContain("demoPartnerInbox");
    for (const c of ["license_front", "gig_profile", "income"]) expect(demo).toContain(`"${c}"`);
    expect(read("src/components/portal/view-as.tsx")).toContain("getMyPartnerInbox");
  });
});

describe("partner earnings paid to date", () => {
  test("sums only paid payouts", () => {
    const fin = {
      payouts: [
        { status: "paid", net: 100 },
        { status: "pending", net: 50 },
        { status: "paid", net: 25.555 },
      ],
    };
    expect(partnerPaidToDate(fin as any)).toBe(125.56);
    expect(partnerPaidToDate({ payouts: [] })).toBe(0);
    expect(partnerPaidToDate(null)).toBe(0);
  });
});
