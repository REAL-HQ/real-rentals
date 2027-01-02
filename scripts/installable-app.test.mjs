// Installable app: manifest, icons and head tags (VIB-326). Run: node scripts/installable-app.test.mjs
import { readFileSync, existsSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

const m = JSON.parse(read("public/manifest.webmanifest").toString());
assert.equal(m.name, "Real Rentals");
assert.equal(m.short_name, "Real Rentals");
assert.equal(m.start_url, "/admin");
assert.equal(m.display, "standalone");
assert.match(m.theme_color, /^#[0-9A-F]{6}$/i);
assert.match(m.background_color, /^#[0-9A-F]{6}$/i);
const sizes = new Set();
for (const icon of m.icons) {
  const file = "public" + icon.src;
  assert.ok(existsSync(new URL(file, root)), file + " exists");
  const [w, h] = pngSize(read(file));
  assert.equal(icon.sizes, w + "x" + h, file + " size matches manifest");
  assert.equal(icon.type, "image/png");
  sizes.add(icon.sizes + ":" + icon.purpose);
}
for (const need of ["192x192:any", "512x512:any", "192x192:maskable", "512x512:maskable"]) assert.ok(sizes.has(need), need);
assert.deepEqual(pngSize(read("public/apple-touch-icon.png")), [180, 180]);

const head = read("src/routes/__root.tsx").toString();
for (const s of [
  '{ rel: "manifest", href: "/manifest.webmanifest" }',
  'rel: "apple-touch-icon"',
  '"apple-mobile-web-app-capable", content: "yes"',
  '"apple-mobile-web-app-title", content: "Real Rentals"',
  'name: "theme-color"',
]) assert.ok(head.includes(s), "root head has " + s);

// No page-caching service worker: admin data must never be stale.
assert.ok(!/serviceWorker\.register/.test(head), "no service worker registration in root");
const pub = readdirSync(new URL("public/", root));
assert.ok(!pub.some((f) => /^(sw|service-worker)\.js$/.test(f)), "no service worker file");
console.log("installable-app: ok");
