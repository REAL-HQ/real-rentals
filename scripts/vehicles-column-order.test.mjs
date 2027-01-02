// Vehicles list: Readiness comes before Availability in the table header,
// the table cells and the Cards status row (Dolmar, Nov 9 2026).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
const labels = [...src.matchAll(/<SortableColumnHeader label="([^"]+)" className="px-3 py-2 font-medium"/g)].map((m) => m[1]);
const head = labels.indexOf("Readiness");
const headAvail = labels.indexOf("Availability");
assert.ok(head > -1 && headAvail > -1, "both headers exist");
assert.ok(head < headAvail, "Readiness header comes before Availability");
assert.match(src, /<td[^>]*><ReadinessPill v=\{v\} menu=\{listingMenu\(v\)\} \/><\/td>\s*<td[^>]*><Availability v=\{v\} menu=\{availabilityMenu\(v\)\} \/><\/td>/, "cells follow the header order");
assert.match(src, /data-vehicle-status-row[^>]*><ReadinessPill v=\{v\} menu=\{listingMenu\(v\)\} \/><Availability v=\{v\} menu=\{availabilityMenu\(v\)\} \/>(?:(?!<\/div>).)*<\/div>/, "Cards row uses the same order");
assert.deepEqual(labels, ["Vehicle", "Year", "Color", "Type", "Readiness", "Availability", "Weekly Rate"], "identity lives in the Vehicle cell; Year sits right before Color, then Type, Readiness, Availability and Weekly Rate follow; keys and tracker are icons in the Vehicle cell (Dolmar t1551u)");
assert.doesNotMatch(src, /Photo<\/th>|label="Photo"/, "Photo is folded into the Vehicle cell");
assert.doesNotMatch(src, /label="Plate"/, "Plate is folded into the Vehicle cell");
assert.doesNotMatch(src, /label="VIN"/, "VIN last 6 is folded into the Vehicle cell");
assert.match(src, /<VehicleListCell/, "the Vehicles table uses the shared identity cell");
assert.match(src, /listed: "success"/, "Listed uses the green Availability pill");
assert.match(src, /listing_ready: "pending"/, "Listing Ready uses the light yellow pill");
assert.match(src, /unlisted: "neutral"/, "Unlisted uses the gray Archived pill");
assert.match(src, /rental_ready: "warning"/, "Rental Ready uses the amber pill");
assert.match(src, /not_ready: "attention"/, "Needs Setup uses the red Availability pill");
assert.match(src, /<VehicleStatusBadge[\s\S]*variant=\{READINESS_BADGE\[v\.readiness\]\}/, "Readiness reuses the Availability badge");

const actions = readFileSync("src/components/admin/VehicleListingActions.tsx", "utf8");
const rowBranch = actions.slice(actions.indexOf('layout === "title"') >= 0 ? actions.lastIndexOf("return (") : -1);
assert.match(actions, /data-testid="relist-vehicle-menu"/, "Relist stays in the row menu");
assert.match(actions.slice(0, actions.lastIndexOf("return (")), /data-testid="relist-vehicle"/, "the detail title row still has Relist");
assert.doesNotMatch(rowBranch, /<button[^>]*data-testid="relist-vehicle"/, "the table row has no inline Relist button");
console.log("vehicles-column-order: ok");

// Readiness and Availability menus reuse the existing Unlist dialog and relist flow.
assert.match(src, /canManageListing\s*\?\s*\{ onUnlist: \(\) => setLifecycle\(\{ v, mode: "archive" \}\), onRelist: \(\) => void relist\(v\)/, "pill menus call the existing archive/relist flow");
assert.match(src, />Unlisted<\/DropdownMenuItem>/, "menu offers Unlisted");
assert.match(src, />Relist<\/DropdownMenuItem>/, "menu offers Relist");
assert.match(src, />Return To Fleet<\/DropdownMenuItem>/, "retired pills can return a car to the fleet");
assert.match(src, /label="Unlisted"/, "archived Availability reads Unlisted");
assert.match(src, /label="Retired"/, "retired Availability reads Retired");
assert.doesNotMatch(src, /menu && !retired/, "Unlisted and Retired pills keep the same dropdown caret as every other status");
assert.match(src, /<StatusPillMenu v=\{v\} menu=\{menu\} status=\{menu\.status\} name="Availability"(?: onAvailableFrom=\{[^}]*\})?>\{(?:pill|children)\}<\/StatusPillMenu>/, "Availability wraps every pill, including Retired and Unlisted");
assert.match(src, /statusMenu\(pill\)/, "every Availability pill goes through the status menu");
assert.match(src, /return menu \? <ListingPillMenu v=\{v\} menu=\{menu\} name="Readiness">/, "Readiness wraps every pill, including Unlisted");
assert.match(src, /<ChevronDown className="h-3 w-3 text-muted-foreground"/, "every status pill menu still draws the caret");

// Keys and tracker: no column and no pills; two colored icons after the plate / VIN line (Dolmar t1551u).
assert.doesNotMatch(src, /Keys & Tracker|KeysTrackerPills|data-keys-tracker-cell/, "no Keys & Tracker column or pills");
assert.match(src, /trailing=\{\s*<>\s*\{vehicle\.vin \? <CopyVinButton/, "icons follow the plate / VIN line in the shared Vehicle cell");
assert.match(src, /<KeysTrackerIcons v=\{vehicle\} extra=\{renewal\} \/>/, "Vehicle cell shows the key and tracker icons");
assert.match(src, /<KeysTrackerIcons v=\{v\} extra=\{renewalIcon\(v\.id\)\} \/>/, "Cards show the same icons after the plate");
const icons = readFileSync("src/components/admin/KeysTrackerIcons.tsx", "utf8");
assert.match(icons, /<KeyRound /);
assert.match(icons, /<MapPin /);
assert.match(icons, /good: "#16A34A", missing: "#DC2626", unknown: "#9CA3AF"/);
assert.match(icons, /c\.keys === null \? "unknown"/, "no key count is gray");
const profile = readFileSync("src/components/admin/VehicleProfile.tsx", "utf8");
assert.match(profile, /<KeysTrackerIcons v=\{v\} \/>/, "profile header shows the icons");
assert.doesNotMatch(profile, /KeysTrackerPills/);
assert.match(src, /data-band=\{KEYS_TRACKER_FILTER\}/, "Not Ready filter chip stays");
const renewalBadge = readFileSync("src/components/admin/RenewalBadge.tsx", "utf8");
assert.match(renewalBadge, /tab: "renewals"/, "renewal indicator opens Renewals");
console.log("vehicles keys-tracker icons: ok");
