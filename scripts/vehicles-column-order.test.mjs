// Vehicles list: Readiness comes before Availability in the table header,
// the table cells and the Cards status row (Dolmar, Nov 9 2026).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync("src/components/admin/VehiclesPanel.tsx", "utf8");
const head = src.indexOf('<th className="px-3 py-2 font-medium">Readiness</th>');
const headAvail = src.indexOf('<th className="px-3 py-2 font-medium">Availability</th>');
assert.ok(head > -1 && headAvail > -1, "both headers exist");
assert.ok(head < headAvail, "Readiness header comes before Availability");
assert.match(src, /<td[^>]*><ReadinessPill v=\{v\} \/><\/td>\s*<td[^>]*><Availability v=\{v\} \/><\/td>/, "cells follow the header order");
assert.match(src, /data-vehicle-status-row[^>]*><ReadinessPill v=\{v\} \/><Availability v=\{v\} \/><\/div>/, "Cards row uses the same order");
assert.equal((src.match(/<th className="px-3 py-2 font-medium">/g) ?? []).length, 5, "identity lives in the Vehicle cell; Color, Readiness, Availability and Weekly Rate follow");
assert.doesNotMatch(src, /<th className="px-3 py-2 font-medium">Photo<\/th>/, "Photo is folded into the Vehicle cell");
assert.doesNotMatch(src, /<th className="px-3 py-2 font-medium">Plate<\/th>/, "Plate is folded into the Vehicle cell");
assert.doesNotMatch(src, /<th className="px-3 py-2 font-medium">VIN<\/th>/, "VIN last 6 is folded into the Vehicle cell");
assert.match(src, /<VehicleListCell/, "the Vehicles table uses the shared identity cell");
console.log("vehicles-column-order: ok");
