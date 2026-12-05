// The public owner intake page lives at /owners. The old /partners route
// is gone (not redirected), and the /partner owner portal is unchanged.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const owners = readFileSync("src/routes/owners.tsx", "utf8");
const tree = readFileSync("src/routeTree.gen.ts", "utf8");

function visibleCopyHits(src: string): string[] {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, " ");
  const WORD = /(?<![\/\w.-])(partners?|partnering|partnership|JV|joint[\s-]+ventures?)(?![\w\-\/])/i;
  const hits: string[] = [];
  for (const m of text.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`|>([^<>]+)</g)) {
    let copy = m[1] ?? m[2] ?? m[3] ?? m[4];
    copy = copy.replace(/\{[^{}]*\}/g, " ");
    if (/;|=>|\(\s*\)/.test(copy)) continue;
    if (/^[\w\-./:${}?=&@#]*$/.test(copy.trim())) continue;
    if (!WORD.test(copy)) continue;
    hits.push(copy.trim().slice(0, 100));
  }
  return hits;
}

describe("owners intake route", () => {
  test("/owners renders the owner intake page", () => {
    expect(existsSync("src/routes/owners.tsx")).toBe(true);
    expect(owners).toContain('createFileRoute("/owners")');
    expect(owners).toContain("function Owners()");
    expect(owners).toContain('{ title: "Owner Program | REAL RENTALS" }');
    expect(owners).toContain(">Owner Program</div>");
    expect(owners).toContain("Tell Us About Your Vehicle");
    expect(owners).toContain("Enroll Your Vehicle");
    expect(owners).toContain("You Own The Car.");
    expect(owners).toContain('{ property: "og:url", content: "https://drivereal.com/owners" }');
    expect(owners).toContain('href: "https://drivereal.com/owners"');
    expect(owners).toContain('import { OWNER_FAQS } from "@/lib/owner-faq"');
    expect(owners).toContain("const FAQS = OWNER_FAQS;");
    expect(tree).toContain("from './routes/owners'");
    expect(tree).toMatch(/path: '\/owners'/);
  });

  test("/partners is not a route", () => {
    expect(existsSync("src/routes/partners.tsx")).toBe(false);
    expect(tree).not.toContain("from './routes/partners'");
    expect(tree).not.toMatch(/path: '\/partners'/);
    expect(tree).not.toMatch(/id: '\/partners'/);
    expect(tree).not.toMatch(/fullPath: '\/partners'/);
    expect(owners).not.toContain('createFileRoute("/partners")');
    // The singular owner portal (/owner) and its sign route stay in place.
    expect(existsSync("src/routes/owner.tsx")).toBe(true);
    expect(existsSync("src/routes/owner-sign.$token.tsx")).toBe(true);
    expect(tree).toContain("from './routes/owner'");
    expect(tree).toMatch(/path: '\/owner'/);
    // /partner stays only as a redirect to /owner.
    expect(readFileSync("src/routes/partner.tsx", "utf8")).toContain("href: `/owner${search}`");
    expect(tree).toContain("from './routes/owner-sign.$token'");
  });

  test("the owners page has no partner, JV, or joint venture wording", () => {
    expect(visibleCopyHits(owners)).toEqual([]);
    expect(/Partner Program/i.test(owners)).toBe(false);
  });

  test("internal links, sitemap, and the investors alias point at /owners", () => {
    const nav = readFileSync("src/components/site/Nav.tsx", "utf8");
    const footer = readFileSync("src/components/site/Footer.tsx", "utf8");
    const home = readFileSync("src/routes/index.tsx", "utf8");
    const sitemap = readFileSync("src/routes/sitemap[.]xml.ts", "utf8");
    const investors = readFileSync("src/routes/investors.tsx", "utf8");
    const portal = readFileSync("src/routes/owner.tsx", "utf8");
    expect(nav).toContain('{ to: "/owners", label: "Owners" }');
    expect(footer).toContain('to="/owners"');
    expect(footer).toContain("Become An Owner");
    expect(footer).not.toContain("How It Works");
    expect(footer).not.toContain("Owner FAQ");
    expect(footer).not.toContain("Fleet Owners");
    expect(footer).not.toContain("Rideshare-Ready Vehicles");
    expect(footer).not.toContain(">Contact<");
    expect(footer).toContain("Privacy Policy");
    expect(footer).toContain("Tampa, Florida");
    expect(home).toContain('to="/owners"');
    expect(sitemap).toContain('{ path: "/owners", changefreq: "monthly", priority: "0.6" }');
    expect(sitemap).not.toContain('{ path: "/partners"');
    expect(investors).toContain('throw redirect({ to: "/owners" })');
    expect(portal).toContain('href="/owners"');
    expect(portal).toContain('createFileRoute("/owner")');
  });
});
