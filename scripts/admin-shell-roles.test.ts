// Role matrix for the back-office shell (run: bun scripts/admin-shell-roles.test.ts).
// Visibility only — server functions and RLS remain the enforcement.
import { railEntries, visibleWorkspaceTabs, visibleTabs, visibleCreateActions, navOwner, TABS, LEGACY_TABS, visibleSettingsSections, resolveSettingsSection, SETTINGS_SECTION_ALIASES, SETTINGS_SECTIONS } from "../src/components/admin/nav-config";

let fail = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "  PASS" : "  FAIL"}  ${m}`); if (!c) fail++; };
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

const owner = ids(visibleTabs("owner")), mgr = ids(visibleTabs("manager")), coord = ids(visibleTabs("coordinator"));
ok(owner.length === TABS.length && owner.includes("accounting") && !owner.includes("owner_pnl") && !owner.includes("fixed_costs"), "Owner sees every destination; P&L lives in Accounting");
ok(visibleSettingsSections("manager").length > 0, "Manager: Settings sections (opened from profile menu)");
ok(JSON.stringify(ids(visibleSettingsSections("manager"))) === '["website","maintenance","vehicle_defaults","automations","activity"]', "Manager Settings: Website, Vehicle Defaults, Maintenance, Automations, Activity");
ok(ids(visibleSettingsSections("owner")).includes("team") && ids(visibleSettingsSections("owner")).includes("automations"), "Owner Settings: Team + Automations");
ok(ids(visibleSettingsSections("owner")).includes("media") && !ids(visibleSettingsSections("owner")).includes("vehicle_photos") && !ids(visibleSettingsSections("owner")).includes("agreements") && !ids(visibleSettingsSections("owner")).includes("photo_enhancement") && !ids(visibleSettingsSections("owner")).includes("photo_reading") && !ids(visibleSettingsSections("owner")).includes("esign") && !ids(visibleSettingsSections("owner")).includes("agreement_templates"), "Owner Settings: one Media section");
ok(resolveSettingsSection("photo_enhancement") === "media" && resolveSettingsSection("photo_reading") === "media" && resolveSettingsSection("vehicle_photos") === "media", "Legacy photo settings redirect to Media");
ok(resolveSettingsSection("esign") === "media" && resolveSettingsSection("agreement_templates") === "media" && resolveSettingsSection("agreements") === "media", "Legacy agreement settings redirect to Media");
ok(SETTINGS_SECTIONS.every((sec) => (sec.id === "deposits" ? sec.label === "Reservation Fees" : !sec.label.includes(" ")) && !sec.group.includes(" ")), "Settings list entries and groups are one word (Reservation Fees is the approved 2-word label)");
ok(SETTINGS_SECTIONS.some((sec) => sec.id === "safe_autofill" && sec.label === "Autofill"), "Safe Autofill list item is Autofill");
ok(SETTINGS_SECTIONS.some((sec) => sec.id === "partners" && sec.label === "Owners"), "Owner Terms list item is Owners");
ok(Object.keys(SETTINGS_SECTION_ALIASES).every((k) => SETTINGS_SECTIONS.some((s) => s.id === SETTINGS_SECTION_ALIASES[k])), "Alias targets exist");

ok(visibleSettingsSections("coordinator").length === 0, "Coordinator: no Settings sections");
ok(mgr.includes("payments") && mgr.includes("accounting"), "Manager: money screens");
for (const t of ["payments", "charges", "expenses", "settings", "activity", "partners", "shops"])
  ok(!coord.includes(t), `Coordinator: no ${t}`);
ok(!TABS.some((t) => t.id === "shops"), "Repair Shops removed from tabs");
ok(LEGACY_TABS.shops?.tab === "vendors" && LEGACY_TABS.shops?.filter === "repair_shop", "Old Repair Shops bookmark → Vendors → Repair");
ok(["overview", "drivers", "vehicles", "inspections", "vendors"].every((t) => coord.includes(t)), "Coordinator: operational screens");
ok(visibleTabs(null).length === 0, "No tier: nothing");

ok(!TABS.some((t) => ["messages", "automations", "team"].includes(t.id)), "No Messages/Automations/Team in main nav");
ok(LEGACY_TABS.waitlist.tab === "drivers" && LEGACY_TABS.waitlist.filter === "waitlist", "Old Waitlist bookmark → Drivers → Waitlist");
ok(!TABS.some((t) => t.id === "waitlist"), "No Waitlist in main nav");
ok(LEGACY_TABS.automations.section === "automations" && LEGACY_TABS.team.section === "team" && LEGACY_TABS.messages.messages === true, "Old bookmarks resolve");

ok(JSON.stringify(ids(visibleCreateActions("coordinator"))) === '["vehicle","fleet_files"]', "Coordinator Create: Add Vehicle, Upload Fleet Files");
ok(ids(visibleCreateActions("manager")).length === 6 && ids(visibleCreateActions("manager")).includes("reimbursement"), "Manager Create: all six (incl. Service, Reimbursement)");
ok(visibleTabs("coordinator").some((t) => t.id === "fleet_inbox" && t.group === "FLEET"), "Inbox under FLEET for Coordinator+");
ok(navOwner("vendors") === "partners" && navOwner("charges") === "accounting" && navOwner("payments") === "accounting" && navOwner("inspections") === "maintenance", "Child tabs highlight their workspace");
const rail = (t: any) => railEntries(t).map((e) => e.label).join(",");
ok(rail("owner") === "Overview,Drivers,Bookings,Vehicles,Inbox,Renewals,Service,Earnings,Owners,Documents", "Owner rail matches target: " + rail("owner"));
ok(!railEntries("owner").some((e) => e.id === "payments" || e.label === "Payments"), "Owner rail has no standalone Payments");
ok(railEntries("owner").some((e) => e.id === "bookings" && e.label === "Bookings"), "Bookings stays top-level");
ok(rail("coordinator") === "Overview,Drivers,Bookings,Vehicles,Inbox,Service,Owners", "Coordinator rail: " + rail("coordinator"));
ok(coord.includes("bookings"), "Coordinator: Bookings (reservations + active + past)");
ok(LEGACY_TABS.active_rentals.tab === "bookings", "Old Active Rentals bookmark → Bookings");
ok(JSON.stringify(visibleWorkspaceTabs("maintenance", "manager").map((k) => k.id)) === '["maintenance","inspections","issues"]', "Manager Service: Maintenance | Inspections | Issues");
ok(navOwner("issues") === "maintenance", "Issues highlights Service");
ok(JSON.stringify(visibleWorkspaceTabs("maintenance", "coordinator").map((k) => k.id)) === '["inspections"]', "Coordinator Service: Inspections only");
ok(JSON.stringify(visibleWorkspaceTabs("partners", "coordinator").map((k) => k.id)) === '["vendors"]', "Coordinator Owners: Vendors only");
ok(railEntries("coordinator").find((e) => e.id === "maintenance")!.href === "inspections", "Coordinator Service link opens Inspections");
ok(visibleWorkspaceTabs("payments", "coordinator").length === 0, "Coordinator: no Payments/Charges");
ok(LEGACY_TABS.websites.section === "website" && LEGACY_TABS.activity.section === "activity", "Websites/Activity bookmarks → Settings");
ok(!TABS.some((x) => x.id === "incidents" || x.id === "driver_issues"), "Incidents and Driver Issues tabs removed");
ok(TABS.some((x) => x.id === "issues" && x.label === "Issues"), "Issues nav is one word");
ok(LEGACY_TABS.incidents?.tab === "issues" && LEGACY_TABS.driver_issues?.tab === "issues", "Old issue bookmarks → Issues");

console.log(fail ? `\n${fail} FAILURE(S)` : "\nall assertions passed");
process.exit(fail ? 1 : 0);
