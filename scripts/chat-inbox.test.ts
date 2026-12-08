import "./test-email-safety.mjs"; // tests never send live email: marks the run as a test and trips on any call to the email provider
process.env.NODE_ENV ??= "test";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cleanMessageBody, inAppMessageRow, ownerConversationKey, partnerIdFromKey, channelLabelFor } from "../src/lib/owner-messages";
import { chatDayLabel, groupByDay, linksIn, quoteForReply } from "../src/components/inbox/ChatInbox";
import { PARTNER_HEADER_ONLY_TABS, PARTNER_PORTAL_NAV, accountSectionFor, isAccountTab, partnerNavItemFor } from "../src/lib/partner-portal-nav";

const read = (f: string) => readFileSync(f, "utf8");
const strip = (s: string) => s.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const ID = "11111111-2222-4333-8444-555555555555";

describe("in-app Owner messages", () => {
  test("one row shape, no email or text fields", () => {
    const o = inAppMessageRow({ partnerId: ID, senderId: ID, body: "Hi", from: "owner" });
    expect(o).toMatchObject({ partner_id: ID, thread_id: ID, channel: "system", kind: "in_app", direction: "inbound", read: false, to_address: null });
    expect(inAppMessageRow({ partnerId: ID, senderId: ID, body: "Hi", from: "staff" }).direction).toBe("outbound");
  });
  test("keys and bodies", () => {
    expect(partnerIdFromKey(ownerConversationKey(ID))).toBe(ID);
    expect(partnerIdFromKey(ID)).toBeNull();
    expect(partnerIdFromKey("owner:nope")).toBeNull();
    expect(cleanMessageBody("  ").ok).toBe(false);
    expect(cleanMessageBody("x".repeat(2001)).ok).toBe(false);
    expect(channelLabelFor("system", "in_app")).toBe("In App");
  });
  test("the new paths never email or text", () => {
    for (const f of ["src/lib/owner-messages.functions.ts", "src/lib/owner-messages.server.ts", "src/lib/owner-messages.ts", "src/components/partner/PartnerInbox.tsx"]) {
      const s = strip(read(f));
      expect(s, f).not.toMatch(/sendEmail|sendSms|email\.server|sms\.server|quo\.server|resend/i);
    }
  });
  test("Owner send never takes a View As id; staff side is Manager and up", () => {
    const s = read("src/lib/owner-messages.functions.ts");
    const owner = s.slice(s.indexOf("export const sendMyOwnerMessage"), s.indexOf("// ------------------------------------------------------------------ staff side"));
    expect(owner).toContain("partnerScope(context.userId, null");
    expect(owner).not.toContain("previewPartnerId");
    for (const fn of ["getOwnerConversation", "markOwnerConversationRead", "sendStaffOwnerMessage"]) {
      const h = s.slice(s.indexOf(`export const ${fn}`));
      expect(h.indexOf("managerAdmin(context.userId)")).toBeGreaterThan(-1);
    }
    expect(read("src/lib/messages.functions.ts")).toContain('tierAllows(actor.tier, "manager")');
  });
  test("the owner inbox read stays read only", () => {
    expect(read("src/lib/partner-inbox.functions.ts")).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });
});

describe("shared chat inbox", () => {
  test("dates and grouping", () => {
    const now = new Date(2026, 11, 2, 12);
    expect(chatDayLabel(new Date(2026, 11, 2, 9).toISOString(), now)).toBe("Today");
    expect(chatDayLabel(new Date(2026, 11, 1, 9).toISOString(), now)).toBe("Yesterday");
    expect(chatDayLabel(new Date(2026, 11, 24 - 30, 9).toISOString(), now)).toMatch(/^[A-Z][a-z]{2} \d{1,2}, 2026$/);
    expect(groupByDay([{ at: new Date(2026, 11, 1).toISOString() }, { at: new Date(2026, 11, 2, 1).toISOString() }], now).length).toBe(2);
  });
  test("links and quotes", () => {
    expect(linksIn([{ body: "see https://drivereal.com/faq.", at: "2026-12-01" }])[0].url).toBe("https://drivereal.com/faq");
    expect(quoteForReply("Hello", "Real Rentals")).toBe("> Real Rentals: Hello\n\n");
  });
  test("no native selects, em dashes or forbidden words in the new UI", () => {
    for (const f of ["src/components/inbox/ChatInbox.tsx", "src/components/partner/PartnerInbox.tsx"]) {
      const code = strip(read(f));
      expect(/<select[\s>]/.test(code), f).toBe(false);
      expect(code.includes("\u2014"), f).toBe(false);
      expect(/\bpartner\b(?![-_A-Za-z])|\bJV\b/.test(code.replace(/"partner"|partner(Id|_id|-inbox|Inbox|-portal|Portal|\/)/g, "")), f).toBe(false);
    }
    expect(read("src/components/admin/MessagesOverlay.tsx")).toContain("<ChatConversationRow");
    expect(read("src/components/admin/MessagesOverlay.tsx")).toContain("<ChatThreadMessages");
  });
});

describe("top bar holds Inbox and Settings", () => {
  test("left menu drops Inbox and Account; Settings holds Profile, Bank and Alerts", () => {
    expect(PARTNER_PORTAL_NAV.some((i) => i.id === "inbox" || i.id === "account")).toBe(false);
    expect(PARTNER_HEADER_ONLY_TABS.map((t) => t.label)).toEqual(["Inbox", "Settings"]);
    expect(isAccountTab("settings")).toBe(true);
    expect(accountSectionFor("settings")).toBe("profile");
    expect(partnerNavItemFor("account")).toBe("settings");
    const partner = read("src/routes/owner.tsx");
    expect(partner).toContain('initialTab === "account" ? "settings"');
    expect(partner).toContain('signOutLabel: chrome ? "Exit View As" : "Log Out"');
    const portal = read("src/routes/portal.tsx");
    expect(portal).toContain('tabs.filter((t) => t.id !== "settings")');
    expect(portal).toContain('label: "Settings", icon: SettingsIcon, onSelect: () => onTab("settings")');
  });
  test("the owner left menu has no Sign Out button; Logout lives in the profile menu", () => {
    const partner = read("src/routes/owner.tsx");
    expect(partner).not.toContain('text-sm py-2">Sign Out</button>');
    expect(partner).toContain('"Log Out"');
  });
});
