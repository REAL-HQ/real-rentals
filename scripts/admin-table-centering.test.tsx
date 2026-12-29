/**
 * Admin tables center each column under its header (Dolmar, Dec 28 2026), except vehicle title
 * columns (the shared vehicle cell with the photo), which stay left. The "#" and actions columns
 * keep their own alignment. Pure CSS in styles.css, scoped to html.admin-scale.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync, existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SortableColumnHeader, isVehicleTitleLabel } from "../src/components/admin/SortableColumnHeader";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const block = css.slice(css.indexOf("/* Admin table columns centered under their headers"));

/** Each top-level rule of the block as [selector, body]. */
function rules(text: string): [string, string][] {
  const out: [string, string][] = [];
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0, start = 0, sel = "";
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === "{") { if (depth === 0) { sel = clean.slice(start, i).trim(); start = i + 1; } depth++; }
    else if (ch === "}") { depth--; if (depth === 0) { out.push([sel, clean.slice(start, i).trim()]); start = i + 1; } }
  }
  return out;
}

/** True when a :has( appears inside another :has( (browsers drop such selectors). */
function nestedHas(selector: string): boolean {
  const stack: boolean[] = [];
  let inHas = 0;
  for (let i = 0; i < selector.length; i++) {
    if (selector.startsWith(":has(", i)) {
      if (inHas > 0) return true;
      stack.push(true); inHas++; i += 4; continue;
    }
    if (selector[i] === "(") stack.push(false);
    else if (selector[i] === ")") { if (stack.pop()) inHas--; }
  }
  return false;
}

describe("admin table centering CSS", () => {
  const all = rules(block);
  test("every admin table cell is centered by default", () => {
    expect(all.some(([s, b]) => s === "html.admin-scale table :is(th, td)" && /text-align:\s*center/.test(b))).toBe(true);
  });
  test("vehicle title cells and their columns stay left", () => {
    const left = all.find(([, b]) => /text-align:\s*left/.test(b));
    expect(left).toBeTruthy();
    const sel = left![0];
    expect(sel).toContain('[data-rr-align="left"]');
    expect(sel).toContain('td:has(:is([data-testid="vehicle-cell"], [data-testid="vehicle-renter-cell"], [data-rr-vehicle]))');
    for (const n of [1, 2, 3]) expect(sel).toContain(`:nth-child(${n})`);
  });
  test("# and actions columns keep their own alignment", () => {
    const keep = all.find(([, b]) => /text-align:\s*revert-layer/.test(b));
    expect(keep).toBeTruthy();
    expect(keep![0]).toContain('[data-rr-align="keep"]');
    expect(keep![0]).toContain('[aria-label="Row Number" i]');
    expect(keep![0]).toContain('[aria-label="Actions" i]');
  });
  test("text-left / text-right inside a cell follow the cell", () => {
    expect(all.some(([s, b]) => s.includes(":is(.text-left, .text-right, .text-start, .text-end)") && /text-align:\s*inherit/.test(b))).toBe(true);
  });
  test("packed flex rows and pills center inside centered cells only", () => {
    const flex = all.filter(([, b]) => /justify-content:\s*center|align-items:\s*center/.test(b));
    expect(flex.length).toBe(2);
    for (const [s] of flex) {
      expect(s).toContain(":not(");
      expect(s).toContain("vehicle-cell");
    }
    expect(flex.some(([s]) => s.includes(".justify-between"))).toBe(true);
  });
  test("only horizontal alignment changes; the Dec 26 top alignment stays", () => {
    for (const [, b] of all) expect(b).not.toMatch(/vertical-align/);
    expect(css).toMatch(/table th,\s*table td \{\s*vertical-align: top;/);
  });
  test("every selector is valid: no :has() nested in :has()", () => {
    for (const [s] of all) expect(nestedHas(s)).toBe(false);
  });
  test("all rules are scoped to the back office", () => {
    for (const [s] of all) for (const part of s.split(/,\n/)) expect(part.trim().startsWith("html.admin-scale table")).toBe(true);
  });
  test("no runtime DOM rewriting", () => {
    expect(existsSync(new URL("../src/lib/admin-table-align.ts", import.meta.url))).toBe(false);
    const scale = readFileSync(new URL("../src/components/admin/AdminScale.tsx", import.meta.url), "utf8");
    expect(scale).not.toContain("MutationObserver");
    expect(scale).not.toContain("admin-table-align");
  });
});

describe("vehicle title column headers", () => {
  test("labels", () => {
    for (const l of ["Vehicle", "Vehicles", "Vehicle & Renter", "vehicle and renter", "Vehicle / Renter"]) expect(isVehicleTitleLabel(l)).toBe(true);
    for (const l of ["Year", "Vehicle Count", "Renter", "Driver", "Weekly Rate", "Type"]) expect(isVehicleTitleLabel(l)).toBe(false);
  });
  test("SortableColumnHeader marks only vehicle title headers left", () => {
    const head = (label: string) => renderToStaticMarkup(<table><thead><tr><SortableColumnHeader label={label} active={false} onClick={() => {}} /></tr></thead></table>);
    expect(head("Vehicle")).toContain('data-rr-align="left"');
    expect(head("Vehicle & Renter")).toContain('data-rr-align="left"');
    expect(head("Year")).not.toContain("data-rr-align");
    expect(head("Driver")).not.toContain("data-rr-align");
  });
  test("a caller can still override the mark", () => {
    const html = renderToStaticMarkup(<table><thead><tr><SortableColumnHeader label="Vehicle" data-rr-align="keep" active={false} onClick={() => {}} /></tr></thead></table>);
    expect(html).toContain('data-rr-align="keep"');
  });
  test("the shared vehicle cells keep the markers the CSS relies on", () => {
    const cell = readFileSync(new URL("../src/components/admin/VehicleCell.tsx", import.meta.url), "utf8");
    const renter = readFileSync(new URL("../src/components/admin/VehicleRenterCell.tsx", import.meta.url), "utf8");
    expect(cell).toContain('data-testid="vehicle-cell"');
    expect(renter).toContain('data-testid="vehicle-renter-cell"');
  });
});
