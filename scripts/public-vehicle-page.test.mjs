import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const nav = readFileSync("src/components/site/Nav.tsx", "utf8");
const footer = readFileSync("src/components/site/Footer.tsx", "utf8");
const detail = readFileSync("src/routes/fleet.$id.tsx", "utf8");
const listing = readFileSync("src/routes/fleet.index.tsx", "utf8");
const view = readFileSync("src/components/site/VehicleDetailView.tsx", "utf8");
const card = readFileSync("src/components/site/VehicleCard.tsx", "utf8");
const grid = readFileSync("src/components/site/VehicleSpecGrid.tsx", "utf8");
const adminNav = readFileSync("src/components/admin/nav-config.ts", "utf8");

assert.match(nav, /\{ to: "\/fleet", label: "Vehicles" \}/);
assert.doesNotMatch(nav, /label: "Fleet"/);
assert.match(detail, /← Back To Vehicles/);
assert.match(detail, /Browse Vehicles/);
assert.match(detail, /View Vehicles/);
assert.match(view, /Back To Vehicles/);
assert.doesNotMatch(`${nav}\n${detail}\n${view}`, /Back To Fleet|Browse Fleet|View Fleet|label: "Fleet"/);
assert.match(listing, /title: "The Vehicles \| REAL RENTALS"/);
assert.match(listing, /property: "og:title", content: "The Vehicles \| REAL RENTALS"/);
assert.match(detail, /name: "Vehicles", item: "https:\/\/drivereal.com\/fleet"/);
// Routes stay on /fleet
assert.match(nav, /to: "\/fleet"/);
assert.match(detail, /to="\/fleet"/);
assert.match(detail, /createFileRoute\("\/fleet\/\$id"\)/);
// The public footer no longer carries a Fleet Owners column. Admin FLEET stays.
assert.doesNotMatch(footer, /Fleet Owners/);
assert.match(adminNav, /FLEET/);

assert.match(grid, /grid grid-cols-2/);
assert.match(grid, /label: "Type"/);
assert.match(grid, /label: "Seats"/);
assert.match(grid, /label: "Doors"/);
assert.match(grid, /label: "Fuel"/);
assert.match(grid, /displayVehicleWord/);
assert.match(card, /<VehicleSpecGrid/);
assert.doesNotMatch(card, /grid-cols-3/);

assert.match(detail, /lg:sticky lg:top-20 lg:self-start/);
const stickyAt = detail.indexOf("lg:sticky lg:top-20 lg:self-start");
const bookAt = detail.indexOf("Book This Car");
const fadeRight = detail.indexOf("<FadeUp delay={80}");
assert.ok(stickyAt !== -1 && bookAt > stickyAt && bookAt < fadeRight, "Book This Car sits in the sticky left column, under the photo");
const titleAt = detail.indexOf("{v.make} {v.model}</h1>");
const gridAt = detail.indexOf("lg:grid-cols-2");
assert.ok(titleAt !== -1 && titleAt < gridAt, "Car title sits above the two-column grid so long names can span both panels");
assert.ok(gridAt !== -1 && titleAt < stickyAt, "Title is full width, above the photo column");
assert.match(detail, /flex items-center justify-between/);
const priceRowAt = detail.indexOf("flex items-center justify-between");
const toggleAt = detail.indexOf('(["weekly", "monthly"]');
const priceAt = detail.indexOf("${Number(price)}");
assert.ok(
  fadeRight !== -1 &&
    priceRowAt > fadeRight &&
    toggleAt > priceRowAt &&
    priceAt > toggleAt,
  "Weekly/Monthly toggle and the price share one row in the right column",
);
assert.match(detail, /lg:items-stretch/);
assert.match(detail, /← Back To Vehicles/);
assert.doesNotMatch(detail, /sticky bottom-4/);
assert.doesNotMatch(detail, /l: "Status"|l: "MPG"|l: "Body"/);
assert.match(detail, /<VehicleSpecGrid[\s\S]*variant="boxed"/);
assert.match(detail, /VehicleStatusBadge status=\{status\}/);
assert.match(detail, /aria-label="Previous Photo"/);
assert.match(detail, /aria-label="Next Photo"/);
assert.match(detail, /hasGallery \? \(/);
assert.match(detail, /onKeyDown=\{hasGallery \? onKeyDown/);
assert.match(detail, /onTouchStart=\{hasGallery \? onTouchStart/);
assert.match(detail, /Photo \{index \+ 1\} Of \{count\}/);

const includedStart = detail.indexOf("const INCLUDED");
const includedEnd = detail.indexOf("] as const");
assert.ok(includedStart !== -1 && includedEnd > includedStart);
const included = detail.slice(includedStart, includedEnd);
const includedLeads = [...included.matchAll(/lead: "([^"]+)"/g)].map((m) => m[1]);
assert.deepEqual(includedLeads, [
  "No Deposit.",
  "Maintenance Included.",
  "Insurance Included.",
  "Add A Driver.",
  "Unlimited Miles.",
  "Driver Support.",
]);
assert.match(included, /lead: "Maintenance Included\.", rest: ""/);
assert.doesNotMatch(included, /Routine Maintenance|payment card on file|24\/7|No deposit —|—/);
assert.match(detail, /What's Included/);
assert.match(detail, /font-semibold text-foreground">\{item\.lead\}/);
// Price-line card-on-file sentence is removed; No Deposit stays in the bullets only.
assert.doesNotMatch(detail, /No deposit required\. A payment card on file authorizes/);
assert.doesNotMatch(detail, /payment card on file authorizes/);

console.log("PASS public vehicle page labels, specs grid, gallery, and included list");
