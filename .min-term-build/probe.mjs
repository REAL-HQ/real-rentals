
import * as D from "../.min-term-build/dates.mjs";
const cases = [["2026-10-11",4,"2026-11-08"],["2026-12-31",1,"2027-01-07"],["2028-02-29",1,"2028-03-07"]];
const bad = cases.filter(([s, w, want]) => D.minTermEndIso(s, w) !== want)
  .map(([s, w, want]) => `${s}+${w}w: ${D.minTermEndIso(s, w)} != ${want}`);
console.log(JSON.stringify({ bad }));
