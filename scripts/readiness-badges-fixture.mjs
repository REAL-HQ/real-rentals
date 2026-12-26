/** Offline fixture: Vehicles table with Listed, Listing Ready, and Unlisted.
 * Synthetic rows only. No network and no customer data.
 * Run after `bun run build` so production CSS is available.
 */
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve(".readiness-badges-fixture");
mkdirSync(out, { recursive: true });

const rows = [
  { id: "synthetic-listed", unit_number: "RR-101", year: 2019, make: "Toyota", model: "Camry", trim: null, color: "Silver", license_plate: "SYN101", vin: "1HGCM82633A004352", status: "available", body_type: "sedan", weekly_rate: 350, partner_id: null, photo: null, on_rent: false, readiness: "listed", readinessGaps: [] },
  { id: "synthetic-listing-ready", unit_number: "RR-102", year: 2018, make: "Honda", model: "Accord", trim: null, color: "Blue", license_plate: "SYN102", vin: "1HGCM82633A004353", status: "for_sale", body_type: "sedan", weekly_rate: 375, partner_id: null, photo: null, on_rent: false, readiness: "listing_ready", readinessGaps: ["Public Listing"] },
  { id: "synthetic-unlisted", unit_number: "RR-103", year: 2016, make: "Ford", model: "Fusion", trim: null, color: "White", license_plate: "SYN103", vin: "1HGCM82633A004354", status: "archived", body_type: "sedan", weekly_rate: 350, partner_id: null, photo: null, on_rent: false, readiness: "unlisted", readinessGaps: [] },
  { id: "synthetic-rental-ready", unit_number: "RR-104", year: 2020, make: "Kia", model: "Forte", trim: null, color: "Black", license_plate: "SYN104", vin: "1HGCM82633A004355", status: "available", body_type: "sedan", weekly_rate: 360, partner_id: null, photo: null, on_rent: false, readiness: "rental_ready", readinessGaps: ["Published Listing Photo"] },
  { id: "synthetic-setup", unit_number: "RR-105", year: 2015, make: "Nissan", model: "Sentra", trim: null, color: "Gray", license_plate: null, vin: "1HGCM82633A004356", status: "onboarding", body_type: "sedan", weekly_rate: null, partner_id: null, photo: null, on_rent: false, readiness: "not_ready", readinessGaps: ["Weekly Rate"] },
];
const result = {
  rows,
  total: rows.length,
  fleetTotal: rows.length,
  page: 1,
  pageSize: 50,
  statuses: ["available", "archived", "for_sale", "onboarding"],
  bodyTypes: ["sedan"],
  readinessCounts: { listed: 1, listing_ready: 1, unlisted: 1, retired: 0, rental_ready: 1, not_ready: 1 },
  fleetStats: { total: 5, archived: 1, rented: 0, available: 2, maintenance: 0, other: 2, utilizationPct: 0 },
};

const stubs = {
  "@tanstack/react-query": `export const keepPreviousData = (x) => x; export const useQuery = () => ({ data: globalThis.__readinessFixture, isPending: false, isPlaceholderData: false, isError: false, refetch() {} });`,
  "@tanstack/react-start": `export const useServerFn = () => async () => ({ ok: true, missing: [] });`,
  "@tanstack/react-router": `export const useNavigate = () => () => {};`,
  "@/lib/maintenance-due": `export const MAINTENANCE_DUE_ENABLED = false;`,
  "@/lib/vehicles-list.functions": `export const listVehicles = () => {};`,
  "@/lib/vehicles.functions": `export const restoreVehicle = () => {}; export const archiveVehicle = () => {}; export const getVehicleDeleteCheck = () => {}; export const deleteVehiclePermanently = () => {};`,
  "@/lib/vehicle-card-stats.functions": `export const getVehicleCardStats = () => {};`,
  "@/integrations/supabase/client": `export const supabase = { from: () => ({ select: () => ({ order: () => Promise.resolve({ data: [] }) }) }) };`,
  "./VehicleProfile": `export const VehicleProfile = () => null;`,
  "./AddVehicleDialog": `export const AddVehicleDialog = () => null;`,
  "./VehiclesCalendar": `export const VehiclesCalendar = () => null;`,
  "./MaintenanceDue": `export const MaintenanceDue = () => null;`,
  "@/lib/vehicle-media.functions": `export const listVehicleMedia = () => {};`,
  "./VehiclePhotos": `export const VehiclePhotoViewer = () => null;`,
  "./VehicleStaffPhoto": `export const VehicleStaffPhoto = () => null;`,
  "./MaintenanceLog": `export const MaintenanceLogBadgeSource = ({ children }) => children({}, false); export const MaintenanceLogBadge = () => null;`,
  "@/lib/vehicle-cards.functions": `export const getVehicleCards = () => {};`,
};

