/**
 * public/robots.txt privacy boundaries for named search and AI crawlers.
 *
 * RFC 9309: a specific User-agent group overrides User-agent: * for that
 * crawler. Every named block must therefore repeat the same private-route
 * exclusions as the wildcard fallback, or a named bot would inherit a more
 * open policy than *.
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const ROBOTS = "public/robots.txt";
const SITEMAP = "Sitemap: https://drivereal.com/sitemap.xml";

const NAMED_AGENTS = [
  "Googlebot",
  "Bingbot",
  "Twitterbot",
  "facebookexternalhit",
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "PerplexityBot",
  "ClaudeBot",
  "Google-Extended",
  "Applebot",
  "Applebot-Extended",
];

/** The nine AI/search bots the privacy test must see named explicitly. */
const REQUIRED_AI_SEARCH_BOTS = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "PerplexityBot",
  "ClaudeBot",
  "Bingbot",
  "Google-Extended",
  "Applebot",
  "Applebot-Extended",
];

const PRIVATE_DISALLOWS = [
  "/admin",
  "/portal",
  "/owner$",
  "/partner",
  "/thank-you",
  "/card/",
];

const src = readFileSync(ROBOTS, "utf8");
const lines = src.replace(/\r\n/g, "\n").split("\n");

function parseGroups(textLines) {
  const groups = [];
  let current = null;
  for (const raw of textLines) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const ua = line.match(/^User-agent:\s*(.+)$/i);
    if (ua) {
      if (!current || current.rulesStarted) {
        current = { agents: [], rules: [], rulesStarted: false };
        groups.push(current);
      }
      current.agents.push(ua[1].trim());
      continue;
    }
    if (/^Sitemap:/i.test(line)) continue;
    if (!current) continue;
    current.rulesStarted = true;
    current.rules.push(line);
  }
  return groups;
}

const groups = parseGroups(lines);
assert.ok(groups.length > 0, "robots.txt must contain User-agent groups");

const byAgent = new Map();
for (const group of groups) {
  assert.equal(
    group.agents.length,
    1,
    `each User-agent block must name one crawler, got: ${group.agents.join(", ")}`,
  );
  const agent = group.agents[0];
  assert.equal(byAgent.has(agent), false, `duplicate User-agent block: ${agent}`);
  byAgent.set(agent, group);
}

for (const bot of REQUIRED_AI_SEARCH_BOTS) {
  assert.ok(byAgent.has(bot), `${bot} must have an explicit User-agent block`);
}

for (const agent of [...NAMED_AGENTS, "*"]) {
  assert.ok(byAgent.has(agent), `missing User-agent block: ${agent}`);
}

assert.equal(
  groups.at(-1)?.agents[0],
  "*",
  "User-agent: * must be the wildcard fallback at the end",
);

for (const group of groups) {
  const agent = group.agents[0];
  const rules = group.rules;
  assert.equal(rules[0], "Allow: /", `${agent} must Allow: / immediately after User-agent`);
  assert.deepEqual(
    rules.slice(1),
    PRIVATE_DISALLOWS.map((path) => `Disallow: ${path}`),
    `${agent} must keep the same private-route Disallow lines as User-agent: *`,
  );
  for (const path of PRIVATE_DISALLOWS) {
    assert.ok(
      rules.includes(`Disallow: ${path}`),
      `${agent} must Disallow: ${path}`,
    );
  }
}

const sitemapLines = lines.map((l) => l.trim()).filter((l) => /^Sitemap:/i.test(l));
assert.deepEqual(sitemapLines, [SITEMAP], "Sitemap must be the drivereal.com sitemap");
assert.equal(lines.filter((l) => l.trim()).at(-1), SITEMAP, "Sitemap must be at the bottom");

console.log(
  `robots-txt ok: ${groups.length} User-agent blocks, ${REQUIRED_AI_SEARCH_BOTS.length} AI/search bots named, private routes disallowed`,
);
