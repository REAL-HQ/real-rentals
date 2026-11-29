/**
 * The /apply contact step help footer is two lines: the question, then
 * "Call:" plus the existing phone link. "deposits" is not mentioned, and
 * the same sentence does not appear on later apply steps.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const apply = readFileSync("src/routes/apply.tsx", "utf8");
const contact = apply.slice(apply.indexOf("function ContactStep("), apply.indexOf("function In("));
assert.ok(contact.length > 0, "ContactStep not found");

const footerStart = contact.indexOf("Need Help Applying?");
assert.ok(footerStart > 0, "the contact step has the Need Help Applying footer");
const footer = contact.slice(contact.lastIndexOf("<div", footerStart), contact.indexOf("</div>", footerStart) + 6);

assert.match(
  footer,
  /Need Help Applying\?[\s\S]*Questions about availability, pricing, or your application\?/,
  "line 1 is Need Help Applying? plus the updated question",
);
assert.match(footer, /<br \/>/, "Call sits on the next line");
assert.match(
  footer,
  /<br \/>\s*Call:\s*\{\s*" "\s*\}\s*\n\s*<PhoneLink placement="application_help"/,
  "line 2 is Call: plus the existing application_help PhoneLink",
);
assert.match(footer, /<PhoneLink placement="application_help"[\s\S]*\/>\./, "the phone link still ends with a period");
assert.doesNotMatch(footer, /deposit/i, "the footer does not mention deposits");
assert.doesNotMatch(footer, /\u2014|\u2013/, "no em dashes or en dashes");

// The same help sentence lives only in ContactStep, not later apply steps.
const wizard = readFileSync("src/components/site/ApplicationWizard.tsx", "utf8");
assert.doesNotMatch(
  wizard,
  /Questions about availability, pricing/,
  "later apply steps do not repeat this help sentence",
);
assert.doesNotMatch(apply.replace(contact, ""), /Questions about availability, pricing/, "apply.tsx has this footer only in ContactStep");

console.log("PASS the /apply help footer is two lines, without deposits, and only on the contact step");