const entry = `
import React from "react";
import { createRoot } from "react-dom/client";
import { VehiclesPanel } from "./src/components/admin/VehiclesPanel";
import { VehicleListingActions } from "./src/components/admin/VehicleListingActions";
import { VehicleLifecycleDialog } from "./src/components/admin/VehicleLifecycleDialog";

function TitleRow({ name, unlisted }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="mt-3 rounded-xl border border-[#EDEDF0] bg-white px-5 py-4">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[19px] font-semibold text-[#111114]">{name}</h2>
          <div className="mt-1 text-[12px] text-[#55555E]">Synthetic vehicle detail</div>
        </div>
        <div className="ml-auto flex items-center justify-end gap-2" data-testid="vehicle-title-actions">
          <VehicleListingActions
            layout="title"
            unlisted={unlisted}
            canManage
            onUnlist={() => setOpen(true)}
            onRelist={() => {}}
          />
        </div>
      </div>
      {open ? (
        <VehicleLifecycleDialog
          vehicle={{ id: "synthetic-listed", unit_number: "RR-101", label: name }}
          mode="archive"
          onClose={() => setOpen(false)}
          onDone={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

function Fixture() {
  return (
    <>
      <VehiclesPanel canManageListing />
      <section className="mt-8" data-testid="detail-title-rows">
        <h2 className="text-[15px] font-semibold text-[#111114]">Vehicle Detail Title Row</h2>
        <TitleRow name="RR-101 Toyota Camry" unlisted={false} />
        <TitleRow name="RR-103 Ford Fusion" unlisted />
      </section>
    </>
  );
}

createRoot(document.getElementById("fixture-panel")).render(React.createElement(Fixture));
`;

const panel = await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
  bundle: true,
  format: "iife",
  platform: "browser",
  jsx: "automatic",
  alias: { "@": resolve("src") },
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "offline-fixture-only",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => (args.path in stubs ? { path: args.path, namespace: "fixture" } : undefined));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: stubs[args.path], loader: "js" }));
    },
  }],
});

const assets = resolve(".output/public/assets");
const cssFile = readdirSync(assets).find((x) => /^styles-.*\.css$/.test(x));
if (!cssFile) throw new Error("Run bun run build first: production CSS missing");
const css = readFileSync(`${assets}/${cssFile}`, "utf8");
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vehicles readiness fixture</title><style>${css}</style><style>body{margin:0;background:#fafafb}.fixture-main{padding:24px 32px}.fixture-note{font-size:12px;margin-bottom:16px;color:#666}</style></head><body><main class="fixture-main"><p class="fixture-note">SYNTHETIC FIXTURE · no network · no customer data</p><h1 class="text-[22px] font-semibold tracking-tight text-[#111114]">Vehicles</h1><p class="mb-4 text-[13px] text-[#55555E]">Fleet Inventory</p><div id="fixture-panel"></div></main><script>globalThis.__readinessFixture=${JSON.stringify(result)};${panel.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></body></html>`;
writeFileSync(`${out}/index.html`, html);
console.log(`${out}/index.html`);
