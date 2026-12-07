var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/lib/roles.ts
function tierAllows(have, need) {
  if (!have) return false;
  return TIER_RANK[have] >= TIER_RANK[need];
}
var TIER_RANK, TIER_BY_ROLE, TIER_LABELS, TIER_SUMMARY;
var init_roles = __esm({
  "src/lib/roles.ts"() {
    "use strict";
    TIER_RANK = {
      coordinator: 1,
      manager: 2,
      owner: 3
    };
    TIER_BY_ROLE = {
      admin: "owner",
      team: "manager",
      coordinator: "coordinator"
    };
    TIER_LABELS = {
      owner: "Admin",
      manager: "Manager",
      coordinator: "Coordinator"
    };
    TIER_SUMMARY = {
      owner: "Full access, including team management, settings and money.",
      manager: "Everything operational, including rent, deposits, charges and expenses. Cannot manage the team.",
      coordinator: "Applicants, drivers, vehicles, inspections and documents. Cannot see or touch money."
    };
  }
});

// .bookings-actions-build/stub/supabase.js
var supabase_exports = {};
__export(supabase_exports, {
  default: () => supabase_default,
  supabase: () => supabase,
  supabaseAdmin: () => supabaseAdmin
});
function likeRx(pattern) {
  return new RegExp(
    `^${String(pattern).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*").replace(/_/g, ".")}$`,
    "i"
  );
}
function matchOr(row, expr) {
  return String(expr).split(",").some((clause) => {
    const [field, op, ...rest] = clause.split(".");
    const want = rest.join(".");
    const v = row[field];
    if (op === "is") return want === "null" ? v == null : v === want;
    if (op === "eq") return want === "" ? v === "" : String(v) === want;
    if (op === "ilike") return v != null && likeRx(want).test(String(v));
    return false;
  });
}
var S, rows, clone, uuid, Query, table, supabaseAdmin, supabase, supabase_default;
var init_supabase = __esm({
  ".bookings-actions-build/stub/supabase.js"() {
    "use strict";
    S = globalThis.__fakeSb ??= { tables: {}, files: {}, log: [], defaults: {} };
    rows = (t) => S.tables[t] ??= [];
    clone = (r) => JSON.parse(JSON.stringify(r));
    uuid = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : r & 3 | 8).toString(16);
    });
    Query = class {
      constructor(table2, kind, payload, opts = {}) {
        this.table = table2;
        this.kind = kind;
        this.payload = payload;
        this.filters = [];
        this.orders = [];
        this.limitN = null;
        this.rangeFrom = null;
        this.rangeTo = null;
        this.total = null;
        this.count = opts.count ?? null;
        this.head = opts.head ?? false;
      }
      // PostgREST lets a filter address inside a json column: value->>version.
      // The compare-and-swap that enforces the photo-reading limit depends on it,
      // so the fake has to understand it too or the test proves nothing.
      eq(f, v) {
        const [col, key] = String(f).split("->>");
        this.filters.push((r) => String(key ? (r[col] ?? {})[key] : r[f]) === String(v));
        return this;
      }
      neq(f, v) {
        this.filters.push((r) => String(r[f]) !== String(v));
        return this;
      }
      /**
       * ilike is a case-insensitive LIKE, not a case-insensitive equals: % and _
       * are wildcards. The duplicate-plate check hands a plate straight to it, so
       * a fake that compared strings would hide the reason a plate's characters
       * are validated at all — a plate of "%" matches every car in the fleet.
       */
      ilike(f, pat) {
        const rx = likeRx(pat);
        this.filters.push((r) => r[f] != null && rx.test(String(r[f])));
        return this;
      }
      // PostgREST cannot parse `col=in.()` — it is a syntax error, not a filter
      // that matches nothing. Pretending otherwise hid the callers that must
      // check for an empty candidate list before they ask.
      in(f, vs) {
        if (!vs?.length) throw new Error(`PostgREST: empty in() list for ${f}`);
        this.filters.push((r) => vs.map(String).includes(String(r[f])));
        return this;
      }
      // `.not("id", "in", "(a,b)")` is how PostgREST excludes a list. The value
      // keeps the parentheses the real client sends.
      not(f, op, v) {
        if (op === "in") {
          const vs = String(v).replace(/^\(/, "").replace(/\)$/, "").split(",").map((s2) => s2.trim()).filter(Boolean);
          this.filters.push((r) => !vs.includes(String(r[f])));
          return this;
        }
        if (op === "is") {
          this.filters.push((r) => v === null ? r[f] != null : r[f] !== v);
          return this;
        }
        throw new Error(`fake supabase .not(${f}, ${op}) is not implemented`);
      }
      is(f, v) {
        this.filters.push((r) => v === null ? r[f] == null : r[f] === v);
        return this;
      }
      or(expr) {
        (this.ors ??= []).push(expr);
        this.filters.push((r) => matchOr(r, expr));
        return this;
      }
      gte(f, v) {
        this.filters.push((r) => String(r[f]) >= String(v));
        return this;
      }
      lte(f, v) {
        this.filters.push((r) => String(r[f]) <= String(v));
        return this;
      }
      order(f, o = {}) {
        this.orders.push([f, o.ascending !== false]);
        return this;
      }
      limit(n3) {
        this.limitN = n3;
        return this;
      }
      /**
       * One page, PostgREST's inclusive from–to. `count: "exact"` still reports
       * the TOTAL that matched, not the size of the page — a fake that counted
       * the slice would make a paginated list claim one page was the whole fleet.
       */
      range(from, to) {
        this.rangeFrom = from;
        this.rangeTo = to;
        return this;
      }
      select(cols, opts = {}) {
        this.selected = true;
        this.cols = cols ?? "*";
        if (opts.count) this.count = opts.count;
        if (opts.head) this.head = true;
        return this;
      }
      _matching() {
        let out = rows(this.table).filter((r) => this.filters.every((f) => f(r)));
        for (const [f, asc] of [...this.orders].reverse()) {
          out = out.slice().sort((a, b) => {
            const x = a[f] ?? "", y = b[f] ?? "";
            return x === y ? 0 : (x < y ? -1 : 1) * (asc ? 1 : -1);
          });
        }
        this.total = out.length;
        if (this.limitN != null) out = out.slice(0, this.limitN);
        if (this.rangeFrom != null) out = out.slice(this.rangeFrom, (this.rangeTo ?? out.length) + 1);
        return out;
      }
      _run() {
        const t = this.table;
        if (this.kind === "select") {
          if (S.failSelect === t) return { data: null, error: { message: `select ${t} refused` }, count: null };
          const m = this._matching();
          return { data: this.head ? null : m.map(clone), error: null, count: this.total ?? m.length };
        }
        if (this.kind === "insert") {
          if (S.failInsert === t) return { data: null, error: { message: `insert into ${t} refused` } };
          const list = Array.isArray(this.payload) ? this.payload : [this.payload];
          const made = list.map((p) => {
            const r = { id: p.id ?? uuid(), created_at: (/* @__PURE__ */ new Date()).toISOString(), ...S.defaults?.[t] ?? {}, ...p };
            rows(t).push(r);
            S.log.push({ op: "insert", table: t, row: clone(r) });
            return clone(r);
          });
          return { data: Array.isArray(this.payload) ? made : made[0], error: null };
        }
        if (this.kind === "upsert") {
          const p = this.payload;
          const i = rows(t).findIndex((r) => r.key === p.key || r.id === p.id);
          if (i >= 0) rows(t)[i] = { ...rows(t)[i], ...p };
          else rows(t).push({ id: p.id ?? uuid(), ...p });
          S.log.push({ op: "upsert", table: t, row: clone(p) });
          return { data: clone(p), error: null };
        }
        if (this.kind === "update") {
          const refused = this._returningRefused();
          if (refused) return refused;
          const m = this._matching();
          const intercepted = S.interceptUpdate?.({ table: t, patch: clone(this.payload), rows: m.map(clone) });
          if (intercepted) return intercepted;
          for (const r of m) {
            Object.assign(r, this.payload);
            S.log.push({ op: "update", table: t, row: clone(r), patch: clone(this.payload) });
          }
          return { data: this._returning(m), error: null };
        }
        if (this.kind === "delete") {
          const refused = this._returningRefused();
          if (refused) return refused;
          const m = this._matching();
          S.tables[t] = rows(t).filter((r) => !m.includes(r));
          for (const r of m) S.log.push({ op: "delete", table: t, row: clone(r) });
          return { data: this._returning(m), error: null };
        }
        return { data: null, error: null };
      }
      /** Columns an or() expression filters on: `a.is.null,and(b.gte.1,c.lt.2)` -> a, b, c. */
      _orColumns() {
        const cols = /* @__PURE__ */ new Set();
        for (const expr of this.ors ?? []) {
          for (const m of String(expr).matchAll(/(?:^|[,(])([A-Za-z_][A-Za-z0-9_]*)\.(?:not\.)?(?:eq|neq|gt|gte|lt|lte|like|ilike|is|in|isdistinct|cs|cd|ov|fts)\./g)) cols.add(m[1]);
        }
        return cols;
      }
      /** PostgREST 12: a returning mutation whose select omits an or() column fails before writing. */
      _returningRefused() {
        if (!this.selected || !this.ors?.length) return null;
        const sel = String(this.cols).split(",").map((c) => c.trim());
        if (sel.includes("*")) return null;
        for (const c of this._orColumns()) {
          if (!sel.includes(c)) return { data: null, error: { code: "42703", message: `column ${this.table}.${c} does not exist` } };
        }
        return null;
      }
      /** PostgREST 12: the or() is applied again to the rows as they are AFTER the write. */
      _returning(m) {
        const out = this.ors?.length ? m.filter((r) => this.ors.every((e) => matchOr(r, e))) : m;
        return out.map(clone);
      }
      /**
       * A test can hold every read of one table until it chooses to release them.
       * Without this, "concurrent" callers in a single-threaded runtime simply
       * take turns, each seeing the previous one's write — so a compare-and-swap
       * test passes just as well with the compare removed. S.gate makes the race
       * real: everyone reads the same stale row, then they all try to write.
       */
      async _gate() {
        if (S.gateTable === this.table && S.gate) await S.gate;
      }
      async single() {
        await this._gate();
        const r = this._run();
        const d = Array.isArray(r.data) ? r.data[0] : r.data;
        return { data: d ?? null, error: r.error ?? (d ? null : { message: "no rows" }), count: r.count };
      }
      async maybeSingle() {
        await this._gate();
        const r = this._run();
        const d = Array.isArray(r.data) ? r.data[0] : r.data;
        return { data: d ?? null, error: r.error ?? null, count: r.count };
      }
      then(res, rej) {
        return this._gate().then(() => this._run()).then(res, rej);
      }
    };
    table = (name) => {
      S.reads = (S.reads ?? 0) + 1;
      return {
        select: (cols, opts = {}) => new Query(name, "select", null, opts).select(cols, opts),
        insert: (p) => new Query(name, "insert", p),
        update: (p) => new Query(name, "update", p),
        upsert: (p) => new Query(name, "upsert", p),
        delete: () => new Query(name, "delete", null)
      };
    };
    supabaseAdmin = {
      from: table,
      /**
       * Database functions, recorded rather than executed.
       *
       * The point of a test calling one is not to run PL/pgSQL — it is to prove
       * which transaction a path reached, how many times, and with what. A caller
       * that never gets here (because authorization refused it first) leaves no
       * entry, which is what "fails closed" looks like from the outside.
       *
       * Set S.rpcResults[name] to decide what it answers.
       */
      rpc: async (name, args) => {
        (S.rpcs ??= []).push({ name, args });
        const r = S.rpcResults?.[name];
        if (typeof r === "function") return r(args);
        return r ?? { data: null, error: null };
      },
      storage: {
        from: (bucket) => ({
          download: async (path) => {
            const key = `${bucket}/${path}`;
            const bytes = S.files[key];
            if (!bytes) return { data: null, error: { message: "not found" } };
            return {
              data: { arrayBuffer: async () => Uint8Array.from(bytes).buffer, type: S.mime?.[key] ?? "image/jpeg" },
              error: null
            };
          },
          // A signed URL is how private evidence reaches a staff screen. The fake
          // hands back a recognisable stand-in so a test can tell "signed" from
          // "served straight out of a public bucket", which is the real risk.
          // A signed UPLOAD url is scoped to one path. Returning the path back is
          // what lets a test prove the server pinned it to one vehicle's folder
          // instead of handing out the bucket.
          createSignedUploadUrl: async (path) => ({
            data: { path, token: `upload-token:${bucket}/${path}` },
            error: null
          }),
          createSignedUrl: async (path, seconds) => ({
            data: { signedUrl: `signed://${bucket}/${path}?exp=${seconds}` },
            error: null
          }),
          remove: async (paths) => {
            for (const p of paths) delete S.files[`${bucket}/${p}`];
            return { data: null, error: null };
          },
          upload: async (path, body) => {
            S.files[`${bucket}/${path}`] = [...body ?? []];
            return { data: { path }, error: null };
          }
        })
      }
    };
    supabase = supabaseAdmin;
    supabase_default = supabaseAdmin;
  }
});

// src/lib/roles.server.ts
var roles_server_exports = {};
__export(roles_server_exports, {
  TIER_LABELS: () => TIER_LABELS,
  TIER_SUMMARY: () => TIER_SUMMARY,
  getActor: () => getActor,
  requireManager: () => requireManager,
  requireOwner: () => requireOwner,
  requireStaff: () => requireStaff,
  requireTier: () => requireTier
});
async function getActor(userId) {
  const { supabaseAdmin: supabaseAdmin2 } = await Promise.resolve().then(() => (init_supabase(), supabase_exports));
  const { data: rows2 } = await supabaseAdmin2.from("user_roles").select("role").eq("user_id", userId);
  const roles = (rows2 ?? []).map((r) => String(r.role));
  const role = roles.find((r) => r === "admin") ?? roles.find((r) => r === "team") ?? roles.find((r) => r === "coordinator");
  if (!role) return null;
  let email = null;
  try {
    const { data } = await supabaseAdmin2.auth.admin.getUserById(userId);
    email = data?.user?.email ?? null;
  } catch {
  }
  return { userId, email, role, tier: TIER_BY_ROLE[role] };
}
async function requireTier(userId, minimum) {
  const actor = await getActor(userId);
  if (!actor) throw new Error("Forbidden");
  if (TIER_RANK[actor.tier] < TIER_RANK[minimum]) throw new Error("Forbidden");
  return actor;
}
var requireStaff, requireManager, requireOwner;
var init_roles_server = __esm({
  "src/lib/roles.server.ts"() {
    "use strict";
    init_roles();
    requireStaff = (userId) => requireTier(userId, "coordinator");
    requireManager = (userId) => requireTier(userId, "manager");
    requireOwner = (userId) => requireTier(userId, "owner");
  }
});

// src/lib/rent-reminders.ts
function easternParts(now) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    hourCycle: "h23"
  });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
function easternDateOf(unixSeconds) {
  return easternParts(new Date(unixSeconds * 1e3)).date;
}
var STAGE_SWITCH, RENT_REMINDER_SWITCHES, STOP, DEFAULT_TEMPLATES;
var init_rent_reminders = __esm({
  "src/lib/rent-reminders.ts"() {
    "use strict";
    STAGE_SWITCH = {
      due_tomorrow: "rent_reminder_due_tomorrow",
      due_today: "rent_reminder_due_today",
      overdue: "rent_reminder_overdue",
      daily: "rent_reminder_daily"
    };
    RENT_REMINDER_SWITCHES = Object.values(STAGE_SWITCH);
    STOP = " Reply STOP to opt out.";
    DEFAULT_TEMPLATES = {
      stripe: {
        due_tomorrow: {
          sms: "Hi {{first_name}}, REAL RENTALS here with a friendly heads up! Your weekly rental payment of {{amount}} is due tomorrow ({{due_date}}). Keep up the great work!" + STOP,
          subject: "Your Weekly Rental Payment Is Tomorrow",
          email: "Hi {{first_name}}, a friendly heads up: your weekly rental payment of {{amount}} is due tomorrow, {{due_date}}. Keep up the great work!"
        },
        due_today: {
          sms: "Hi {{first_name}}, this is REAL RENTALS. Your weekly payment of {{amount}} did not go through. Pay this week's invoice here: {{link}}" + STOP,
          subject: "Your Weekly Rental Payment Is Due Today",
          email: "Hi {{first_name}}, your weekly payment of {{amount}} did not go through. Please pay this week's invoice using the button below. You can use a different card on that page."
        },
        overdue: {
          sms: "Hi {{first_name}}, REAL RENTALS here. Uh oh, your weekly payment of {{amount}} due {{due_date}} didn't go through. No stress, you can pay this week's invoice here: {{link}}{{other_invoices_line}}{{late_fee_line}} Please use only this link so you're not charged twice." + STOP,
          subject: "Your Weekly Payment Is Past Due",
          email: "Hi {{first_name}}, your weekly payment of {{amount}} due {{due_date}} did not go through. Please pay this week's invoice using the button below (you can use a different card on that page).{{other_invoices_line}}{{late_fee_line}} Please use only this button so you are not charged twice."
        },
        daily: {
          sms: "Hi {{first_name}}, REAL RENTALS here, just checking in! Your weekly payment of {{amount}} is {{days_late}} day(s) late. Let's get you caught up. Pay this week's {{amount}} invoice here: {{link}}{{other_invoices_line}}{{late_fee_line}}" + STOP,
          subject: "Your {{amount}} Weekly Invoice Is Still Open",
          email: "Hi {{first_name}}, your weekly payment of {{amount}} is {{days_late}} day(s) late. Please pay this week's {{amount}} invoice using the button below.{{other_invoices_line}}{{late_fee_line}}"
        }
      },
      manual: {
        due_tomorrow: {
          sms: "Hi {{first_name}}, REAL RENTALS here with a friendly heads up! Your weekly rent of {{amount}} is due tomorrow ({{due_date}}). {{payment_instructions}}" + STOP,
          subject: "Your Weekly Rent Is Due Tomorrow",
          email: "Hi {{first_name}}, your weekly rent of {{amount}} is due tomorrow, {{due_date}}. {{payment_instructions}}"
        },
        due_today: {
          sms: "Hi {{first_name}}, happy rent day from REAL RENTALS! Your rent of {{amount}} is due today. {{payment_instructions}}" + STOP,
          subject: "Your Weekly Rent Is Due Today",
          email: "Hi {{first_name}}, your weekly rent of {{amount}} is due today, {{due_date}}. {{payment_instructions}}"
        },
        overdue: {
          sms: "Hi {{first_name}}, REAL RENTALS here. Uh oh, looks like your weekly rent of {{amount}} due {{due_date}} hasn't been paid yet.{{late_fee_line}} {{payment_instructions}}" + STOP,
          subject: "Your Weekly Rent Is Past Due",
          email: "Hi {{first_name}}, your weekly rent of {{amount}} due {{due_date}} has not been paid.{{late_fee_line}} {{payment_instructions}}"
        },
        daily: {
          sms: "Hi {{first_name}}, REAL RENTALS here, just checking in! Your rent is {{days_late}} day(s) late and you owe {{balance}}. Let's get you caught up.{{late_fee_line}} {{payment_instructions}}" + STOP,
          subject: "Your Outstanding Balance Is {{balance}}",
          email: "Hi {{first_name}}, your rent is {{days_late}} day(s) late. Your balance is {{balance}}.{{late_fee_line}} {{payment_instructions}}"
        }
      },
      manualInstructions: "Reply to this message and we will send you how to pay."
    };
  }
});

// src/lib/autopay-status.ts
var autopay_status_exports = {};
__export(autopay_status_exports, {
  autopayActiveFromSubscription: () => autopayActiveFromSubscription,
  autopayDetailLabel: () => autopayDetailLabel,
  autopayNextCharge: () => autopayNextCharge,
  autopayRowLabel: () => autopayRowLabel,
  formatChargeDate: () => formatChargeDate,
  formatChargeDateShort: () => formatChargeDateShort,
  isAutopayOn: () => isAutopayOn,
  nextChargeOnFromSubscription: () => nextChargeOnFromSubscription
});
function day(v) {
  if (!v) return null;
  const d = String(v).slice(0, 10);
  return ISO_DAY.test(d) ? d : null;
}
function addDays(ymd, n3) {
  const d = /* @__PURE__ */ new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n3);
  return d.toISOString().slice(0, 10);
}
function isAutopayOn(r) {
  return Boolean(r?.autopayActive && r?.stripeSubscriptionId);
}
function autopayNextCharge(input) {
  if (!input.autopay) return null;
  const today = day(input.today);
  if (!today) return null;
  const stored = day(input.storedNextChargeOn);
  if (stored && stored >= today) return stored;
  const next = day(input.nextRentDue);
  const upcoming = day(input.upcomingDate);
  let date;
  if (input.cadence === "daily") {
    date = next && next > today ? next : upcoming ?? addDays(today, 1);
    const ends = day(input.dailyEndsOn);
    if (ends && date > ends) return null;
  } else {
    date = next && next >= today ? next : upcoming && upcoming >= today ? upcoming : null;
  }
  return date;
}
function formatChargeDate(value) {
  const d = day(value);
  if (!d) return "Not Set";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
}
function formatChargeDateShort(value) {
  const d = day(value);
  if (!d) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
}
function autopayRowLabel(autopay, nextCharge) {
  if (!autopay) return null;
  const short = formatChargeDateShort(nextCharge);
  return short ? `Autopay On \xB7 ${short}` : "Autopay On";
}
function autopayDetailLabel(input) {
  if (!input.autopay) return "Autopay Off";
  const date = formatChargeDate(input.nextCharge);
  if (input.dailyRate != null && Number(input.dailyRate) > 0) return `Autopay On \xB7 Next Charge ${date} \xB7 ${usd(Number(input.dailyRate))}/Day`;
  const rate = input.weeklyRate == null || !Number.isFinite(Number(input.weeklyRate)) ? "" : ` \xB7 ${usd(Number(input.weeklyRate))}`;
  return `Autopay On \xB7 Next Charge ${date}${rate}`;
}
function autopayActiveFromSubscription(sub) {
  if (!sub) return false;
  const status3 = String(sub.status ?? "");
  if (status3 === "canceled" || status3 === "incomplete_expired" || status3 === "paused") return false;
  if (sub.pause_collection) return false;
  if (status3 === "active" || status3 === "trialing" || status3 === "past_due") return true;
  if (status3 === "unpaid") return sub.collection_method === "charge_automatically";
  return false;
}
function nextChargeOnFromSubscription(sub) {
  if (!sub) return null;
  const status3 = String(sub.status ?? "");
  if (!["trialing", "active", "past_due"].includes(status3)) return null;
  if (sub.cancel_at_period_end || sub.pause_collection) return null;
  const at = status3 === "trialing" && sub.trial_end ? sub.trial_end : sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;
  return typeof at === "number" && at > 0 ? easternDateOf(at) : null;
}
var ISO_DAY, usd;
var init_autopay_status = __esm({
  "src/lib/autopay-status.ts"() {
    "use strict";
    init_rent_reminders();
    ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
    usd = (v) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }
});

// src/lib/reservation-fee.ts
var RESERVATION_FEE_REASON, RESERVATION_FEE_CHECKOUT_TTL_MS, RESERVATION_FEE_BENEFITS, RESERVATION_FEE_CHECKOUT_DESCRIPTION;
var init_reservation_fee = __esm({
  "src/lib/reservation-fee.ts"() {
    "use strict";
    RESERVATION_FEE_REASON = "reservation_fee";
    RESERVATION_FEE_CHECKOUT_TTL_MS = 23 * 3600 * 1e3;
    RESERVATION_FEE_BENEFITS = [
      "Car For Gig Work",
      "Any Gig Platform",
      "Insurance Included",
      "Unlimited Miles",
      "Maintenance Included",
      "Repair Swaps"
    ];
    RESERVATION_FEE_CHECKOUT_DESCRIPTION = RESERVATION_FEE_BENEFITS.join(" \xB7 ");
  }
});

// src/lib/payment-category.ts
function text(v) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}
function isReservationRow(row) {
  const type = text(row.type);
  if (type === "reservation") return true;
  if (type && type !== "fee") return false;
  return text(row.reason) === RESERVATION_FEE_REASON || text(row.notes).startsWith(`${RESERVATION_FEE_REASON}:`);
}
function paymentCategory(row) {
  if (isReservationRow(row)) return "reservation";
  const type = text(row.type) || "rent";
  return PAYMENT_CATEGORIES.includes(type) ? type : "other";
}
function isRentRow(row) {
  return paymentCategory(row) === "rent";
}
var PAYMENT_CATEGORIES;
var init_payment_category = __esm({
  "src/lib/payment-category.ts"() {
    "use strict";
    init_reservation_fee();
    PAYMENT_CATEGORIES = ["reservation", "rent", "deposit", "late_fee", "toll", "damage", "fee", "other"];
  }
});

// src/lib/rent-standing.ts
var rent_standing_exports = {};
__export(rent_standing_exports, {
  COVER_EARLY_DAYS: () => COVER_EARLY_DAYS,
  COVER_LATE_DAYS: () => COVER_LATE_DAYS,
  DAILY_RENT_PLANS_KEY: () => DAILY_RENT_PLANS_KEY,
  UNPAID_RENT_STATUSES: () => UNPAID_RENT_STATUSES,
  activeDailyPlan: () => activeDailyPlan,
  addDaysISO: () => addDaysISO,
  coveringPaymentDate: () => coveringPaymentDate,
  dailyRateLabel: () => dailyRateLabel,
  day: () => day2,
  daysBetween: () => daysBetween,
  explicitDailyDates: () => explicitDailyDates,
  isDailyPlanCharge: () => isDailyPlanCharge,
  isDailyPlanRentRow: () => isDailyPlanRentRow,
  isOpenRent: () => isOpenRent,
  isPaidRent: () => isPaidRent,
  isRentRowCovered: () => isRentRowCovered,
  onlyLateFeesLeft: () => onlyLateFeesLeft,
  paidForOpenRent: () => paidForOpenRent,
  paidTowardDailyDay: () => paidTowardDailyDay,
  paidTowardWeek: () => paidTowardWeek,
  readDailyPlan: () => readDailyPlan,
  readDailyPlans: () => readDailyPlans,
  rentRowStillOwed: () => rentRowStillOwed,
  rentStanding: () => rentStanding
});
function day2(value) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  return m ? m[1] : null;
}
function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);
}
function addDaysISO(date, days) {
  const d = /* @__PURE__ */ new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function status(p) {
  return String(p.status ?? "").trim().toLowerCase();
}
function isPaidRent(p) {
  return isRentRow(p) && status(p) === "paid";
}
function isOpenRent(p) {
  return isRentRow(p) && UNPAID_RENT_STATUSES.has(status(p)) && !EXCLUDED.has(status(p));
}
function paidTowardWeek(due, payments, opts) {
  const plan = opts?.dailyPlan ?? null;
  const planEnd = plan?.endsOn ?? null;
  let total = 0;
  for (const p of payments) {
    if (!isPaidRent(p)) continue;
    if (n(p.amount) <= 4e-3) continue;
    const d = day2(p.dueDate) ?? day2(p.paidDate);
    if (!d) continue;
    if (plan && planEnd && due > planEnd && d >= plan.startsOn && d <= planEnd) continue;
    const off = daysBetween(due, d);
    if (off >= -COVER_EARLY_DAYS && off <= COVER_LATE_DAYS) total += n(p.amount);
  }
  return r2(total);
}
function uniqueDays(values) {
  const out = [];
  for (const value of values) {
    const d = day2(value);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}
function explicitDailyDates(p) {
  if (p.allocatedDates && p.allocatedDates.length) {
    const days2 = uniqueDays(p.allocatedDates);
    return days2.length ? days2 : null;
  }
  const notes = typeof p.notes === "string" ? p.notes : "";
  const m = /(?:allocated[_ ]days|for days)\s*:\s*(\d{4}-\d{2}-\d{2}(?:[\s,;]+\d{4}-\d{2}-\d{2})*)/i.exec(notes);
  if (!m) return null;
  const days = uniqueDays(m[1].split(/[\s,;]+/));
  return days.length ? days : null;
}
function planContains(plan, due) {
  if (due < plan.startsOn) return false;
  if (plan.endsOn && due > plan.endsOn) return false;
  return true;
}
function isDailyPlanRentRow(row, plan) {
  if (!plan || !isDailyPlanCharge(row, plan)) return false;
  const due = day2(row.dueDate);
  return !!due && planContains(plan, due);
}
function sliceOntoDay(dates, amount, rate, target) {
  let left = amount;
  for (let i = 0; i < dates.length; i++) {
    if (left <= 4e-3) return 0;
    const take = i === dates.length - 1 ? left : Math.min(left, rate);
    if (dates[i] === target) return r2(Math.max(0, take));
    left = r2(left - take);
  }
  return 0;
}
function paidTowardDailyDay(due, payments, plan) {
  let total = 0;
  for (const p of payments) {
    if (!isPaidRent(p) || n(p.amount) <= 4e-3) continue;
    const explicit = explicitDailyDates(p);
    if (explicit) {
      total += sliceOntoDay(explicit, n(p.amount), plan.dailyRate, due);
      continue;
    }
    const d = day2(p.dueDate) ?? day2(p.paidDate);
    if (!d) continue;
    if (isDailyPlanCharge(p, plan)) {
      const count = Math.max(1, Math.round(n(p.amount) / plan.dailyRate));
      const dates = Array.from({ length: count }, (_, i) => addDaysISO(d, i));
      total += sliceOntoDay(dates, n(p.amount), plan.dailyRate, due);
      continue;
    }
    if (d === due) total += n(p.amount);
  }
  return r2(total);
}
function paidForOpenRent(row, payments, opts) {
  const due = day2(row.dueDate);
  if (!due) return 0;
  const plan = opts?.dailyPlan ?? null;
  if (plan && isDailyPlanRentRow(row, plan)) return paidTowardDailyDay(due, payments, plan);
  return paidTowardWeek(due, payments, opts);
}
function onlyLateFeesLeft(row) {
  if (row.balanceDue == null || row.balanceDue === "" || row.lateFees == null || row.lateFees === "") return false;
  const bal = n(row.balanceDue), fees = n(row.lateFees);
  return fees > 0 && bal > 0 && bal <= fees + 5e-3;
}
function isRentRowCovered(row, payments, opts) {
  const due = day2(row.dueDate);
  if (!due || !isOpenRent(row)) return false;
  if (onlyLateFeesLeft(row)) return true;
  const owed = n(row.amount);
  return owed > 0 && paidForOpenRent(row, payments, opts) + 5e-3 >= owed;
}
function coveringPaymentDate(row, payments, opts) {
  const due = day2(row.dueDate);
  if (!due || !isRentRowCovered(row, payments, opts)) return null;
  const plan = opts?.dailyPlan ?? null;
  if (plan && isDailyPlanRentRow(row, plan)) {
    let best2 = null;
    for (const p of payments) {
      if (paidTowardDailyDay(due, [p], plan) <= 4e-3) continue;
      const when = day2(p.paidDate) ?? day2(p.dueDate);
      if (when && (!best2 || when > best2)) best2 = when;
    }
    return best2;
  }
  const planEnd = plan?.endsOn ?? null;
  let best = null;
  for (const p of payments) {
    if (!isPaidRent(p)) continue;
    if (n(p.amount) <= 4e-3) continue;
    const d = day2(p.dueDate) ?? day2(p.paidDate);
    if (!d) continue;
    if (plan && planEnd && due > planEnd && d >= plan.startsOn && d <= planEnd) continue;
    const off = daysBetween(due, d);
    if (off < -COVER_EARLY_DAYS || off > COVER_LATE_DAYS) continue;
    const when = day2(p.paidDate) ?? d;
    if (!best || when > best) best = when;
  }
  return best;
}
function isDailyPlanCharge(row, plan) {
  const amt = n(row.amount);
  if (amt <= 0 || plan.dailyRate <= 0) return false;
  const days = amt / plan.dailyRate;
  return days >= 0.995 && days <= 3.005 && Math.abs(days - Math.round(days)) < 0.01;
}
function readDailyPlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value;
  const rate = Number(v.dailyRate ?? v.daily_rate);
  const startsOn = day2(String(v.startsOn ?? v.starts_on ?? ""));
  if (!Number.isFinite(rate) || rate <= 0 || !startsOn) return null;
  const endsOn = day2(String(v.endsOn ?? v.ends_on ?? "")) ?? null;
  return { dailyRate: rate, startsOn, endsOn, note: typeof v.note === "string" ? v.note : null };
}
function readDailyPlans(value) {
  const out = /* @__PURE__ */ new Map();
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [rentalId, plan] of Object.entries(value)) {
    const p = readDailyPlan(plan);
    if (p) out.set(rentalId, p);
  }
  return out;
}
function activeDailyPlan(plan, today) {
  if (!plan) return null;
  if (plan.startsOn > today) return null;
  if (plan.endsOn && plan.endsOn < today) return null;
  return plan;
}
function rentStanding(args) {
  const { today } = args;
  const rent = args.payments.filter(isRentRow);
  const plan = activeDailyPlan(args.dailyPlan, today);
  const weekly = n(args.weeklyRate);
  const cover = { dailyPlan: args.dailyPlan ?? null };
  const supersededRows = plan ? rent.filter((p) => isOpenRent(p) && (day2(p.dueDate) ?? "") >= plan.startsOn && !isDailyPlanCharge(p, plan)) : [];
  const superseded = new Set(supersededRows);
  const open = rent.filter((p) => isOpenRent(p) && !superseded.has(p));
  const coveredRows = open.filter((p) => isRentRowCovered(p, rent, cover));
  const covered = new Set(coveredRows);
  const owedRows = open.filter((p) => !covered.has(p) && day2(p.dueDate) != null);
  let oldestWeekly = null;
  let weeklyOwed = 0;
  for (const p of owedRows) {
    if (plan && isDailyPlanCharge(p, plan)) continue;
    const d = day2(p.dueDate);
    if (d > today) continue;
    if (oldestWeekly == null || d < oldestWeekly) oldestWeekly = d;
    weeklyOwed += Math.max(0, n(p.amount) - paidTowardWeek(d, rent, cover));
  }
  if (plan) {
    const daysCharged = daysBetween(plan.startsOn, today) + 1;
    const paidSince = r2(rent.filter((p) => isPaidRent(p) && (day2(p.dueDate) ?? day2(p.paidDate) ?? "") >= plan.startsOn).reduce((s2, p) => s2 + n(p.amount), 0));
    const daysPaid = Math.floor((paidSince + 5e-3) / plan.dailyRate);
    const firstUnpaid = addDaysISO(plan.startsOn, daysPaid);
    const dailyOwed = Math.max(0, r2(daysCharged * plan.dailyRate - paidSince));
    const overdueFromDaily = Math.max(0, daysBetween(firstUnpaid, today));
    const overdueFromWeekly = oldestWeekly ? Math.max(0, daysBetween(oldestWeekly, today)) : 0;
    return {
      cadence: "daily",
      nextDue: firstUnpaid,
      overdueDays: Math.max(overdueFromDaily, overdueFromWeekly),
      oldestOwedDue: oldestWeekly ?? (dailyOwed > 0 ? firstUnpaid : null),
      rentOwed: r2(dailyOwed + weeklyOwed),
      coveredRows,
      supersededRows,
      daily: { rate: plan.dailyRate, startsOn: plan.startsOn, daysCharged, paidSince, paidThrough: daysPaid > 0 ? addDaysISO(plan.startsOn, daysPaid - 1) : null },
      lateFeesApply: false
    };
  }
  let nextDue = day2(args.nextPaymentDue);
  if (nextDue && weekly > 0) {
    for (let i = 0; i < 8 && nextDue <= addDaysISO(today, COVER_EARLY_DAYS); i++) {
      if (paidTowardWeek(nextDue, rent, cover) + 5e-3 < weekly) break;
      nextDue = addDaysISO(nextDue, 7);
    }
  }
  const fromDue = nextDue ? Math.max(0, daysBetween(nextDue, today)) : null;
  const fromRows = oldestWeekly ? Math.max(0, daysBetween(oldestWeekly, today)) : null;
  const overdueDays = fromDue == null ? fromRows : fromRows == null ? fromDue : Math.max(fromDue, fromRows);
  if (nextDue && nextDue <= today && !owedRows.some((p) => day2(p.dueDate) === nextDue)) {
    weeklyOwed += Math.max(0, weekly - paidTowardWeek(nextDue, rent, cover));
  }
  const oldest = [oldestWeekly, nextDue && nextDue <= today ? nextDue : null].filter(Boolean).sort()[0] ?? null;
  return {
    cadence: "weekly",
    nextDue,
    overdueDays,
    oldestOwedDue: oldest,
    rentOwed: r2(weeklyOwed),
    coveredRows,
    supersededRows,
    lateFeesApply: true
  };
}
function rentRowStillOwed(row, standing) {
  if (!isOpenRent(row)) return false;
  return !standing.coveredRows.includes(row) && !standing.supersededRows.includes(row);
}
function dailyRateLabel(rate) {
  return `$${Number.isInteger(rate) ? rate : rate.toFixed(2)}/Day`;
}
var COVER_EARLY_DAYS, COVER_LATE_DAYS, UNPAID_RENT_STATUSES, EXCLUDED, n, r2, DAILY_RENT_PLANS_KEY;
var init_rent_standing = __esm({
  "src/lib/rent-standing.ts"() {
    "use strict";
    init_payment_category();
    COVER_EARLY_DAYS = 2;
    COVER_LATE_DAYS = 6;
    UNPAID_RENT_STATUSES = /* @__PURE__ */ new Set(["failed", "overdue", "past_due", "late", "unpaid", "current"]);
    EXCLUDED = /* @__PURE__ */ new Set(["void", "waived", "cancelled", "canceled", "refunded"]);
    n = (v) => v == null || v === "" ? 0 : Number(v) || 0;
    r2 = (v) => Math.round(v * 100) / 100;
    DAILY_RENT_PLANS_KEY = "daily_rent_plans";
  }
});

// src/lib/money-rules.ts
function isCollectedStatus(status3) {
  return COLLECTED_STATUSES.has(String(status3 ?? "").trim().toLowerCase());
}
function collectedNet(row) {
  if (!isCollectedStatus(row.status)) return 0;
  const n3 = (v) => v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v);
  if (row.net_collected != null && row.net_collected !== "") return Math.max(0, n3(row.net_collected));
  return Math.max(0, n3(row.amount) - n3(row.refunded_amount));
}
function etToday(now = /* @__PURE__ */ new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
function etDay(value) {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? /^(\d{4}-\d{2}-\d{2})/.exec(v)?.[1] ?? null : etToday(d);
}
function addDays2(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function weekStart(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays2(ymd, -((dow - WEEK_STARTS_ON + 7) % 7));
}
function collectedOn(row) {
  if (!isCollectedStatus(row.status)) return null;
  const day4 = etDay(String(row.paid_date ?? row.paidDate ?? "") || null);
  if (!day4) return null;
  const net = collectedNet({
    status: row.status,
    net_collected: row.net_collected ?? row.netCollected,
    amount: row.amount,
    refunded_amount: row.refunded_amount ?? row.refundedAmount
  });
  return { day: day4, net };
}
var BUSINESS_TZ, WEEK_STARTS_ON, COLLECTED_STATUSES, NOT_BILLED_STATUSES, SETTLED_STATUSES;
var init_money_rules = __esm({
  "src/lib/money-rules.ts"() {
    "use strict";
    BUSINESS_TZ = "America/New_York";
    WEEK_STARTS_ON = 0;
    COLLECTED_STATUSES = /* @__PURE__ */ new Set(["paid", "refunded"]);
    NOT_BILLED_STATUSES = /* @__PURE__ */ new Set(["void", "voided", "waived", "cancelled", "canceled", "expired", "entered_in_error"]);
    SETTLED_STATUSES = /* @__PURE__ */ new Set([...COLLECTED_STATUSES, ...NOT_BILLED_STATUSES]);
  }
});

// src/lib/superseded-charges.ts
var superseded_charges_exports = {};
__export(superseded_charges_exports, {
  SUPERSEDING_STATUSES: () => SUPERSEDING_STATUSES,
  collectedViaLinkOf: () => collectedViaLinkOf,
  isOpenOneOffCharge: () => isOpenOneOffCharge,
  paymentLinkIdsOf: () => paymentLinkIdsOf,
  pickOpenChargeToSettle: () => pickOpenChargeToSettle,
  referenceNumbersOf: () => referenceNumbersOf,
  supersedeReason: () => supersedeReason,
  supersededChargeIds: () => supersededChargeIds,
  supersededChargePairs: () => supersededChargePairs,
  withoutSupersededCharges: () => withoutSupersededCharges
});
function paymentLinkIdsOf(r) {
  const text2 = `${s(r.notes)} ${s(r.reason)}`;
  return [...new Set(text2.match(/plink_[A-Za-z0-9]+/g) ?? [])];
}
function collectedViaLinkOf(r) {
  const m = /payment link (plink_[A-Za-z0-9]+)/i.exec(s(r.notes));
  return m?.[1] ?? paymentLinkIdsOf(r)[0] ?? null;
}
function isOpenOneOffCharge(r) {
  const st = status2(r);
  if (!st || SETTLED_STATUSES.has(st) || SUPERSEDING_STATUSES.has(st) || st === "refunded" || st === "collections") return false;
  return ONE_OFF.has(paymentCategory(r));
}
function sameKind(a, b) {
  const ka = paymentCategory(a), kb = paymentCategory(b);
  const fee = (k) => k === "late_fee" ? "fee" : k;
  return fee(ka) === fee(kb);
}
function sameParty(open, paid) {
  const ro = rentalOf(open), rp = rentalOf(paid);
  if (ro && rp) return ro === rp;
  const dO = driverOf(open), dP = driverOf(paid);
  return !!dO && dO === dP && (!ro || !rp);
}
function referenceNumbersOf(r) {
  const text2 = `${s(r.reason)} ${s(r.notes)}`.replace(/plink_[A-Za-z0-9]+|(?:pi|ch|py|cs_live|cs_test|in|sub|cus)_[A-Za-z0-9]+/g, " ");
  return [...new Set(text2.match(/\d{6,}/g) ?? [])];
}
function supersedeReason(open, paid) {
  if (!isOpenOneOffCharge(open) || !SUPERSEDING_STATUSES.has(status2(paid))) return null;
  if (s(open.id) && s(open.id) === s(paid.id)) return null;
  if (!sameParty(open, paid) || !sameKind(open, paid)) return null;
  const a = cents(open.amount), b = cents(paid.amount);
  if (a == null || b == null || a <= 0 || a !== b) return null;
  const link = collectedViaLinkOf(paid);
  if (link && paymentLinkIdsOf(open).includes(link)) return "payment_link";
  const refsO = referenceNumbersOf(open), refsP = referenceNumbersOf(paid);
  if (refsO.length && refsP.length && !refsO.some((x) => refsP.includes(x))) return null;
  const dO = dueOf(open), dP = dueOf(paid);
  const co = createdOf(open), cp = createdOf(paid);
  if (dO && dO === dP && (!co || !cp || cp >= co)) return "same_due_date";
  return null;
}
function supersededChargePairs(rows2) {
  const open = rows2.filter((r) => s(r.id) && isOpenOneOffCharge(r));
  if (!open.length) return [];
  const paid = rows2.filter((r) => s(r.id) && SUPERSEDING_STATUSES.has(status2(r)) && ONE_OFF.has(paymentCategory(r)));
  if (!paid.length) return [];
  const candidates = [];
  for (const o of open) {
    for (const p of paid) {
      const by = supersedeReason(o, p);
      if (by) candidates.push({ openId: s(o.id), paidId: s(p.id), by, rank: by === "payment_link" ? 0 : 1, openCreated: createdOf(o) });
    }
  }
  candidates.sort((x, y) => x.rank - y.rank || x.openCreated.localeCompare(y.openCreated) || x.openId.localeCompare(y.openId) || x.paidId.localeCompare(y.paidId));
  const usedOpen = /* @__PURE__ */ new Set(), usedPaid = /* @__PURE__ */ new Set();
  const out = [];
  for (const c of candidates) {
    if (usedOpen.has(c.openId) || usedPaid.has(c.paidId)) continue;
    usedOpen.add(c.openId);
    usedPaid.add(c.paidId);
    out.push({ openId: c.openId, paidId: c.paidId, by: c.by });
  }
  return out;
}
function supersededChargeIds(rows2) {
  return new Set(supersededChargePairs(rows2).map((p) => p.openId));
}
function withoutSupersededCharges(rows2) {
  const ids = supersededChargeIds(rows2);
  return ids.size ? rows2.filter((r) => !ids.has(s(r.id))) : [...rows2];
}
function pickOpenChargeToSettle(rows2, incoming) {
  if (!(incoming.amountCents > 0)) return null;
  const probe = { type: incoming.type, reason: (incoming.text ?? []).filter(Boolean).join(" "), rental_id: incoming.rentalId, driver_id: incoming.driverId ?? null };
  if (!ONE_OFF.has(paymentCategory(probe))) return null;
  const candidates = rows2.filter((r) => s(r.id) && isOpenOneOffCharge(r) && sameParty(r, probe) && sameKind(r, probe) && cents(r.amount) === incoming.amountCents);
  if (!candidates.length) return null;
  const link = s(incoming.paymentLinkId) || null;
  if (link) {
    const byLink = candidates.filter((r) => paymentLinkIdsOf(r).includes(link));
    if (byLink.length === 1) return { row: byLink[0], by: "payment_link" };
    if (byLink.length > 1) return null;
  }
  const refs = referenceNumbersOf(probe);
  if (refs.length) {
    const byRef = candidates.filter((r) => referenceNumbersOf(r).some((x) => refs.includes(x)));
    if (byRef.length === 1) return { row: byRef[0], by: "reference" };
  }
  return null;
}
var SUPERSEDING_STATUSES, ONE_OFF, s, status2, cents, day3, rentalOf, driverOf, dueOf, createdOf;
var init_superseded_charges = __esm({
  "src/lib/superseded-charges.ts"() {
    "use strict";
    init_payment_category();
    init_money_rules();
    SUPERSEDING_STATUSES = /* @__PURE__ */ new Set(["paid", "partially_refunded"]);
    ONE_OFF = /* @__PURE__ */ new Set(["toll", "fee", "late_fee", "damage", "other"]);
    s = (v) => v == null ? "" : String(v).trim();
    status2 = (r) => s(r.status).toLowerCase();
    cents = (v) => {
      const x = Number(v);
      return v == null || v === "" || !Number.isFinite(x) ? null : Math.round(x * 100);
    };
    day3 = (v) => (/^(\d{4}-\d{2}-\d{2})/.exec(s(v)) ?? [])[1] ?? null;
    rentalOf = (r) => s(r.rental_id ?? r.rentalId) || null;
    driverOf = (r) => s(r.driver_id ?? r.driverId) || null;
    dueOf = (r) => day3(r.due_date ?? r.dueDate);
    createdOf = (r) => s(r.created_at ?? r.createdAt);
  }
});

// src/lib/rental-ledger.ts
var rental_ledger_exports = {};
__export(rental_ledger_exports, {
  CHARGE_KINDS: () => CHARGE_KINDS,
  CHARGE_KIND_LABEL: () => CHARGE_KIND_LABEL,
  LEDGER_PAYMENT_COLUMNS: () => LEDGER_PAYMENT_COLUMNS,
  LEDGER_RENTAL_COLUMNS: () => LEDGER_RENTAL_COLUMNS,
  OVERDUE_ROW_STATUSES: () => OVERDUE_ROW_STATUSES,
  RENT_DUE_STATUS_LABEL: () => RENT_DUE_STATUS_LABEL,
  bookingBalance: () => bookingBalance,
  buildLedgerSnapshot: () => buildLedgerSnapshot,
  chargeKindOf: () => chargeKindOf,
  collectedInRange: () => collectedInRange,
  comparableCollected: () => comparableCollected,
  coveredRentIds: () => coveredRentIds,
  dueInWindow: () => dueInWindow,
  expectedInRange: () => expectedInRange,
  fleetOverdue: () => fleetOverdue,
  isReservationHold: () => isReservationHold,
  lateFeesInsideBalance: () => lateFeesInsideBalance,
  ledgerPaymentFromRow: () => ledgerPaymentFromRow,
  ledgerRentalFromRow: () => ledgerRentalFromRow,
  ledgerToday: () => ledgerToday,
  money: () => money,
  openRowOwed: () => openRowOwed,
  overdueRows: () => overdueRows,
  owedBreakdownLabel: () => owedBreakdownLabel,
  paymentNet: () => paymentNet,
  rentalLedger: () => rentalLedger,
  rowBalance: () => rowBalance,
  rowsOwedTotal: () => rowsOwedTotal,
  scheduledRent: () => scheduledRent,
  summarizeDue: () => summarizeDue,
  summarizeLedger: () => summarizeLedger,
  summarizeOverdue: () => summarizeOverdue,
  unbilledOwed: () => unbilledOwed,
  usd: () => usd2,
  weekStartOf: () => weekStartOf
});
function ledgerPaymentFromRow(p) {
  return {
    id: str(p.id),
    rentalId: str(p.rental_id),
    driverId: str(p.driver_id),
    type: p.type ?? null,
    reason: p.reason ?? null,
    notes: p.notes ?? null,
    status: p.status ?? null,
    amount: p.amount ?? null,
    balanceDue: p.balance_due ?? null,
    lateFees: p.late_fees ?? null,
    netCollected: p.net_collected ?? null,
    refundedAmount: p.refunded_amount ?? null,
    dueDate: str(p.due_date),
    paidDate: str(p.paid_date),
    stripePaidAt: str(p.stripe_paid_at),
    createdAt: str(p.created_at),
    stripeInvoiceId: str(p.stripe_invoice_id),
    stripePaymentIntentId: str(p.stripe_payment_intent_id),
    vehicleId: str(p.vehicle_id)
  };
}
function ledgerRentalFromRow(r) {
  return {
    id: String(r.id),
    status: str(r.status),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    weeklyRate: r.weekly_rate ?? null,
    nextPaymentDue: str(r.next_payment_due),
    autopayActive: r.autopay_active ?? null,
    stripeSubscriptionId: str(r.stripe_subscription_id),
    autopayNextChargeOn: str(r.autopay_next_charge_on),
    balanceDueCents: r.balance_due_cents ?? null
  };
}
function chargeKindOf(row) {
  const cat = paymentCategory(row);
  if (cat === "rent") return "rent";
  if (cat === "late_fee" || cat === "fee") return "fee";
  if (cat === "toll") return "toll";
  if (cat === "reservation") return "reservation";
  if (cat === "deposit") return "deposit";
  return "other";
}
function openRowOwed(p) {
  const s2 = statusOf(p);
  if (SETTLED.has(s2) || s2 === COLLECTIONS) return 0;
  if (p.balanceDue != null && p.balanceDue !== "") return Math.max(0, n2(p.balanceDue));
  return Math.max(0, n2(p.amount) + n2(p.lateFees));
}
function isReservationHold(p) {
  return chargeKindOf(p) === "reservation" && !SETTLED.has(statusOf(p));
}
function standingOf(p) {
  return {
    type: p.type ?? "rent",
    reason: p.reason ?? null,
    notes: p.notes ?? null,
    status: p.status,
    amount: p.amount ?? 0,
    balanceDue: p.balanceDue ?? null,
    lateFees: p.lateFees ?? null,
    dueDate: p.dueDate,
    paidDate: p.paidDate ?? null,
    createdAt: p.createdAt ?? null,
    stripeInvoiceId: p.stripeInvoiceId ?? null,
    stripePaymentIntentId: p.stripePaymentIntentId ?? null
  };
}
function rentLabel(p, cadence) {
  return cadence === "daily" && !p ? "Daily Rent" : "Rent";
}
function chargeLabel(p) {
  const cat = paymentCategory(p);
  if (cat === "late_fee") return "Late Fee";
  if (cat === "fee") return "Fee";
  if (cat === "toll") return "Toll";
  if (cat === "damage") return "Damage";
  return "Other";
}
function appendUnbilledRent(charges, standing, plan, today, rentGap) {
  if (rentGap <= 4e-3) return;
  const rate = standing.daily?.rate ?? plan?.dailyRate ?? 0;
  if (standing.cadence === "daily" && rate > 0) {
    const billed = new Set(charges.filter((c) => c.kind === "rent" && c.paymentId && c.dueDate).map((c) => c.dueDate));
    let cursor = standing.nextDue && standing.nextDue <= today ? standing.nextDue : today;
    let left = rentGap;
    let overdueAmount = 0;
    let overdueOn = null;
    for (let guard = 0; left > 4e-3 && cursor < today && guard < 400; guard++) {
      if (!billed.has(cursor)) {
        const take = money(Math.min(left, rate));
        if (!overdueOn) overdueOn = cursor;
        overdueAmount = money(overdueAmount + take);
        left = money(left - take);
      }
      cursor = addDaysISO(cursor, 1);
    }
    let todayAmount = 0;
    if (left > 4e-3) {
      if (!billed.has(today) && (cursor === today || cursor > today)) {
        todayAmount = left;
      } else if (overdueOn) {
        overdueAmount = money(overdueAmount + left);
      } else {
        todayAmount = left;
      }
    }
    if (overdueAmount > 4e-3 && overdueOn) {
      charges.push({ kind: "rent", label: "Daily Rent", amount: overdueAmount, dueDate: overdueOn, overdue: true, paymentId: null });
    }
    if (todayAmount > 4e-3) {
      charges.push({ kind: "rent", label: "Daily Rent", amount: todayAmount, dueDate: today, overdue: false, paymentId: null });
    }
    return;
  }
  const due = standing.cadence === "daily" ? standing.nextDue : standing.nextDue && standing.nextDue <= today ? standing.nextDue : standing.oldestOwedDue;
  charges.push({ kind: "rent", label: rentLabel(null, standing.cadence), amount: rentGap, dueDate: due, overdue: !!due && due < today, paymentId: null });
}
function rentalIsOnSchedule(rental) {
  return String(rental.status ?? "active").trim().toLowerCase() === "active";
}
function rentalLedger(args) {
  const { today, rental } = args;
  const rows2 = withoutSupersededCharges(args.payments.filter((p) => !p.rentalId || p.rentalId === rental.id));
  const standingRows = rows2.map(standingOf);
  const weekly = n2(rental.weeklyRate);
  const plan = args.dailyPlan ?? null;
  const standing = rentStanding({
    today,
    nextPaymentDue: rental.nextPaymentDue,
    weeklyRate: rental.weeklyRate == null || rental.weeklyRate === "" ? null : weekly,
    payments: standingRows,
    dailyPlan: plan
  });
  const cover = { dailyPlan: plan };
  const rentRows = standingRows.filter((p) => chargeKindOf(p) === "rent");
  const superseded = new Set(standing.supersededRows);
  const covered = new Set(standing.coveredRows);
  const charges = [];
  let holds = 0;
  let inCollections = 0;
  let rentFromRows = 0;
  rows2.forEach((p, i) => {
    const s2 = standingRows[i];
    if (chargeKindOf(p) !== "rent") return;
    if (statusOf(p) === COLLECTIONS) {
      inCollections += openRowOwedIgnoringCollections(p);
      return;
    }
    if (!isOpenRent(s2) || superseded.has(s2) || covered.has(s2)) return;
    const due = day2(p.dueDate);
    if (!due || due > today) return;
    const owed = money(Math.max(0, n2(p.amount) - paidForOpenRent(s2, rentRows, cover)));
    if (owed <= 0) return;
    rentFromRows += owed;
    charges.push({ kind: "rent", label: "Rent", amount: owed, dueDate: due, overdue: due < today, paymentId: p.id ?? null });
  });
  const rentGap = money(standing.rentOwed - rentFromRows);
  if (rentalIsOnSchedule(rental)) {
    appendUnbilledRent(charges, standing, plan, today, rentGap);
  }
  if (standing.lateFeesApply) {
    rows2.forEach((p, i) => {
      if (chargeKindOf(p) !== "rent") return;
      const s2 = standingRows[i];
      const owedRow = openRowOwed(p);
      const due = day2(p.dueDate);
      if (owedRow <= 0 || !due || due >= today) return;
      const fees = money(Math.max(0, n2(p.lateFees)));
      if (fees <= 0) return;
      if (covered.has(s2) && !onlyLateFeesLeft(s2)) return;
      charges.push({ kind: "fee", label: "Late Fee", amount: fees, dueDate: due, overdue: true, paymentId: p.id ?? null });
    });
  }
  for (const p of rows2) {
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "deposit") continue;
    if (kind === "reservation") {
      if (isReservationHold(p)) holds += openRowOwedIgnoringCollections(p);
      continue;
    }
    if (statusOf(p) === COLLECTIONS) {
      inCollections += openRowOwedIgnoringCollections(p);
      continue;
    }
    const owed = money(openRowOwed(p));
    if (owed <= 0) continue;
    const due = day2(p.dueDate);
    charges.push({ kind, label: chargeLabel(p), amount: owed, dueDate: due, overdue: !!due && due < today, paymentId: p.id ?? null });
  }
  const returnBalance = money(Math.max(0, n2(rental.balanceDueCents) / 100));
  if (returnBalance > 0) charges.push({ kind: "other", label: "Final Balance", amount: returnBalance, dueDate: null, overdue: false, paymentId: null });
  charges.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || CHARGE_KINDS.indexOf(a.kind) - CHARGE_KINDS.indexOf(b.kind));
  const owedByKind = zero();
  const overdueByKind = zero();
  for (const c of charges) {
    owedByKind[c.kind] = money(owedByKind[c.kind] + c.amount);
    if (c.overdue) overdueByKind[c.kind] = money(overdueByKind[c.kind] + c.amount);
  }
  const owedNow = money(charges.reduce((s2, c) => s2 + c.amount, 0));
  const overdueNow = money(charges.filter((c) => c.overdue).reduce((s2, c) => s2 + c.amount, 0));
  const overdueLateFees = money(charges.filter((c) => c.overdue && c.label === "Late Fee").reduce((s2, c) => s2 + c.amount, 0));
  const activePlan = activeDailyPlan(plan, today);
  const nextRentDue = rentalIsOnSchedule(rental) ? standing.nextDue : null;
  let upcoming = null;
  if (!rentalIsOnSchedule(rental)) {
  } else if (activePlan) {
    const tomorrow = addDaysISO(today, 1);
    if (!activePlan.endsOn || activePlan.endsOn >= tomorrow) upcoming = { date: tomorrow, amount: money(activePlan.dailyRate) };
    else if (nextRentDue && weekly > 0) upcoming = { date: nextRentDue > today ? nextRentDue : tomorrow, amount: weekly };
  } else if (nextRentDue && nextRentDue > today && weekly > 0) {
    const openRow = rows2.find((p, i) => chargeKindOf(p) === "rent" && day2(p.dueDate) === nextRentDue && isOpenRent(standingRows[i]));
    const base = openRow ? n2(openRow.amount) : weekly;
    const amount = money(Math.max(0, base - paidTowardWeek(nextRentDue, rentRows, cover)));
    if (amount > 0) upcoming = { date: nextRentDue, amount };
  }
  const dated = charges.map((c) => c.dueDate ?? today);
  if (upcoming) dated.push(upcoming.date);
  let nextDue = null;
  if (dated.length) {
    const earliest = dated.sort()[0];
    const date = earliest < today ? today : earliest;
    const fromCharges = charges.filter((c) => (c.dueDate ?? today) <= date).reduce((s2, c) => s2 + c.amount, 0);
    const fromUpcoming = upcoming && upcoming.date <= date ? upcoming.amount : 0;
    nextDue = { date, amount: money(fromCharges + fromUpcoming) };
  }
  const autopay = isAutopayOn(rental);
  let rentStatus = "none";
  let rentViaStripe = false;
  if (nextRentDue) {
    const period = rows2.filter((p) => chargeKindOf(p) === "rent" && day2(p.dueDate) === nextRentDue && (p.amount == null || p.amount === "" || n2(p.amount) > 4e-3));
    const paid = period.filter((p) => statusOf(p) === "paid");
    const pick = (paid.length ? paid : period).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))[0] ?? null;
    if (pick && statusOf(pick) === "failed") rentStatus = "failed";
    else if ((standing.overdueDays ?? 0) > 0) rentStatus = "overdue";
    else if (pick && statusOf(pick) === "paid") rentStatus = "paid";
    else if (nextRentDue > today) rentStatus = pick ? "billed" : "upcoming";
    else rentStatus = "due";
    rentViaStripe = !!pick && Boolean(pick.stripeInvoiceId || pick.stripePaymentIntentId);
  } else if ((standing.overdueDays ?? 0) > 0) {
    rentStatus = "overdue";
  }
  return {
    rentalId: rental.id,
    today,
    cadence: standing.cadence,
    charges,
    owedNow,
    overdueNow,
    overdueLateFees,
    owedByKind,
    overdueByKind,
    overdueDays: standing.overdueDays,
    nextRentDue,
    upcoming,
    nextDue,
    rentStatus,
    rentViaStripe,
    holds: money(holds),
    inCollections: money(inCollections),
    autopay,
    nextCharge: autopayNextCharge({
      autopay,
      today,
      cadence: standing.cadence,
      storedNextChargeOn: rental.autopayNextChargeOn ?? null,
      nextRentDue,
      upcomingDate: upcoming?.date ?? null,
      dailyEndsOn: activePlan?.endsOn ?? null
    }),
    dailyRate: standing.daily?.rate ?? null,
    dailyEndsOn: activePlan?.endsOn ?? null,
    lateFeesApply: standing.lateFeesApply,
    standing
  };
}
function openRowOwedIgnoringCollections(p) {
  const s2 = statusOf(p);
  if (SETTLED.has(s2)) return 0;
  if (p.balanceDue != null && p.balanceDue !== "") return Math.max(0, n2(p.balanceDue));
  return Math.max(0, n2(p.amount) + n2(p.lateFees));
}
function owedBreakdownLabel(byKind) {
  return CHARGE_KINDS.filter((k) => byKind[k] > 4e-3).map((k) => `${CHARGE_KIND_LABEL[k]} ${usd2(byKind[k])}`).join(" \xB7 ");
}
function usd2(v) {
  return `$${money(v).toLocaleString("en-US", { minimumFractionDigits: Math.abs(v % 1) > 4e-3 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
function dueInWindow(ledger, from, through) {
  const out = [];
  for (const c of ledger.charges) {
    if (c.overdue) continue;
    const d = c.dueDate ?? ledger.today;
    if (d < from || d > through) continue;
    out.push({ rentalId: ledger.rentalId, kind: c.kind, label: c.label, amount: c.amount, dueDate: d, autopay: c.kind === "rent" && ledger.autopay, upcoming: false });
  }
  const daily = ledger.cadence === "daily" && ledger.dailyRate != null && ledger.dailyRate > 0 && ledger.upcoming != null && ledger.upcoming.amount === ledger.dailyRate;
  if (daily) {
    const rate = ledger.dailyRate;
    const firstUnpaid = ledger.nextRentDue && ledger.nextRentDue > ledger.upcoming.date ? ledger.nextRentDue : ledger.upcoming.date;
    let day4 = firstUnpaid > from ? firstUnpaid : from;
    const last = ledger.dailyEndsOn && ledger.dailyEndsOn < through ? ledger.dailyEndsOn : through;
    for (let i = 0; i < 400 && day4 <= last; i++) {
      out.push({ rentalId: ledger.rentalId, kind: "rent", label: "Daily Rent", amount: money(rate), dueDate: day4, autopay: ledger.autopay, upcoming: true });
      day4 = addDaysISO(day4, 1);
    }
  } else if (ledger.upcoming && ledger.upcoming.date >= from && ledger.upcoming.date <= through) {
    out.push({
      rentalId: ledger.rentalId,
      kind: "rent",
      label: ledger.cadence === "daily" ? "Daily Rent" : "Rent",
      amount: ledger.upcoming.amount,
      dueDate: ledger.upcoming.date,
      autopay: ledger.autopay && ledger.cadence === "weekly",
      upcoming: true
    });
  }
  return out;
}
function summarizeDue(items) {
  const byKind = zero();
  let autopay = 0;
  for (const i of items) {
    byKind[i.kind] = money(byKind[i.kind] + i.amount);
    if (i.autopay) autopay += i.amount;
  }
  const total = money(items.reduce((s2, i) => s2 + i.amount, 0));
  return { total, autopay: money(autopay), manual: money(total - autopay), count: items.length, renters: new Set(items.map((i) => i.rentalId)).size, byKind, items: [...items] };
}
function collectedInRange(payments, from, through) {
  const byKind = { rent: 0, fee: 0, toll: 0, other: 0, reservation: 0 };
  for (const p of payments) {
    const got = collectedOn(p);
    if (!got || got.day < from || got.day > through) continue;
    const kind = chargeKindOf(p);
    if (kind === "deposit") continue;
    byKind[kind] = money(byKind[kind] + got.net);
  }
  const total = money(Object.values(byKind).reduce((s2, v) => s2 + v, 0));
  return { total, byKind };
}
function paymentNet(p) {
  if (p.netCollected != null && p.netCollected !== "") return Math.max(0, n2(p.netCollected));
  return Math.max(0, n2(p.amount) - n2(p.refundedAmount));
}
function scheduledRent(rental, from, through, plan) {
  if (String(rental.status ?? "active").trim().toLowerCase() !== "active") return { amount: 0, dates: [], dailyDays: 0 };
  const weekly = n2(rental.weeklyRate);
  const due = day2(rental.nextPaymentDue);
  const start = day2(rental.startDate ?? null);
  const end = day2(rental.endDate ?? null);
  const inPlan = (d) => !!plan && d >= plan.startsOn && (!plan.endsOn || d <= plan.endsOn);
  const dates = [];
  if (due && weekly > 0) {
    const floor = start && start > from ? start : from;
    const notBefore = start ? floor : due > from ? due : from;
    const delta = daysBetween(due, notBefore);
    let cursor = delta <= 0 ? addDaysISO(due, -Math.floor(-delta / 7) * 7) : addDaysISO(due, Math.ceil(delta / 7) * 7);
    for (let i = 0; i < 60 && cursor <= through; i++) {
      if (end && cursor > end) break;
      if (cursor >= from && (!start || cursor >= start) && !inPlan(cursor)) dates.push(cursor);
      cursor = addDaysISO(cursor, 7);
    }
  }
  let dailyDays = 0;
  if (plan) {
    const a = [from, plan.startsOn, start ?? from].sort().at(-1);
    const b = [through, plan.endsOn ?? through, end ?? through].sort()[0];
    if (a <= b) dailyDays = daysBetween(a, b) + 1;
  }
  return { amount: money(dates.length * weekly + dailyDays * (plan?.dailyRate ?? 0)), dates, dailyDays };
}
function expectedInRange(args) {
  const byKind = zero();
  const payments = withoutSupersededCharges(args.payments);
  const sched = scheduledRent(args.rental, args.from, args.through, args.dailyPlan);
  byKind.rent = sched.amount;
  const plan = args.dailyPlan ?? null;
  const weeks = [...sched.dates];
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== args.rental.id) continue;
    if (chargeKindOf(p) !== "rent" || NOT_EXPECTED.has(statusOf(p)) || statusOf(p) === "refunded") continue;
    const d = day2(p.dueDate);
    if (!d || d < args.from || d > args.through || n2(p.amount) <= 4e-3) continue;
    if (plan && d >= plan.startsOn && (!plan.endsOn || d <= plan.endsOn)) continue;
    if (weeks.some((w) => Math.abs(daysBetween(w, d)) <= 2)) continue;
    weeks.push(d);
    byKind.rent = money(byKind.rent + n2(p.amount));
  }
  for (const p of payments) {
    if (p.rentalId && p.rentalId !== args.rental.id) continue;
    const kind = chargeKindOf(p);
    if (kind === "rent" || kind === "reservation" || kind === "deposit") continue;
    if (NOT_EXPECTED.has(statusOf(p))) continue;
    const d = day2(p.dueDate);
    if (!d || d < args.from || d > args.through) continue;
    byKind[kind] = money(byKind[kind] + n2(p.amount));
  }
  return { total: money(CHARGE_KINDS.reduce((s2, k) => s2 + byKind[k], 0)), rent: byKind.rent, byKind };
}
function comparableCollected(c) {
  const rent = money(c.byKind.rent + c.byKind.reservation);
  return { rent, fee: c.byKind.fee, toll: c.byKind.toll, other: c.byKind.other, total: money(rent + c.byKind.fee + c.byKind.toll + c.byKind.other) };
}
function coveredRentIds(payments, plans) {
  const byRental = /* @__PURE__ */ new Map();
  for (const p of payments) {
    if (!p.rentalId || !p.id) continue;
    (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)).push({ row: p, s: standingOf(p) });
  }
  const out = /* @__PURE__ */ new Set();
  for (const [rentalId, list] of byRental) {
    const plan = plans?.get(rentalId) ?? null;
    const rent = list.map((x) => x.s);
    for (const x of list) {
      if (isRentRowCovered(x.s, rent, { dailyPlan: plan })) out.add(x.row.id);
      else if (plan && isOpenRent(x.s) && !isDailyPlanCharge(x.s, plan) && (day2(x.s.dueDate) ?? "") >= plan.startsOn && (!plan.endsOn || (day2(x.s.dueDate) ?? "") <= plan.endsOn)) out.add(x.row.id);
    }
  }
  return out;
}
function lateFeesInsideBalance(p) {
  const late2 = Math.max(0, n2(p.lateFees));
  if (late2 <= 0) return 0;
  const owed = rowBalance(p);
  if (owed <= 0) return 0;
  if (p.balanceDue == null || p.balanceDue === "") return 0;
  return money(Math.min(late2, owed));
}
function overdueRows(payments, covered) {
  return payments.filter((p) => {
    if (isReservationHold(p)) return false;
    if (!OVERDUE_ROW_STATUSES.has(statusOf(p))) return false;
    if (p.id && covered.has(p.id) && !onlyLateFeesLeft(standingOf(p))) return false;
    return rowBalance(p) > 0;
  });
}
function rowBalance(p) {
  return p.balanceDue == null || p.balanceDue === "" ? n2(p.amount) : n2(p.balanceDue);
}
function summarizeOverdue(payments, covered, today) {
  const list = overdueRows(payments, covered);
  let oldest = null;
  for (const p of list) {
    const d = day2(p.dueDate);
    if (!d) continue;
    const late2 = daysBetween(d, today);
    if (late2 > 0 && (oldest == null || late2 > oldest)) oldest = late2;
  }
  return {
    total: money(list.reduce((s2, p) => s2 + rowBalance(p), 0)),
    renters: new Set(list.map((p) => p.driverId ?? p.rentalId ?? p.id)).size,
    rows: list.length,
    oldestDaysLate: oldest,
    lateFees: money(list.reduce((s2, p) => s2 + lateFeesInsideBalance(p), 0))
  };
}
function fleetOverdue(ledgers, payments, covered, today) {
  const activeIds = new Set(ledgers.map((l) => l.rentalId));
  const rows2 = overdueRows(withoutSupersededCharges(payments), covered);
  const rowsByRental = /* @__PURE__ */ new Map();
  const other = [];
  for (const p of rows2) {
    if (p.rentalId && activeIds.has(p.rentalId)) (rowsByRental.get(p.rentalId) ?? rowsByRental.set(p.rentalId, []).get(p.rentalId)).push(p);
    else other.push(p);
  }
  const rest = summarizeOverdue(other, covered, today);
  let total = rest.total;
  let renters = rest.renters;
  let count = rest.rows;
  let oldest = rest.oldestDaysLate;
  let lateFees = rest.lateFees;
  for (const l of ledgers) {
    const mine = rowsByRental.get(l.rentalId) ?? [];
    const fromRows = summarizeOverdue(mine, covered, today);
    const amount = Math.max(l.overdueNow, fromRows.total);
    if (amount <= 0) continue;
    total += amount;
    renters += 1;
    count += Math.max(mine.length, 1);
    const days = Math.max(l.overdueDays ?? 0, fromRows.oldestDaysLate ?? 0);
    if (days > 0 && (oldest == null || days > oldest)) oldest = days;
    const feeSlice = l.overdueNow >= fromRows.total ? Math.max(l.overdueLateFees ?? 0, fromRows.lateFees) : fromRows.lateFees;
    lateFees += Math.min(amount, feeSlice);
  }
  return { total: money(total), renters, rows: count, oldestDaysLate: oldest, lateFees: money(lateFees) };
}
function weekStartOf(dayYmd) {
  return weekStart(dayYmd);
}
function summarizeLedger(l) {
  const { standing: _s, today: _t, lateFeesApply: _l, ...rest } = l;
  return rest;
}
function buildLedgerSnapshot(input) {
  const { today } = input;
  input = { ...input, payments: withoutSupersededCharges(input.payments) };
  const plans = input.dailyPlans ?? /* @__PURE__ */ new Map();
  const active = input.rentals.filter((r) => String(r.status ?? "active").trim().toLowerCase() === "active");
  const byRental = /* @__PURE__ */ new Map();
  for (const p of input.payments) if (p.rentalId) (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)).push(p);
  const ledgers = active.map((r) => rentalLedger({ today, rental: r, payments: byRental.get(r.id) ?? [], dailyPlan: plans.get(r.id) ?? null }));
  const dueFrom = today;
  const dueThrough = addDaysISO(today, 6);
  const due = summarizeDue(ledgers.flatMap((l) => dueInWindow(l, dueFrom, dueThrough)));
  const weekFrom = weekStartOf(today);
  const weekThrough = addDaysISO(weekFrom, 6);
  const collected = collectedInRange(input.payments, weekFrom, today);
  const expectedByKind = zero();
  for (const r of active) {
    const e = expectedInRange({ rental: r, payments: byRental.get(r.id) ?? [], from: weekFrom, through: weekThrough, dailyPlan: plans.get(r.id) ?? null });
    for (const k of CHARGE_KINDS) expectedByKind[k] = money(expectedByKind[k] + e.byKind[k]);
  }
  const expected = { total: money(CHARGE_KINDS.reduce((s2, k) => s2 + expectedByKind[k], 0)), rent: expectedByKind.rent, byKind: expectedByKind };
  const covered = coveredRentIds(input.payments, plans);
  return {
    today,
    rentals: ledgers.map(summarizeLedger),
    owedNow: money(ledgers.reduce((s2, l) => s2 + l.owedNow, 0)),
    dueThisWeek: { ...due, from: dueFrom, through: dueThrough },
    thisWeek: { from: weekFrom, through: weekThrough, collected, comparable: comparableCollected(collected), expected },
    overdue: fleetOverdue(ledgers, input.payments, covered, today),
    dailyPlans: Object.fromEntries(plans)
  };
}
function ledgerToday(now = /* @__PURE__ */ new Date()) {
  return etToday(now);
}
function rowsOwedTotal(payments, opts) {
  const plans = opts?.dailyPlan && opts.rentalId ? /* @__PURE__ */ new Map([[opts.rentalId, opts.dailyPlan]]) : null;
  payments = withoutSupersededCharges(payments);
  const covered = coveredRentIds(payments, plans);
  let total = 0;
  for (const p of payments) {
    const kind = chargeKindOf(p);
    if (kind === "deposit" || kind === "reservation") continue;
    if (p.id && covered.has(p.id) && !onlyLateFeesLeft(standingOf(p))) continue;
    total += openRowOwed(p);
  }
  return money(Math.max(total, Math.max(0, n2(opts?.balanceDueCents) / 100)));
}
function bookingBalance(args) {
  const rows2 = args.payments.filter((p) => !p.rentalId || p.rentalId === args.rental.id);
  if (String(args.rental.status ?? "").trim().toLowerCase() === "active") {
    return rentalLedger({ today: args.today, rental: args.rental, payments: rows2, dailyPlan: args.dailyPlan ?? null }).owedNow;
  }
  return rowsOwedTotal(rows2, { balanceDueCents: args.rental.balanceDueCents, dailyPlan: args.dailyPlan ?? null, rentalId: args.rental.id });
}
function unbilledOwed(rentals, opts = {}) {
  const byRental = {};
  let total = 0;
  for (const r of rentals) {
    for (const c of r.charges) {
      if (c.paymentId) continue;
      if (opts.overdueOnly && !c.overdue) continue;
      if (opts.kinds && !opts.kinds.includes(c.kind)) continue;
      byRental[r.rentalId] = money((byRental[r.rentalId] ?? 0) + c.amount);
      total = money(total + c.amount);
    }
  }
  return { total, byRental };
}
var str, LEDGER_PAYMENT_COLUMNS, LEDGER_RENTAL_COLUMNS, CHARGE_KINDS, CHARGE_KIND_LABEL, SETTLED, COLLECTIONS, NOT_EXPECTED, n2, money, statusOf, RENT_DUE_STATUS_LABEL, zero, OVERDUE_ROW_STATUSES;
var init_rental_ledger = __esm({
  "src/lib/rental-ledger.ts"() {
    "use strict";
    init_payment_category();
    init_rent_standing();
    init_money_rules();
    init_superseded_charges();
    init_autopay_status();
    str = (v) => v == null ? null : String(v);
    LEDGER_PAYMENT_COLUMNS = "id,rental_id,driver_id,vehicle_id,type,reason,notes,status,amount,balance_due,late_fees,net_collected,refunded_amount,due_date,paid_date,stripe_paid_at,created_at,stripe_invoice_id,stripe_payment_intent_id";
    LEDGER_RENTAL_COLUMNS = "id,status,driver_id,application_id,vehicle_id,start_date,end_date,weekly_rate,next_payment_due,autopay_active,stripe_subscription_id,autopay_next_charge_on,balance_due_cents";
    CHARGE_KINDS = ["rent", "fee", "toll", "other"];
    CHARGE_KIND_LABEL = { rent: "Rent", fee: "Fees", toll: "Tolls", other: "Other" };
    SETTLED = SETTLED_STATUSES;
    COLLECTIONS = "collections";
    NOT_EXPECTED = /* @__PURE__ */ new Set([...NOT_BILLED_STATUSES, COLLECTIONS]);
    n2 = (v) => v == null || v === "" || !Number.isFinite(Number(v)) ? 0 : Number(v);
    money = (v) => Math.round(v * 100) / 100;
    statusOf = (p) => String(p.status ?? "").trim().toLowerCase();
    RENT_DUE_STATUS_LABEL = {
      none: "None",
      paid: "Paid",
      upcoming: "Upcoming",
      due: "Due",
      overdue: "Overdue",
      billed: "Billed",
      failed: "Failed"
    };
    zero = () => ({ rent: 0, fee: 0, toll: 0, other: 0 });
    OVERDUE_ROW_STATUSES = /* @__PURE__ */ new Set(["late", "past_due", "failed", "overdue", "unpaid"]);
  }
});

// src/lib/daily-subscription.ts
var daily_subscription_exports = {};
__export(daily_subscription_exports, {
  dailyRateOf: () => dailyRateOf,
  invoiceBillDay: () => invoiceBillDay,
  invoiceCadence: () => invoiceCadence,
  nextDailyDue: () => nextDailyDue,
  planAfterDailyCharge: () => planAfterDailyCharge,
  rentBellTitle: () => rentBellTitle,
  rentReasonFor: () => rentReasonFor
});
function intervalOf(line) {
  const raw = line?.price?.recurring?.interval ?? line?.plan?.interval ?? line?.pricing?.price_details?.price?.recurring?.interval ?? null;
  return typeof raw === "string" ? raw.toLowerCase() : null;
}
function metadataOf(invoice) {
  return {
    ...invoice?.subscription_details?.metadata ?? {},
    ...invoice?.parent?.subscription_details?.metadata ?? {},
    ...invoice?.metadata ?? {}
  };
}
function invoiceCadence(invoice) {
  if (!invoice || typeof invoice !== "object") return "weekly";
  const lines = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  const intervals = lines.map(intervalOf).filter((x) => !!x);
  if (intervals.length) return intervals.includes("day") ? "daily" : "weekly";
  const reason = String(metadataOf(invoice).reason ?? "").toLowerCase();
  if (/\bdaily/.test(reason)) return "daily";
  for (const line of lines) {
    const start = Number(line?.period?.start), end = Number(line?.period?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const span = end - start;
    if (span >= DAY_SECONDS * 0.5 && span <= DAY_SECONDS * 1.5) return "daily";
  }
  return "weekly";
}
function invoiceBillDay(invoice) {
  const created = Number(invoice?.created);
  if (Number.isFinite(created) && created > 0) return easternDateOf(created);
  const start = Number(invoice?.period_start);
  if (Number.isFinite(start) && start > 0) return easternDateOf(start);
  return null;
}
function nextDailyDue(invoice) {
  const d = invoiceBillDay(invoice);
  return d ? addDaysISO(d, 1) : null;
}
function rentReasonFor(cadence) {
  return cadence === "daily" ? "daily rent" : "weekly rent";
}
function rentBellTitle(cadence, status3) {
  return `${cadence === "daily" ? "Daily" : "Weekly"} Rent ${status3 === "paid" ? "Paid" : "Failed"}`;
}
function dailyRateOf(invoice) {
  const lines = Array.isArray(invoice?.lines?.data) ? invoice.lines.data : [];
  for (const line of lines) {
    const unit2 = Number(line?.price?.unit_amount ?? line?.plan?.amount ?? line?.pricing?.unit_amount_decimal);
    if (Number.isFinite(unit2) && unit2 > 0) return Math.round(unit2) / 100;
  }
  const paid = Number(invoice?.amount_paid ?? invoice?.amount_due ?? 0);
  return Number.isFinite(paid) && paid > 0 ? Math.round(paid) / 100 : null;
}
function planAfterDailyCharge(existing, rate, day4, subscriptionId) {
  if (!day4 || !(rate != null && rate > 0)) return null;
  const startsOn = typeof existing?.startsOn === "string" ? existing.startsOn.slice(0, 10) : null;
  const endsOn = typeof existing?.endsOn === "string" && existing.endsOn ? existing.endsOn.slice(0, 10) : null;
  const existingRate = Number(existing?.dailyRate);
  if (startsOn && startsOn <= day4 && (!endsOn || endsOn >= day4) && Number.isFinite(existingRate) && existingRate > 0) return null;
  return {
    dailyRate: rate,
    startsOn: day4,
    endsOn: null,
    note: `Daily autopay${subscriptionId ? ` ${subscriptionId}` : ""}: started by the first daily charge on ${day4}.`
  };
}
var DAY_SECONDS;
var init_daily_subscription = __esm({
  "src/lib/daily-subscription.ts"() {
    "use strict";
    init_rent_reminders();
    init_rent_standing();
    DAY_SECONDS = 86400;
  }
});

// src/lib/daily-rent-plans.server.ts
var daily_rent_plans_server_exports = {};
__export(daily_rent_plans_server_exports, {
  ensureDailyPlanForCharge: () => ensureDailyPlanForCharge,
  loadDailyRentPlans: () => loadDailyRentPlans,
  loadPaidRentByRental: () => loadPaidRentByRental
});
async function loadDailyRentPlans(admin2) {
  try {
    const res = await admin2.from("app_settings").select("value").eq("key", DAILY_RENT_PLANS_KEY).maybeSingle();
    if (res?.error) return /* @__PURE__ */ new Map();
    return readDailyPlans(res?.data?.value ?? null);
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
async function loadPaidRentByRental(admin2, rentalIds) {
  const out = /* @__PURE__ */ new Map();
  if (!rentalIds.length) return out;
  try {
    const settled = ["paid"];
    const res = await admin2.from("payments").select("rental_id,type,reason,notes,amount,status,due_date,paid_date").in("rental_id", rentalIds).in("status", settled);
    for (const x of res?.error ? [] : res?.data ?? []) {
      (out.get(x.rental_id) ?? out.set(x.rental_id, []).get(x.rental_id)).push({
        type: x.type,
        reason: x.reason,
        notes: x.notes,
        amount: x.amount,
        status: x.status,
        dueDate: x.due_date,
        paidDate: x.paid_date
      });
    }
  } catch {
    return /* @__PURE__ */ new Map();
  }
  return out;
}
async function ensureDailyPlanForCharge(admin2, input) {
  try {
    const { planAfterDailyCharge: planAfterDailyCharge2 } = await Promise.resolve().then(() => (init_daily_subscription(), daily_subscription_exports));
    const res = await admin2.from("app_settings").select("value").eq("key", DAILY_RENT_PLANS_KEY).maybeSingle();
    if (res?.error) return { changed: false };
    const raw = res?.data?.value;
    const all = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
    const existing = all[input.rentalId];
    const next = planAfterDailyCharge2(existing && typeof existing === "object" ? existing : null, input.rate, input.day, input.subscriptionId);
    if (!next) return { changed: false };
    all[input.rentalId] = next;
    const up = await admin2.from("app_settings").upsert({ key: DAILY_RENT_PLANS_KEY, value: all, updated_at: (/* @__PURE__ */ new Date()).toISOString() }, { onConflict: "key" });
    if (up?.error) {
      console.error("[daily-plan] save failed", up.error.message ?? up.error);
      return { changed: false };
    }
    return { changed: true };
  } catch (err) {
    console.error("[daily-plan] save failed", err);
    return { changed: false };
  }
}
var init_daily_rent_plans_server = __esm({
  "src/lib/daily-rent-plans.server.ts"() {
    "use strict";
    init_rent_standing();
  }
});

// src/lib/count-paged-read.ts
function badCount(count) {
  return !Number.isSafeInteger(count) || count < 0 || count > COUNTED_MAX;
}
async function readCounted(query, cap = COUNTED_MAX, pageSize = COUNTED_PAGE) {
  const rows2 = [];
  const seen = /* @__PURE__ */ new Set();
  let total;
  const stop = Math.min(cap, COUNTED_MAX);
  do {
    const room = stop - rows2.length;
    if (room <= 0) break;
    const size = Math.min(pageSize, room);
    const from = rows2.length;
    const to = from + size - 1;
    let page;
    try {
      page = await query(from, to);
    } catch {
      return { ok: false };
    }
    if (page.error || !Array.isArray(page.data) || badCount(page.count)) return { ok: false };
    if (total !== void 0 && total !== page.count) return { ok: false };
    total = page.count;
    const expect = Math.min(total, stop);
    if (page.data.length === 0 && rows2.length < expect) return { ok: false };
    for (const row of page.data) {
      const id = row.id;
      if (typeof id !== "string" || seen.has(id)) return { ok: false };
      seen.add(id);
      rows2.push(row);
    }
    if (rows2.length > total) return { ok: false };
  } while (total !== void 0 && rows2.length < total && rows2.length < stop);
  if (total === void 0) return { ok: false };
  return { ok: true, rows: rows2, total, truncated: total > stop };
}
async function readInIdBatches(ids, query, batchSize = COUNTED_ID_BATCH) {
  const rows2 = [];
  for (let index = 0; index < ids.length; index += batchSize) {
    const chunk = ids.slice(index, index + batchSize);
    if (chunk.length === 0) continue;
    const read = await readCounted((from, to) => query(chunk, from, to));
    if (!read.ok || read.truncated) return { ok: false };
    rows2.push(...read.rows);
  }
  return { ok: true, rows: rows2 };
}
var COUNTED_PAGE, COUNTED_MAX, COUNTED_ID_BATCH;
var init_count_paged_read = __esm({
  "src/lib/count-paged-read.ts"() {
    "use strict";
    COUNTED_PAGE = 200;
    COUNTED_MAX = 1e5;
    COUNTED_ID_BATCH = 100;
  }
});

// src/lib/driver-revenue.ts
function dollars(value) {
  if (value === null || value === void 0 || value === "") return 0;
  const n3 = Number(value);
  return Number.isFinite(n3) && n3 > 0 ? n3 : 0;
}
function sumDriverRevenue(rows2, rentalApp = /* @__PURE__ */ new Map()) {
  const out = {};
  for (const row of rows2) {
    if (String(row.type ?? "").trim().toLowerCase() === "deposit") continue;
    const amount = dollars(row.net_collected);
    if (amount <= 0) continue;
    const id = row.driver_id || (row.rental_id ? rentalApp.get(row.rental_id) : void 0);
    if (!id) continue;
    out[id] = cents2((out[id] ?? 0) + amount);
  }
  return out;
}
var cents2;
var init_driver_revenue = __esm({
  "src/lib/driver-revenue.ts"() {
    "use strict";
    cents2 = (n3) => Math.round(n3 * 100) / 100;
  }
});

// src/lib/driver-revenue.server.ts
var driver_revenue_server_exports = {};
__export(driver_revenue_server_exports, {
  loadDriverRevenue: () => loadDriverRevenue
});
async function rentalApplications(db, rentalIds) {
  const map = /* @__PURE__ */ new Map();
  if (!rentalIds.length) return map;
  const read = await readInIdBatches(
    rentalIds,
    (chunk, from, to) => db.from("rentals").select("id,application_id", { count: "exact" }).in("id", chunk).order("id", { ascending: true }).range(from, to),
    COUNTED_ID_BATCH
  );
  if (!read.ok) return null;
  for (const row of read.rows) {
    const id = row.id;
    const app = row.application_id;
    if (id && app) map.set(id, app);
  }
  return map;
}
async function loadDriverRevenue(db, applicationIds) {
  const columns = "id,driver_id,rental_id,net_collected,type";
  const base = () => db.from("payments").select(columns, { count: "exact" }).gt("net_collected", 0);
  let rows2;
  if (applicationIds) {
    const ids = [...new Set(applicationIds.filter(Boolean))];
    if (!ids.length) return { ok: true, totals: {} };
    const read = await readInIdBatches(
      ids,
      (chunk, from, to) => base().in("driver_id", chunk).order("id", { ascending: true }).range(from, to),
      COUNTED_ID_BATCH
    );
    if (!read.ok) return { ok: false };
    rows2 = read.rows;
  } else {
    const read = await readCounted((from, to) => base().order("id", { ascending: true }).range(from, to), void 0, PAGE);
    if (!read.ok || read.truncated) return { ok: false };
    rows2 = read.rows;
  }
  const orphan = [...new Set(rows2.filter((r) => !r.driver_id && r.rental_id).map((r) => String(r.rental_id)))];
  const rentalApp = await rentalApplications(db, orphan);
  if (!rentalApp) return { ok: false };
  return { ok: true, totals: sumDriverRevenue(rows2, rentalApp) };
}
var PAGE;
var init_driver_revenue_server = __esm({
  "src/lib/driver-revenue.server.ts"() {
    "use strict";
    init_count_paged_read();
    init_driver_revenue();
    PAGE = 1e3;
  }
});

// src/lib/agreement-opens.ts
var agreement_opens_exports = {};
__export(agreement_opens_exports, {
  AGREEMENT_OPEN_DEBOUNCE_SECONDS: () => AGREEMENT_OPEN_DEBOUNCE_SECONDS,
  SIGN_SESSION_RE: () => SIGN_SESSION_RE,
  SIGN_SESSION_STORAGE_KEY: () => SIGN_SESSION_STORAGE_KEY,
  formatOpenedAt: () => formatOpenedAt,
  opensByAgreement: () => opensByAgreement,
  opensFor: () => opensFor,
  opensLabel: () => opensLabel,
  opensTooltip: () => opensTooltip,
  signSessionId: () => signSessionId
});
function randomId() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function signSessionId(storage) {
  try {
    const existing = storage?.getItem(SIGN_SESSION_STORAGE_KEY) ?? null;
    if (existing && SIGN_SESSION_RE.test(existing)) return existing;
    const id = randomId();
    storage?.setItem(SIGN_SESSION_STORAGE_KEY, id);
    return id;
  } catch {
    return randomId();
  }
}
function opensByAgreement(rows2) {
  const out = /* @__PURE__ */ new Map();
  if (!Array.isArray(rows2)) return out;
  for (const r of rows2) {
    const id = typeof r?.agreement_id === "string" ? r.agreement_id : null;
    const count = Number(r?.open_count ?? 0);
    if (!id || !Number.isFinite(count)) continue;
    out.set(id, {
      count: Math.max(0, Math.trunc(count)),
      firstAt: typeof r.first_opened_at === "string" ? r.first_opened_at : null,
      lastAt: typeof r.last_opened_at === "string" ? r.last_opened_at : null
    });
  }
  return out;
}
function opensFor(map, id) {
  if (!map) return null;
  return map.get(id) ?? { count: 0, firstAt: null, lastAt: null };
}
function opensLabel(o) {
  return o.count > 0 ? `Opened ${o.count}x` : "Not Opened";
}
function formatOpenedAt(iso, timeZone) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? "";
  return `${MONTHS[Number(get("month")) - 1]} ${Number(get("day"))}, ${get("year")} ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}
function opensTooltip(o, timeZone) {
  if (o.count <= 0 || !o.lastAt) return "The renter has not opened the signing link yet.";
  const last = `Last Opened ${formatOpenedAt(o.lastAt, timeZone)}`;
  if (o.count > 1 && o.firstAt)
    return `${last}
First Opened ${formatOpenedAt(o.firstAt, timeZone)}`;
  return last;
}
var AGREEMENT_OPEN_DEBOUNCE_SECONDS, SIGN_SESSION_RE, SIGN_SESSION_STORAGE_KEY, MONTHS;
var init_agreement_opens = __esm({
  "src/lib/agreement-opens.ts"() {
    "use strict";
    AGREEMENT_OPEN_DEBOUNCE_SECONDS = 120;
    SIGN_SESSION_RE = /^[A-Za-z0-9_-]{16,64}$/;
    SIGN_SESSION_STORAGE_KEY = "rr_sign_session";
    MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  }
});

// src/lib/agreement-opens.server.ts
var agreement_opens_server_exports = {};
__export(agreement_opens_server_exports, {
  isStaffRequest: () => isStaffRequest,
  loadAgreementOpens: () => loadAgreementOpens,
  recordAgreementOpen: () => recordAgreementOpen
});
async function sha256Hex(s2) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s2));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
function bearer(request) {
  const h = request?.headers?.get("authorization") ?? "";
  if (!h.startsWith("Bearer ")) return null;
  const t = h.slice(7).trim();
  return t || null;
}
async function isStaffRequest(admin2, request, getActor2 = async (id) => (await Promise.resolve().then(() => (init_roles_server(), roles_server_exports))).getActor(id)) {
  const token = bearer(request);
  if (!token) return false;
  try {
    const { data, error } = await admin2.auth.getUser(token);
    const userId = data?.user?.id;
    if (error || !userId) return false;
    return await getActor2(userId) != null;
  } catch {
    return false;
  }
}
async function recordAgreementOpen(admin2, input) {
  try {
    if (await isStaffRequest(admin2, input.request, input.getActor)) return "staff";
    const userAgent = (input.request?.headers?.get("user-agent") ?? "").slice(0, 400) || null;
    const session = input.sessionId && SIGN_SESSION_RE.test(input.sessionId) ? `s:${input.sessionId}` : `ua:${userAgent ?? "unknown"}`;
    const sessionHash = await sha256Hex(`${input.agreementId}:${session}`);
    const { data, error } = await admin2.rpc("record_agreement_open", {
      _agreement_id: input.agreementId,
      _recipient_id: input.recipientId ?? null,
      _session_hash: sessionHash,
      _user_agent: userAgent,
      _debounce_seconds: AGREEMENT_OPEN_DEBOUNCE_SECONDS
    });
    if (error) return "skipped";
    return data === true ? "counted" : "debounced";
  } catch {
    return "skipped";
  }
}
async function loadAgreementOpens(admin2, agreementIds) {
  const ids = [...new Set(agreementIds.filter(Boolean))];
  if (!ids.length) return /* @__PURE__ */ new Map();
  try {
    const { data, error } = await admin2.rpc("agreement_open_stats", { _agreement_ids: ids });
    if (error) return null;
    return opensByAgreement(data);
  } catch {
    return null;
  }
}
var init_agreement_opens_server = __esm({
  "src/lib/agreement-opens.server.ts"() {
    "use strict";
    init_agreement_opens();
  }
});

// src/lib/autopay-status.server.ts
var autopay_status_server_exports = {};
__export(autopay_status_server_exports, {
  loadRentalLedger: () => loadRentalLedger,
  rentalAutopayStatus: () => rentalAutopayStatus,
  syncAutopayNextCharge: () => syncAutopayNextCharge
});
async function loadRentalLedger(admin2, rentalId) {
  const { loadDailyRentPlans: loadDailyRentPlans2 } = await Promise.resolve().then(() => (init_daily_rent_plans_server(), daily_rent_plans_server_exports));
  const { LEDGER_PAYMENT_COLUMNS: LEDGER_PAYMENT_COLUMNS2, LEDGER_RENTAL_COLUMNS: LEDGER_RENTAL_COLUMNS2, ledgerPaymentFromRow: ledgerPaymentFromRow2, ledgerRentalFromRow: ledgerRentalFromRow2, ledgerToday: ledgerToday2, rentalLedger: rentalLedger2 } = await Promise.resolve().then(() => (init_rental_ledger(), rental_ledger_exports));
  const [{ data: lr }, { data: lp }, plans] = await Promise.all([
    admin2.from("rentals").select(LEDGER_RENTAL_COLUMNS2).eq("id", rentalId).maybeSingle(),
    admin2.from("payments").select(LEDGER_PAYMENT_COLUMNS2).eq("rental_id", rentalId).limit(1e3),
    loadDailyRentPlans2(admin2)
  ]);
  if (!lr) return null;
  return rentalLedger2({
    today: ledgerToday2(),
    rental: ledgerRentalFromRow2(lr),
    payments: (lp ?? []).map(ledgerPaymentFromRow2),
    dailyPlan: plans.get(rentalId) ?? null
  });
}
async function rentalAutopayStatus(admin2, rentalId) {
  const ledger = await loadRentalLedger(admin2, rentalId);
  if (!ledger) return null;
  return { autopay: ledger.autopay, nextCharge: ledger.nextCharge, cadence: ledger.cadence, dailyRate: ledger.dailyRate, nextRentDue: ledger.nextRentDue };
}
async function syncAutopayNextCharge(admin2, sub) {
  try {
    const id = typeof sub?.id === "string" ? sub.id : null;
    if (!id) return;
    const { nextChargeOnFromSubscription: nextChargeOnFromSubscription2 } = await Promise.resolve().then(() => (init_autopay_status(), autopay_status_exports));
    await admin2.from("rentals").update({ autopay_next_charge_on: nextChargeOnFromSubscription2(sub) }).eq("stripe_subscription_id", id);
  } catch (err) {
    console.error("[autopay-status] next charge sync failed", err);
  }
}
var init_autopay_status_server = __esm({
  "src/lib/autopay-status.server.ts"() {
    "use strict";
  }
});

// .bookings-actions-build/stub/react-start.js
var createServerFn = () => {
  const api = { middleware: () => api, inputValidator: (v) => (api._v = v, api), handler: (fn) => Object.assign(fn, { _validate: api._v }) };
  return api;
};

// .bookings-actions-build/stub/auth-middleware.js
var requireSupabaseAuth = {};

// node_modules/zod/v3/external.js
var external_exports = {};
__export(external_exports, {
  BRAND: () => BRAND,
  DIRTY: () => DIRTY,
  EMPTY_PATH: () => EMPTY_PATH,
  INVALID: () => INVALID,
  NEVER: () => NEVER,
  OK: () => OK,
  ParseStatus: () => ParseStatus,
  Schema: () => ZodType,
  ZodAny: () => ZodAny,
  ZodArray: () => ZodArray,
  ZodBigInt: () => ZodBigInt,
  ZodBoolean: () => ZodBoolean,
  ZodBranded: () => ZodBranded,
  ZodCatch: () => ZodCatch,
  ZodDate: () => ZodDate,
  ZodDefault: () => ZodDefault,
  ZodDiscriminatedUnion: () => ZodDiscriminatedUnion,
  ZodEffects: () => ZodEffects,
  ZodEnum: () => ZodEnum,
  ZodError: () => ZodError,
  ZodFirstPartyTypeKind: () => ZodFirstPartyTypeKind,
  ZodFunction: () => ZodFunction,
  ZodIntersection: () => ZodIntersection,
  ZodIssueCode: () => ZodIssueCode,
  ZodLazy: () => ZodLazy,
  ZodLiteral: () => ZodLiteral,
  ZodMap: () => ZodMap,
  ZodNaN: () => ZodNaN,
  ZodNativeEnum: () => ZodNativeEnum,
  ZodNever: () => ZodNever,
  ZodNull: () => ZodNull,
  ZodNullable: () => ZodNullable,
  ZodNumber: () => ZodNumber,
  ZodObject: () => ZodObject,
  ZodOptional: () => ZodOptional,
  ZodParsedType: () => ZodParsedType,
  ZodPipeline: () => ZodPipeline,
  ZodPromise: () => ZodPromise,
  ZodReadonly: () => ZodReadonly,
  ZodRecord: () => ZodRecord,
  ZodSchema: () => ZodType,
  ZodSet: () => ZodSet,
  ZodString: () => ZodString,
  ZodSymbol: () => ZodSymbol,
  ZodTransformer: () => ZodEffects,
  ZodTuple: () => ZodTuple,
  ZodType: () => ZodType,
  ZodUndefined: () => ZodUndefined,
  ZodUnion: () => ZodUnion,
  ZodUnknown: () => ZodUnknown,
  ZodVoid: () => ZodVoid,
  addIssueToContext: () => addIssueToContext,
  any: () => anyType,
  array: () => arrayType,
  bigint: () => bigIntType,
  boolean: () => booleanType,
  coerce: () => coerce,
  custom: () => custom,
  date: () => dateType,
  datetimeRegex: () => datetimeRegex,
  defaultErrorMap: () => en_default,
  discriminatedUnion: () => discriminatedUnionType,
  effect: () => effectsType,
  enum: () => enumType,
  function: () => functionType,
  getErrorMap: () => getErrorMap,
  getParsedType: () => getParsedType,
  instanceof: () => instanceOfType,
  intersection: () => intersectionType,
  isAborted: () => isAborted,
  isAsync: () => isAsync,
  isDirty: () => isDirty,
  isValid: () => isValid,
  late: () => late,
  lazy: () => lazyType,
  literal: () => literalType,
  makeIssue: () => makeIssue,
  map: () => mapType,
  nan: () => nanType,
  nativeEnum: () => nativeEnumType,
  never: () => neverType,
  null: () => nullType,
  nullable: () => nullableType,
  number: () => numberType,
  object: () => objectType,
  objectUtil: () => objectUtil,
  oboolean: () => oboolean,
  onumber: () => onumber,
  optional: () => optionalType,
  ostring: () => ostring,
  pipeline: () => pipelineType,
  preprocess: () => preprocessType,
  promise: () => promiseType,
  quotelessJson: () => quotelessJson,
  record: () => recordType,
  set: () => setType,
  setErrorMap: () => setErrorMap,
  strictObject: () => strictObjectType,
  string: () => stringType,
  symbol: () => symbolType,
  transformer: () => effectsType,
  tuple: () => tupleType,
  undefined: () => undefinedType,
  union: () => unionType,
  unknown: () => unknownType,
  util: () => util,
  void: () => voidType
});

// node_modules/zod/v3/helpers/util.js
var util;
(function(util2) {
  util2.assertEqual = (_) => {
  };
  function assertIs(_arg) {
  }
  util2.assertIs = assertIs;
  function assertNever(_x) {
    throw new Error();
  }
  util2.assertNever = assertNever;
  util2.arrayToEnum = (items) => {
    const obj = {};
    for (const item of items) {
      obj[item] = item;
    }
    return obj;
  };
  util2.getValidEnumValues = (obj) => {
    const validKeys = util2.objectKeys(obj).filter((k) => typeof obj[obj[k]] !== "number");
    const filtered = {};
    for (const k of validKeys) {
      filtered[k] = obj[k];
    }
    return util2.objectValues(filtered);
  };
  util2.objectValues = (obj) => {
    return util2.objectKeys(obj).map(function(e) {
      return obj[e];
    });
  };
  util2.objectKeys = typeof Object.keys === "function" ? (obj) => Object.keys(obj) : (object) => {
    const keys = [];
    for (const key in object) {
      if (Object.prototype.hasOwnProperty.call(object, key)) {
        keys.push(key);
      }
    }
    return keys;
  };
  util2.find = (arr, checker) => {
    for (const item of arr) {
      if (checker(item))
        return item;
    }
    return void 0;
  };
  util2.isInteger = typeof Number.isInteger === "function" ? (val) => Number.isInteger(val) : (val) => typeof val === "number" && Number.isFinite(val) && Math.floor(val) === val;
  function joinValues(array, separator = " | ") {
    return array.map((val) => typeof val === "string" ? `'${val}'` : val).join(separator);
  }
  util2.joinValues = joinValues;
  util2.jsonStringifyReplacer = (_, value) => {
    if (typeof value === "bigint") {
      return value.toString();
    }
    return value;
  };
})(util || (util = {}));
var objectUtil;
(function(objectUtil2) {
  objectUtil2.mergeShapes = (first, second) => {
    return {
      ...first,
      ...second
      // second overwrites first
    };
  };
})(objectUtil || (objectUtil = {}));
var ZodParsedType = util.arrayToEnum([
  "string",
  "nan",
  "number",
  "integer",
  "float",
  "boolean",
  "date",
  "bigint",
  "symbol",
  "function",
  "undefined",
  "null",
  "array",
  "object",
  "unknown",
  "promise",
  "void",
  "never",
  "map",
  "set"
]);
var getParsedType = (data) => {
  const t = typeof data;
  switch (t) {
    case "undefined":
      return ZodParsedType.undefined;
    case "string":
      return ZodParsedType.string;
    case "number":
      return Number.isNaN(data) ? ZodParsedType.nan : ZodParsedType.number;
    case "boolean":
      return ZodParsedType.boolean;
    case "function":
      return ZodParsedType.function;
    case "bigint":
      return ZodParsedType.bigint;
    case "symbol":
      return ZodParsedType.symbol;
    case "object":
      if (Array.isArray(data)) {
        return ZodParsedType.array;
      }
      if (data === null) {
        return ZodParsedType.null;
      }
      if (data.then && typeof data.then === "function" && data.catch && typeof data.catch === "function") {
        return ZodParsedType.promise;
      }
      if (typeof Map !== "undefined" && data instanceof Map) {
        return ZodParsedType.map;
      }
      if (typeof Set !== "undefined" && data instanceof Set) {
        return ZodParsedType.set;
      }
      if (typeof Date !== "undefined" && data instanceof Date) {
        return ZodParsedType.date;
      }
      return ZodParsedType.object;
    default:
      return ZodParsedType.unknown;
  }
};

// node_modules/zod/v3/ZodError.js
var ZodIssueCode = util.arrayToEnum([
  "invalid_type",
  "invalid_literal",
  "custom",
  "invalid_union",
  "invalid_union_discriminator",
  "invalid_enum_value",
  "unrecognized_keys",
  "invalid_arguments",
  "invalid_return_type",
  "invalid_date",
  "invalid_string",
  "too_small",
  "too_big",
  "invalid_intersection_types",
  "not_multiple_of",
  "not_finite"
]);
var quotelessJson = (obj) => {
  const json = JSON.stringify(obj, null, 2);
  return json.replace(/"([^"]+)":/g, "$1:");
};
var ZodError = class _ZodError extends Error {
  get errors() {
    return this.issues;
  }
  constructor(issues) {
    super();
    this.issues = [];
    this.addIssue = (sub) => {
      this.issues = [...this.issues, sub];
    };
    this.addIssues = (subs = []) => {
      this.issues = [...this.issues, ...subs];
    };
    const actualProto = new.target.prototype;
    if (Object.setPrototypeOf) {
      Object.setPrototypeOf(this, actualProto);
    } else {
      this.__proto__ = actualProto;
    }
    this.name = "ZodError";
    this.issues = issues;
  }
  format(_mapper) {
    const mapper = _mapper || function(issue) {
      return issue.message;
    };
    const fieldErrors = { _errors: [] };
    const processError = (error) => {
      for (const issue of error.issues) {
        if (issue.code === "invalid_union") {
          issue.unionErrors.map(processError);
        } else if (issue.code === "invalid_return_type") {
          processError(issue.returnTypeError);
        } else if (issue.code === "invalid_arguments") {
          processError(issue.argumentsError);
        } else if (issue.path.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < issue.path.length) {
            const el = issue.path[i];
            const terminal = i === issue.path.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    };
    processError(this);
    return fieldErrors;
  }
  static assert(value) {
    if (!(value instanceof _ZodError)) {
      throw new Error(`Not a ZodError: ${value}`);
    }
  }
  toString() {
    return this.message;
  }
  get message() {
    return JSON.stringify(this.issues, util.jsonStringifyReplacer, 2);
  }
  get isEmpty() {
    return this.issues.length === 0;
  }
  flatten(mapper = (issue) => issue.message) {
    const fieldErrors = {};
    const formErrors = [];
    for (const sub of this.issues) {
      if (sub.path.length > 0) {
        const firstEl = sub.path[0];
        fieldErrors[firstEl] = fieldErrors[firstEl] || [];
        fieldErrors[firstEl].push(mapper(sub));
      } else {
        formErrors.push(mapper(sub));
      }
    }
    return { formErrors, fieldErrors };
  }
  get formErrors() {
    return this.flatten();
  }
};
ZodError.create = (issues) => {
  const error = new ZodError(issues);
  return error;
};

// node_modules/zod/v3/locales/en.js
var errorMap = (issue, _ctx) => {
  let message;
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === ZodParsedType.undefined) {
        message = "Required";
      } else {
        message = `Expected ${issue.expected}, received ${issue.received}`;
      }
      break;
    case ZodIssueCode.invalid_literal:
      message = `Invalid literal value, expected ${JSON.stringify(issue.expected, util.jsonStringifyReplacer)}`;
      break;
    case ZodIssueCode.unrecognized_keys:
      message = `Unrecognized key(s) in object: ${util.joinValues(issue.keys, ", ")}`;
      break;
    case ZodIssueCode.invalid_union:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_union_discriminator:
      message = `Invalid discriminator value. Expected ${util.joinValues(issue.options)}`;
      break;
    case ZodIssueCode.invalid_enum_value:
      message = `Invalid enum value. Expected ${util.joinValues(issue.options)}, received '${issue.received}'`;
      break;
    case ZodIssueCode.invalid_arguments:
      message = `Invalid function arguments`;
      break;
    case ZodIssueCode.invalid_return_type:
      message = `Invalid function return type`;
      break;
    case ZodIssueCode.invalid_date:
      message = `Invalid date`;
      break;
    case ZodIssueCode.invalid_string:
      if (typeof issue.validation === "object") {
        if ("includes" in issue.validation) {
          message = `Invalid input: must include "${issue.validation.includes}"`;
          if (typeof issue.validation.position === "number") {
            message = `${message} at one or more positions greater than or equal to ${issue.validation.position}`;
          }
        } else if ("startsWith" in issue.validation) {
          message = `Invalid input: must start with "${issue.validation.startsWith}"`;
        } else if ("endsWith" in issue.validation) {
          message = `Invalid input: must end with "${issue.validation.endsWith}"`;
        } else {
          util.assertNever(issue.validation);
        }
      } else if (issue.validation !== "regex") {
        message = `Invalid ${issue.validation}`;
      } else {
        message = "Invalid";
      }
      break;
    case ZodIssueCode.too_small:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `more than`} ${issue.minimum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? "exactly" : issue.inclusive ? `at least` : `over`} ${issue.minimum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "bigint")
        message = `Number must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${issue.minimum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly equal to ` : issue.inclusive ? `greater than or equal to ` : `greater than `}${new Date(Number(issue.minimum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.too_big:
      if (issue.type === "array")
        message = `Array must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `less than`} ${issue.maximum} element(s)`;
      else if (issue.type === "string")
        message = `String must contain ${issue.exact ? `exactly` : issue.inclusive ? `at most` : `under`} ${issue.maximum} character(s)`;
      else if (issue.type === "number")
        message = `Number must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "bigint")
        message = `BigInt must be ${issue.exact ? `exactly` : issue.inclusive ? `less than or equal to` : `less than`} ${issue.maximum}`;
      else if (issue.type === "date")
        message = `Date must be ${issue.exact ? `exactly` : issue.inclusive ? `smaller than or equal to` : `smaller than`} ${new Date(Number(issue.maximum))}`;
      else
        message = "Invalid input";
      break;
    case ZodIssueCode.custom:
      message = `Invalid input`;
      break;
    case ZodIssueCode.invalid_intersection_types:
      message = `Intersection results could not be merged`;
      break;
    case ZodIssueCode.not_multiple_of:
      message = `Number must be a multiple of ${issue.multipleOf}`;
      break;
    case ZodIssueCode.not_finite:
      message = "Number must be finite";
      break;
    default:
      message = _ctx.defaultError;
      util.assertNever(issue);
  }
  return { message };
};
var en_default = errorMap;

// node_modules/zod/v3/errors.js
var overrideErrorMap = en_default;
function setErrorMap(map) {
  overrideErrorMap = map;
}
function getErrorMap() {
  return overrideErrorMap;
}

// node_modules/zod/v3/helpers/parseUtil.js
var makeIssue = (params) => {
  const { data, path, errorMaps, issueData } = params;
  const fullPath = [...path, ...issueData.path || []];
  const fullIssue = {
    ...issueData,
    path: fullPath
  };
  if (issueData.message !== void 0) {
    return {
      ...issueData,
      path: fullPath,
      message: issueData.message
    };
  }
  let errorMessage = "";
  const maps = errorMaps.filter((m) => !!m).slice().reverse();
  for (const map of maps) {
    errorMessage = map(fullIssue, { data, defaultError: errorMessage }).message;
  }
  return {
    ...issueData,
    path: fullPath,
    message: errorMessage
  };
};
var EMPTY_PATH = [];
function addIssueToContext(ctx, issueData) {
  const overrideMap = getErrorMap();
  const issue = makeIssue({
    issueData,
    data: ctx.data,
    path: ctx.path,
    errorMaps: [
      ctx.common.contextualErrorMap,
      // contextual error map is first priority
      ctx.schemaErrorMap,
      // then schema-bound map if available
      overrideMap,
      // then global override map
      overrideMap === en_default ? void 0 : en_default
      // then global default map
    ].filter((x) => !!x)
  });
  ctx.common.issues.push(issue);
}
var ParseStatus = class _ParseStatus {
  constructor() {
    this.value = "valid";
  }
  dirty() {
    if (this.value === "valid")
      this.value = "dirty";
  }
  abort() {
    if (this.value !== "aborted")
      this.value = "aborted";
  }
  static mergeArray(status3, results) {
    const arrayValue = [];
    for (const s2 of results) {
      if (s2.status === "aborted")
        return INVALID;
      if (s2.status === "dirty")
        status3.dirty();
      arrayValue.push(s2.value);
    }
    return { status: status3.value, value: arrayValue };
  }
  static async mergeObjectAsync(status3, pairs) {
    const syncPairs = [];
    for (const pair of pairs) {
      const key = await pair.key;
      const value = await pair.value;
      syncPairs.push({
        key,
        value
      });
    }
    return _ParseStatus.mergeObjectSync(status3, syncPairs);
  }
  static mergeObjectSync(status3, pairs) {
    const finalObject = {};
    for (const pair of pairs) {
      const { key, value } = pair;
      if (key.status === "aborted")
        return INVALID;
      if (value.status === "aborted")
        return INVALID;
      if (key.status === "dirty")
        status3.dirty();
      if (value.status === "dirty")
        status3.dirty();
      if (key.value !== "__proto__" && (typeof value.value !== "undefined" || pair.alwaysSet)) {
        finalObject[key.value] = value.value;
      }
    }
    return { status: status3.value, value: finalObject };
  }
};
var INVALID = Object.freeze({
  status: "aborted"
});
var DIRTY = (value) => ({ status: "dirty", value });
var OK = (value) => ({ status: "valid", value });
var isAborted = (x) => x.status === "aborted";
var isDirty = (x) => x.status === "dirty";
var isValid = (x) => x.status === "valid";
var isAsync = (x) => typeof Promise !== "undefined" && x instanceof Promise;

// node_modules/zod/v3/helpers/errorUtil.js
var errorUtil;
(function(errorUtil2) {
  errorUtil2.errToObj = (message) => typeof message === "string" ? { message } : message || {};
  errorUtil2.toString = (message) => typeof message === "string" ? message : message?.message;
})(errorUtil || (errorUtil = {}));

// node_modules/zod/v3/types.js
var ParseInputLazyPath = class {
  constructor(parent, value, path, key) {
    this._cachedPath = [];
    this.parent = parent;
    this.data = value;
    this._path = path;
    this._key = key;
  }
  get path() {
    if (!this._cachedPath.length) {
      if (Array.isArray(this._key)) {
        this._cachedPath.push(...this._path, ...this._key);
      } else {
        this._cachedPath.push(...this._path, this._key);
      }
    }
    return this._cachedPath;
  }
};
var handleResult = (ctx, result) => {
  if (isValid(result)) {
    return { success: true, data: result.value };
  } else {
    if (!ctx.common.issues.length) {
      throw new Error("Validation failed but no issues detected.");
    }
    return {
      success: false,
      get error() {
        if (this._error)
          return this._error;
        const error = new ZodError(ctx.common.issues);
        this._error = error;
        return this._error;
      }
    };
  }
};
function processCreateParams(params) {
  if (!params)
    return {};
  const { errorMap: errorMap2, invalid_type_error, required_error, description } = params;
  if (errorMap2 && (invalid_type_error || required_error)) {
    throw new Error(`Can't use "invalid_type_error" or "required_error" in conjunction with custom error map.`);
  }
  if (errorMap2)
    return { errorMap: errorMap2, description };
  const customMap = (iss, ctx) => {
    const { message } = params;
    if (iss.code === "invalid_enum_value") {
      return { message: message ?? ctx.defaultError };
    }
    if (typeof ctx.data === "undefined") {
      return { message: message ?? required_error ?? ctx.defaultError };
    }
    if (iss.code !== "invalid_type")
      return { message: ctx.defaultError };
    return { message: message ?? invalid_type_error ?? ctx.defaultError };
  };
  return { errorMap: customMap, description };
}
var ZodType = class {
  get description() {
    return this._def.description;
  }
  _getType(input) {
    return getParsedType(input.data);
  }
  _getOrReturnCtx(input, ctx) {
    return ctx || {
      common: input.parent.common,
      data: input.data,
      parsedType: getParsedType(input.data),
      schemaErrorMap: this._def.errorMap,
      path: input.path,
      parent: input.parent
    };
  }
  _processInputParams(input) {
    return {
      status: new ParseStatus(),
      ctx: {
        common: input.parent.common,
        data: input.data,
        parsedType: getParsedType(input.data),
        schemaErrorMap: this._def.errorMap,
        path: input.path,
        parent: input.parent
      }
    };
  }
  _parseSync(input) {
    const result = this._parse(input);
    if (isAsync(result)) {
      throw new Error("Synchronous parse encountered promise.");
    }
    return result;
  }
  _parseAsync(input) {
    const result = this._parse(input);
    return Promise.resolve(result);
  }
  parse(data, params) {
    const result = this.safeParse(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  safeParse(data, params) {
    const ctx = {
      common: {
        issues: [],
        async: params?.async ?? false,
        contextualErrorMap: params?.errorMap
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const result = this._parseSync({ data, path: ctx.path, parent: ctx });
    return handleResult(ctx, result);
  }
  "~validate"(data) {
    const ctx = {
      common: {
        issues: [],
        async: !!this["~standard"].async
      },
      path: [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    if (!this["~standard"].async) {
      try {
        const result = this._parseSync({ data, path: [], parent: ctx });
        return isValid(result) ? {
          value: result.value
        } : {
          issues: ctx.common.issues
        };
      } catch (err) {
        if (err?.message?.toLowerCase()?.includes("encountered")) {
          this["~standard"].async = true;
        }
        ctx.common = {
          issues: [],
          async: true
        };
      }
    }
    return this._parseAsync({ data, path: [], parent: ctx }).then((result) => isValid(result) ? {
      value: result.value
    } : {
      issues: ctx.common.issues
    });
  }
  async parseAsync(data, params) {
    const result = await this.safeParseAsync(data, params);
    if (result.success)
      return result.data;
    throw result.error;
  }
  async safeParseAsync(data, params) {
    const ctx = {
      common: {
        issues: [],
        contextualErrorMap: params?.errorMap,
        async: true
      },
      path: params?.path || [],
      schemaErrorMap: this._def.errorMap,
      parent: null,
      data,
      parsedType: getParsedType(data)
    };
    const maybeAsyncResult = this._parse({ data, path: ctx.path, parent: ctx });
    const result = await (isAsync(maybeAsyncResult) ? maybeAsyncResult : Promise.resolve(maybeAsyncResult));
    return handleResult(ctx, result);
  }
  refine(check, message) {
    const getIssueProperties = (val) => {
      if (typeof message === "string" || typeof message === "undefined") {
        return { message };
      } else if (typeof message === "function") {
        return message(val);
      } else {
        return message;
      }
    };
    return this._refinement((val, ctx) => {
      const result = check(val);
      const setError = () => ctx.addIssue({
        code: ZodIssueCode.custom,
        ...getIssueProperties(val)
      });
      if (typeof Promise !== "undefined" && result instanceof Promise) {
        return result.then((data) => {
          if (!data) {
            setError();
            return false;
          } else {
            return true;
          }
        });
      }
      if (!result) {
        setError();
        return false;
      } else {
        return true;
      }
    });
  }
  refinement(check, refinementData) {
    return this._refinement((val, ctx) => {
      if (!check(val)) {
        ctx.addIssue(typeof refinementData === "function" ? refinementData(val, ctx) : refinementData);
        return false;
      } else {
        return true;
      }
    });
  }
  _refinement(refinement) {
    return new ZodEffects({
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "refinement", refinement }
    });
  }
  superRefine(refinement) {
    return this._refinement(refinement);
  }
  constructor(def) {
    this.spa = this.safeParseAsync;
    this._def = def;
    this.parse = this.parse.bind(this);
    this.safeParse = this.safeParse.bind(this);
    this.parseAsync = this.parseAsync.bind(this);
    this.safeParseAsync = this.safeParseAsync.bind(this);
    this.spa = this.spa.bind(this);
    this.refine = this.refine.bind(this);
    this.refinement = this.refinement.bind(this);
    this.superRefine = this.superRefine.bind(this);
    this.optional = this.optional.bind(this);
    this.nullable = this.nullable.bind(this);
    this.nullish = this.nullish.bind(this);
    this.array = this.array.bind(this);
    this.promise = this.promise.bind(this);
    this.or = this.or.bind(this);
    this.and = this.and.bind(this);
    this.transform = this.transform.bind(this);
    this.brand = this.brand.bind(this);
    this.default = this.default.bind(this);
    this.catch = this.catch.bind(this);
    this.describe = this.describe.bind(this);
    this.pipe = this.pipe.bind(this);
    this.readonly = this.readonly.bind(this);
    this.isNullable = this.isNullable.bind(this);
    this.isOptional = this.isOptional.bind(this);
    this["~standard"] = {
      version: 1,
      vendor: "zod",
      validate: (data) => this["~validate"](data)
    };
  }
  optional() {
    return ZodOptional.create(this, this._def);
  }
  nullable() {
    return ZodNullable.create(this, this._def);
  }
  nullish() {
    return this.nullable().optional();
  }
  array() {
    return ZodArray.create(this);
  }
  promise() {
    return ZodPromise.create(this, this._def);
  }
  or(option) {
    return ZodUnion.create([this, option], this._def);
  }
  and(incoming) {
    return ZodIntersection.create(this, incoming, this._def);
  }
  transform(transform) {
    return new ZodEffects({
      ...processCreateParams(this._def),
      schema: this,
      typeName: ZodFirstPartyTypeKind.ZodEffects,
      effect: { type: "transform", transform }
    });
  }
  default(def) {
    const defaultValueFunc = typeof def === "function" ? def : () => def;
    return new ZodDefault({
      ...processCreateParams(this._def),
      innerType: this,
      defaultValue: defaultValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodDefault
    });
  }
  brand() {
    return new ZodBranded({
      typeName: ZodFirstPartyTypeKind.ZodBranded,
      type: this,
      ...processCreateParams(this._def)
    });
  }
  catch(def) {
    const catchValueFunc = typeof def === "function" ? def : () => def;
    return new ZodCatch({
      ...processCreateParams(this._def),
      innerType: this,
      catchValue: catchValueFunc,
      typeName: ZodFirstPartyTypeKind.ZodCatch
    });
  }
  describe(description) {
    const This = this.constructor;
    return new This({
      ...this._def,
      description
    });
  }
  pipe(target) {
    return ZodPipeline.create(this, target);
  }
  readonly() {
    return ZodReadonly.create(this);
  }
  isOptional() {
    return this.safeParse(void 0).success;
  }
  isNullable() {
    return this.safeParse(null).success;
  }
};
var cuidRegex = /^c[^\s-]{8,}$/i;
var cuid2Regex = /^[0-9a-z]+$/;
var ulidRegex = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
var uuidRegex = /^[0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12}$/i;
var nanoidRegex = /^[a-z0-9_-]{21}$/i;
var jwtRegex = /^[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/;
var durationRegex = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/;
var emailRegex = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-\.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9\-]*\.)+[A-Z]{2,}$/i;
var _emojiRegex = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
var emojiRegex;
var ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv4CidrRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/(3[0-2]|[12]?[0-9])$/;
var ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;
var ipv6CidrRegex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64Regex = /^([0-9a-zA-Z+/]{4})*(([0-9a-zA-Z+/]{2}==)|([0-9a-zA-Z+/]{3}=))?$/;
var base64urlRegex = /^([0-9a-zA-Z-_]{4})*(([0-9a-zA-Z-_]{2}(==)?)|([0-9a-zA-Z-_]{3}(=)?))?$/;
var dateRegexSource = `((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))`;
var dateRegex = new RegExp(`^${dateRegexSource}$`);
function timeRegexSource(args) {
  let secondsRegexSource = `[0-5]\\d`;
  if (args.precision) {
    secondsRegexSource = `${secondsRegexSource}\\.\\d{${args.precision}}`;
  } else if (args.precision == null) {
    secondsRegexSource = `${secondsRegexSource}(\\.\\d+)?`;
  }
  const secondsQuantifier = args.precision ? "+" : "?";
  return `([01]\\d|2[0-3]):[0-5]\\d(:${secondsRegexSource})${secondsQuantifier}`;
}
function timeRegex(args) {
  return new RegExp(`^${timeRegexSource(args)}$`);
}
function datetimeRegex(args) {
  let regex = `${dateRegexSource}T${timeRegexSource(args)}`;
  const opts = [];
  opts.push(args.local ? `Z?` : `Z`);
  if (args.offset)
    opts.push(`([+-]\\d{2}:?\\d{2})`);
  regex = `${regex}(${opts.join("|")})`;
  return new RegExp(`^${regex}$`);
}
function isValidIP(ip, version) {
  if ((version === "v4" || !version) && ipv4Regex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6Regex.test(ip)) {
    return true;
  }
  return false;
}
function isValidJWT(jwt, alg) {
  if (!jwtRegex.test(jwt))
    return false;
  try {
    const [header] = jwt.split(".");
    if (!header)
      return false;
    const base64 = header.replace(/-/g, "+").replace(/_/g, "/").padEnd(header.length + (4 - header.length % 4) % 4, "=");
    const decoded = JSON.parse(atob(base64));
    if (typeof decoded !== "object" || decoded === null)
      return false;
    if ("typ" in decoded && decoded?.typ !== "JWT")
      return false;
    if (!decoded.alg)
      return false;
    if (alg && decoded.alg !== alg)
      return false;
    return true;
  } catch {
    return false;
  }
}
function isValidCidr(ip, version) {
  if ((version === "v4" || !version) && ipv4CidrRegex.test(ip)) {
    return true;
  }
  if ((version === "v6" || !version) && ipv6CidrRegex.test(ip)) {
    return true;
  }
  return false;
}
var ZodString = class _ZodString extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = String(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.string) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.string,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const status3 = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.length < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.length > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "string",
            inclusive: true,
            exact: false,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "length") {
        const tooBig = input.data.length > check.value;
        const tooSmall = input.data.length < check.value;
        if (tooBig || tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          if (tooBig) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_big,
              maximum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          } else if (tooSmall) {
            addIssueToContext(ctx, {
              code: ZodIssueCode.too_small,
              minimum: check.value,
              type: "string",
              inclusive: true,
              exact: true,
              message: check.message
            });
          }
          status3.dirty();
        }
      } else if (check.kind === "email") {
        if (!emailRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "email",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "emoji") {
        if (!emojiRegex) {
          emojiRegex = new RegExp(_emojiRegex, "u");
        }
        if (!emojiRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "emoji",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "uuid") {
        if (!uuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "uuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "nanoid") {
        if (!nanoidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "nanoid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "cuid") {
        if (!cuidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "cuid2") {
        if (!cuid2Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cuid2",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "ulid") {
        if (!ulidRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ulid",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "url") {
        try {
          new URL(input.data);
        } catch {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "regex") {
        check.regex.lastIndex = 0;
        const testResult = check.regex.test(input.data);
        if (!testResult) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "regex",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "trim") {
        input.data = input.data.trim();
      } else if (check.kind === "includes") {
        if (!input.data.includes(check.value, check.position)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { includes: check.value, position: check.position },
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "toLowerCase") {
        input.data = input.data.toLowerCase();
      } else if (check.kind === "toUpperCase") {
        input.data = input.data.toUpperCase();
      } else if (check.kind === "startsWith") {
        if (!input.data.startsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { startsWith: check.value },
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "endsWith") {
        if (!input.data.endsWith(check.value)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: { endsWith: check.value },
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "datetime") {
        const regex = datetimeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "datetime",
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "date") {
        const regex = dateRegex;
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "date",
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "time") {
        const regex = timeRegex(check);
        if (!regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_string,
            validation: "time",
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "duration") {
        if (!durationRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "duration",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "ip") {
        if (!isValidIP(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "ip",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "jwt") {
        if (!isValidJWT(input.data, check.alg)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "jwt",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "cidr") {
        if (!isValidCidr(input.data, check.version)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "cidr",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "base64") {
        if (!base64Regex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "base64url") {
        if (!base64urlRegex.test(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            validation: "base64url",
            code: ZodIssueCode.invalid_string,
            message: check.message
          });
          status3.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status3.value, value: input.data };
  }
  _regex(regex, validation, message) {
    return this.refinement((data) => regex.test(data), {
      validation,
      code: ZodIssueCode.invalid_string,
      ...errorUtil.errToObj(message)
    });
  }
  _addCheck(check) {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  email(message) {
    return this._addCheck({ kind: "email", ...errorUtil.errToObj(message) });
  }
  url(message) {
    return this._addCheck({ kind: "url", ...errorUtil.errToObj(message) });
  }
  emoji(message) {
    return this._addCheck({ kind: "emoji", ...errorUtil.errToObj(message) });
  }
  uuid(message) {
    return this._addCheck({ kind: "uuid", ...errorUtil.errToObj(message) });
  }
  nanoid(message) {
    return this._addCheck({ kind: "nanoid", ...errorUtil.errToObj(message) });
  }
  cuid(message) {
    return this._addCheck({ kind: "cuid", ...errorUtil.errToObj(message) });
  }
  cuid2(message) {
    return this._addCheck({ kind: "cuid2", ...errorUtil.errToObj(message) });
  }
  ulid(message) {
    return this._addCheck({ kind: "ulid", ...errorUtil.errToObj(message) });
  }
  base64(message) {
    return this._addCheck({ kind: "base64", ...errorUtil.errToObj(message) });
  }
  base64url(message) {
    return this._addCheck({
      kind: "base64url",
      ...errorUtil.errToObj(message)
    });
  }
  jwt(options) {
    return this._addCheck({ kind: "jwt", ...errorUtil.errToObj(options) });
  }
  ip(options) {
    return this._addCheck({ kind: "ip", ...errorUtil.errToObj(options) });
  }
  cidr(options) {
    return this._addCheck({ kind: "cidr", ...errorUtil.errToObj(options) });
  }
  datetime(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "datetime",
        precision: null,
        offset: false,
        local: false,
        message: options
      });
    }
    return this._addCheck({
      kind: "datetime",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      offset: options?.offset ?? false,
      local: options?.local ?? false,
      ...errorUtil.errToObj(options?.message)
    });
  }
  date(message) {
    return this._addCheck({ kind: "date", message });
  }
  time(options) {
    if (typeof options === "string") {
      return this._addCheck({
        kind: "time",
        precision: null,
        message: options
      });
    }
    return this._addCheck({
      kind: "time",
      precision: typeof options?.precision === "undefined" ? null : options?.precision,
      ...errorUtil.errToObj(options?.message)
    });
  }
  duration(message) {
    return this._addCheck({ kind: "duration", ...errorUtil.errToObj(message) });
  }
  regex(regex, message) {
    return this._addCheck({
      kind: "regex",
      regex,
      ...errorUtil.errToObj(message)
    });
  }
  includes(value, options) {
    return this._addCheck({
      kind: "includes",
      value,
      position: options?.position,
      ...errorUtil.errToObj(options?.message)
    });
  }
  startsWith(value, message) {
    return this._addCheck({
      kind: "startsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  endsWith(value, message) {
    return this._addCheck({
      kind: "endsWith",
      value,
      ...errorUtil.errToObj(message)
    });
  }
  min(minLength, message) {
    return this._addCheck({
      kind: "min",
      value: minLength,
      ...errorUtil.errToObj(message)
    });
  }
  max(maxLength, message) {
    return this._addCheck({
      kind: "max",
      value: maxLength,
      ...errorUtil.errToObj(message)
    });
  }
  length(len, message) {
    return this._addCheck({
      kind: "length",
      value: len,
      ...errorUtil.errToObj(message)
    });
  }
  /**
   * Equivalent to `.min(1)`
   */
  nonempty(message) {
    return this.min(1, errorUtil.errToObj(message));
  }
  trim() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "trim" }]
    });
  }
  toLowerCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toLowerCase" }]
    });
  }
  toUpperCase() {
    return new _ZodString({
      ...this._def,
      checks: [...this._def.checks, { kind: "toUpperCase" }]
    });
  }
  get isDatetime() {
    return !!this._def.checks.find((ch) => ch.kind === "datetime");
  }
  get isDate() {
    return !!this._def.checks.find((ch) => ch.kind === "date");
  }
  get isTime() {
    return !!this._def.checks.find((ch) => ch.kind === "time");
  }
  get isDuration() {
    return !!this._def.checks.find((ch) => ch.kind === "duration");
  }
  get isEmail() {
    return !!this._def.checks.find((ch) => ch.kind === "email");
  }
  get isURL() {
    return !!this._def.checks.find((ch) => ch.kind === "url");
  }
  get isEmoji() {
    return !!this._def.checks.find((ch) => ch.kind === "emoji");
  }
  get isUUID() {
    return !!this._def.checks.find((ch) => ch.kind === "uuid");
  }
  get isNANOID() {
    return !!this._def.checks.find((ch) => ch.kind === "nanoid");
  }
  get isCUID() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid");
  }
  get isCUID2() {
    return !!this._def.checks.find((ch) => ch.kind === "cuid2");
  }
  get isULID() {
    return !!this._def.checks.find((ch) => ch.kind === "ulid");
  }
  get isIP() {
    return !!this._def.checks.find((ch) => ch.kind === "ip");
  }
  get isCIDR() {
    return !!this._def.checks.find((ch) => ch.kind === "cidr");
  }
  get isBase64() {
    return !!this._def.checks.find((ch) => ch.kind === "base64");
  }
  get isBase64url() {
    return !!this._def.checks.find((ch) => ch.kind === "base64url");
  }
  get minLength() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxLength() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodString.create = (params) => {
  return new ZodString({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodString,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
function floatSafeRemainder(val, step) {
  const valDecCount = (val.toString().split(".")[1] || "").length;
  const stepDecCount = (step.toString().split(".")[1] || "").length;
  const decCount = valDecCount > stepDecCount ? valDecCount : stepDecCount;
  const valInt = Number.parseInt(val.toFixed(decCount).replace(".", ""));
  const stepInt = Number.parseInt(step.toFixed(decCount).replace(".", ""));
  return valInt % stepInt / 10 ** decCount;
}
var ZodNumber = class _ZodNumber extends ZodType {
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
    this.step = this.multipleOf;
  }
  _parse(input) {
    if (this._def.coerce) {
      input.data = Number(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.number) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.number,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    let ctx = void 0;
    const status3 = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "int") {
        if (!util.isInteger(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.invalid_type,
            expected: "integer",
            received: "float",
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            minimum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            maximum: check.value,
            type: "number",
            inclusive: check.inclusive,
            exact: false,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (floatSafeRemainder(input.data, check.value) !== 0) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "finite") {
        if (!Number.isFinite(input.data)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_finite,
            message: check.message
          });
          status3.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status3.value, value: input.data };
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodNumber({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodNumber({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  int(message) {
    return this._addCheck({
      kind: "int",
      message: errorUtil.toString(message)
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: 0,
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  finite(message) {
    return this._addCheck({
      kind: "finite",
      message: errorUtil.toString(message)
    });
  }
  safe(message) {
    return this._addCheck({
      kind: "min",
      inclusive: true,
      value: Number.MIN_SAFE_INTEGER,
      message: errorUtil.toString(message)
    })._addCheck({
      kind: "max",
      inclusive: true,
      value: Number.MAX_SAFE_INTEGER,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
  get isInt() {
    return !!this._def.checks.find((ch) => ch.kind === "int" || ch.kind === "multipleOf" && util.isInteger(ch.value));
  }
  get isFinite() {
    let max = null;
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "finite" || ch.kind === "int" || ch.kind === "multipleOf") {
        return true;
      } else if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      } else if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return Number.isFinite(min) && Number.isFinite(max);
  }
};
ZodNumber.create = (params) => {
  return new ZodNumber({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodNumber,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodBigInt = class _ZodBigInt extends ZodType {
  constructor() {
    super(...arguments);
    this.min = this.gte;
    this.max = this.lte;
  }
  _parse(input) {
    if (this._def.coerce) {
      try {
        input.data = BigInt(input.data);
      } catch {
        return this._getInvalidInput(input);
      }
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.bigint) {
      return this._getInvalidInput(input);
    }
    let ctx = void 0;
    const status3 = new ParseStatus();
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        const tooSmall = check.inclusive ? input.data < check.value : input.data <= check.value;
        if (tooSmall) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            type: "bigint",
            minimum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "max") {
        const tooBig = check.inclusive ? input.data > check.value : input.data >= check.value;
        if (tooBig) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            type: "bigint",
            maximum: check.value,
            inclusive: check.inclusive,
            message: check.message
          });
          status3.dirty();
        }
      } else if (check.kind === "multipleOf") {
        if (input.data % check.value !== BigInt(0)) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.not_multiple_of,
            multipleOf: check.value,
            message: check.message
          });
          status3.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return { status: status3.value, value: input.data };
  }
  _getInvalidInput(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.bigint,
      received: ctx.parsedType
    });
    return INVALID;
  }
  gte(value, message) {
    return this.setLimit("min", value, true, errorUtil.toString(message));
  }
  gt(value, message) {
    return this.setLimit("min", value, false, errorUtil.toString(message));
  }
  lte(value, message) {
    return this.setLimit("max", value, true, errorUtil.toString(message));
  }
  lt(value, message) {
    return this.setLimit("max", value, false, errorUtil.toString(message));
  }
  setLimit(kind, value, inclusive, message) {
    return new _ZodBigInt({
      ...this._def,
      checks: [
        ...this._def.checks,
        {
          kind,
          value,
          inclusive,
          message: errorUtil.toString(message)
        }
      ]
    });
  }
  _addCheck(check) {
    return new _ZodBigInt({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  positive(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  negative(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: false,
      message: errorUtil.toString(message)
    });
  }
  nonpositive(message) {
    return this._addCheck({
      kind: "max",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  nonnegative(message) {
    return this._addCheck({
      kind: "min",
      value: BigInt(0),
      inclusive: true,
      message: errorUtil.toString(message)
    });
  }
  multipleOf(value, message) {
    return this._addCheck({
      kind: "multipleOf",
      value,
      message: errorUtil.toString(message)
    });
  }
  get minValue() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min;
  }
  get maxValue() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max;
  }
};
ZodBigInt.create = (params) => {
  return new ZodBigInt({
    checks: [],
    typeName: ZodFirstPartyTypeKind.ZodBigInt,
    coerce: params?.coerce ?? false,
    ...processCreateParams(params)
  });
};
var ZodBoolean = class extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = Boolean(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.boolean) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.boolean,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodBoolean.create = (params) => {
  return new ZodBoolean({
    typeName: ZodFirstPartyTypeKind.ZodBoolean,
    coerce: params?.coerce || false,
    ...processCreateParams(params)
  });
};
var ZodDate = class _ZodDate extends ZodType {
  _parse(input) {
    if (this._def.coerce) {
      input.data = new Date(input.data);
    }
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.date) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.date,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    if (Number.isNaN(input.data.getTime())) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_date
      });
      return INVALID;
    }
    const status3 = new ParseStatus();
    let ctx = void 0;
    for (const check of this._def.checks) {
      if (check.kind === "min") {
        if (input.data.getTime() < check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_small,
            message: check.message,
            inclusive: true,
            exact: false,
            minimum: check.value,
            type: "date"
          });
          status3.dirty();
        }
      } else if (check.kind === "max") {
        if (input.data.getTime() > check.value) {
          ctx = this._getOrReturnCtx(input, ctx);
          addIssueToContext(ctx, {
            code: ZodIssueCode.too_big,
            message: check.message,
            inclusive: true,
            exact: false,
            maximum: check.value,
            type: "date"
          });
          status3.dirty();
        }
      } else {
        util.assertNever(check);
      }
    }
    return {
      status: status3.value,
      value: new Date(input.data.getTime())
    };
  }
  _addCheck(check) {
    return new _ZodDate({
      ...this._def,
      checks: [...this._def.checks, check]
    });
  }
  min(minDate, message) {
    return this._addCheck({
      kind: "min",
      value: minDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  max(maxDate, message) {
    return this._addCheck({
      kind: "max",
      value: maxDate.getTime(),
      message: errorUtil.toString(message)
    });
  }
  get minDate() {
    let min = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "min") {
        if (min === null || ch.value > min)
          min = ch.value;
      }
    }
    return min != null ? new Date(min) : null;
  }
  get maxDate() {
    let max = null;
    for (const ch of this._def.checks) {
      if (ch.kind === "max") {
        if (max === null || ch.value < max)
          max = ch.value;
      }
    }
    return max != null ? new Date(max) : null;
  }
};
ZodDate.create = (params) => {
  return new ZodDate({
    checks: [],
    coerce: params?.coerce || false,
    typeName: ZodFirstPartyTypeKind.ZodDate,
    ...processCreateParams(params)
  });
};
var ZodSymbol = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.symbol) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.symbol,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodSymbol.create = (params) => {
  return new ZodSymbol({
    typeName: ZodFirstPartyTypeKind.ZodSymbol,
    ...processCreateParams(params)
  });
};
var ZodUndefined = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.undefined,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodUndefined.create = (params) => {
  return new ZodUndefined({
    typeName: ZodFirstPartyTypeKind.ZodUndefined,
    ...processCreateParams(params)
  });
};
var ZodNull = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.null) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.null,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodNull.create = (params) => {
  return new ZodNull({
    typeName: ZodFirstPartyTypeKind.ZodNull,
    ...processCreateParams(params)
  });
};
var ZodAny = class extends ZodType {
  constructor() {
    super(...arguments);
    this._any = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodAny.create = (params) => {
  return new ZodAny({
    typeName: ZodFirstPartyTypeKind.ZodAny,
    ...processCreateParams(params)
  });
};
var ZodUnknown = class extends ZodType {
  constructor() {
    super(...arguments);
    this._unknown = true;
  }
  _parse(input) {
    return OK(input.data);
  }
};
ZodUnknown.create = (params) => {
  return new ZodUnknown({
    typeName: ZodFirstPartyTypeKind.ZodUnknown,
    ...processCreateParams(params)
  });
};
var ZodNever = class extends ZodType {
  _parse(input) {
    const ctx = this._getOrReturnCtx(input);
    addIssueToContext(ctx, {
      code: ZodIssueCode.invalid_type,
      expected: ZodParsedType.never,
      received: ctx.parsedType
    });
    return INVALID;
  }
};
ZodNever.create = (params) => {
  return new ZodNever({
    typeName: ZodFirstPartyTypeKind.ZodNever,
    ...processCreateParams(params)
  });
};
var ZodVoid = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.undefined) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.void,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return OK(input.data);
  }
};
ZodVoid.create = (params) => {
  return new ZodVoid({
    typeName: ZodFirstPartyTypeKind.ZodVoid,
    ...processCreateParams(params)
  });
};
var ZodArray = class _ZodArray extends ZodType {
  _parse(input) {
    const { ctx, status: status3 } = this._processInputParams(input);
    const def = this._def;
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (def.exactLength !== null) {
      const tooBig = ctx.data.length > def.exactLength.value;
      const tooSmall = ctx.data.length < def.exactLength.value;
      if (tooBig || tooSmall) {
        addIssueToContext(ctx, {
          code: tooBig ? ZodIssueCode.too_big : ZodIssueCode.too_small,
          minimum: tooSmall ? def.exactLength.value : void 0,
          maximum: tooBig ? def.exactLength.value : void 0,
          type: "array",
          inclusive: true,
          exact: true,
          message: def.exactLength.message
        });
        status3.dirty();
      }
    }
    if (def.minLength !== null) {
      if (ctx.data.length < def.minLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.minLength.message
        });
        status3.dirty();
      }
    }
    if (def.maxLength !== null) {
      if (ctx.data.length > def.maxLength.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxLength.value,
          type: "array",
          inclusive: true,
          exact: false,
          message: def.maxLength.message
        });
        status3.dirty();
      }
    }
    if (ctx.common.async) {
      return Promise.all([...ctx.data].map((item, i) => {
        return def.type._parseAsync(new ParseInputLazyPath(ctx, item, ctx.path, i));
      })).then((result2) => {
        return ParseStatus.mergeArray(status3, result2);
      });
    }
    const result = [...ctx.data].map((item, i) => {
      return def.type._parseSync(new ParseInputLazyPath(ctx, item, ctx.path, i));
    });
    return ParseStatus.mergeArray(status3, result);
  }
  get element() {
    return this._def.type;
  }
  min(minLength, message) {
    return new _ZodArray({
      ...this._def,
      minLength: { value: minLength, message: errorUtil.toString(message) }
    });
  }
  max(maxLength, message) {
    return new _ZodArray({
      ...this._def,
      maxLength: { value: maxLength, message: errorUtil.toString(message) }
    });
  }
  length(len, message) {
    return new _ZodArray({
      ...this._def,
      exactLength: { value: len, message: errorUtil.toString(message) }
    });
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodArray.create = (schema, params) => {
  return new ZodArray({
    type: schema,
    minLength: null,
    maxLength: null,
    exactLength: null,
    typeName: ZodFirstPartyTypeKind.ZodArray,
    ...processCreateParams(params)
  });
};
function deepPartialify(schema) {
  if (schema instanceof ZodObject) {
    const newShape = {};
    for (const key in schema.shape) {
      const fieldSchema = schema.shape[key];
      newShape[key] = ZodOptional.create(deepPartialify(fieldSchema));
    }
    return new ZodObject({
      ...schema._def,
      shape: () => newShape
    });
  } else if (schema instanceof ZodArray) {
    return new ZodArray({
      ...schema._def,
      type: deepPartialify(schema.element)
    });
  } else if (schema instanceof ZodOptional) {
    return ZodOptional.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodNullable) {
    return ZodNullable.create(deepPartialify(schema.unwrap()));
  } else if (schema instanceof ZodTuple) {
    return ZodTuple.create(schema.items.map((item) => deepPartialify(item)));
  } else {
    return schema;
  }
}
var ZodObject = class _ZodObject extends ZodType {
  constructor() {
    super(...arguments);
    this._cached = null;
    this.nonstrict = this.passthrough;
    this.augment = this.extend;
  }
  _getCached() {
    if (this._cached !== null)
      return this._cached;
    const shape = this._def.shape();
    const keys = util.objectKeys(shape);
    this._cached = { shape, keys };
    return this._cached;
  }
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.object) {
      const ctx2 = this._getOrReturnCtx(input);
      addIssueToContext(ctx2, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx2.parsedType
      });
      return INVALID;
    }
    const { status: status3, ctx } = this._processInputParams(input);
    const { shape, keys: shapeKeys } = this._getCached();
    const extraKeys = [];
    if (!(this._def.catchall instanceof ZodNever && this._def.unknownKeys === "strip")) {
      for (const key in ctx.data) {
        if (!shapeKeys.includes(key)) {
          extraKeys.push(key);
        }
      }
    }
    const pairs = [];
    for (const key of shapeKeys) {
      const keyValidator = shape[key];
      const value = ctx.data[key];
      pairs.push({
        key: { status: "valid", value: key },
        value: keyValidator._parse(new ParseInputLazyPath(ctx, value, ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (this._def.catchall instanceof ZodNever) {
      const unknownKeys = this._def.unknownKeys;
      if (unknownKeys === "passthrough") {
        for (const key of extraKeys) {
          pairs.push({
            key: { status: "valid", value: key },
            value: { status: "valid", value: ctx.data[key] }
          });
        }
      } else if (unknownKeys === "strict") {
        if (extraKeys.length > 0) {
          addIssueToContext(ctx, {
            code: ZodIssueCode.unrecognized_keys,
            keys: extraKeys
          });
          status3.dirty();
        }
      } else if (unknownKeys === "strip") {
      } else {
        throw new Error(`Internal ZodObject error: invalid unknownKeys value.`);
      }
    } else {
      const catchall = this._def.catchall;
      for (const key of extraKeys) {
        const value = ctx.data[key];
        pairs.push({
          key: { status: "valid", value: key },
          value: catchall._parse(
            new ParseInputLazyPath(ctx, value, ctx.path, key)
            //, ctx.child(key), value, getParsedType(value)
          ),
          alwaysSet: key in ctx.data
        });
      }
    }
    if (ctx.common.async) {
      return Promise.resolve().then(async () => {
        const syncPairs = [];
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          syncPairs.push({
            key,
            value,
            alwaysSet: pair.alwaysSet
          });
        }
        return syncPairs;
      }).then((syncPairs) => {
        return ParseStatus.mergeObjectSync(status3, syncPairs);
      });
    } else {
      return ParseStatus.mergeObjectSync(status3, pairs);
    }
  }
  get shape() {
    return this._def.shape();
  }
  strict(message) {
    errorUtil.errToObj;
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strict",
      ...message !== void 0 ? {
        errorMap: (issue, ctx) => {
          const defaultError = this._def.errorMap?.(issue, ctx).message ?? ctx.defaultError;
          if (issue.code === "unrecognized_keys")
            return {
              message: errorUtil.errToObj(message).message ?? defaultError
            };
          return {
            message: defaultError
          };
        }
      } : {}
    });
  }
  strip() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "strip"
    });
  }
  passthrough() {
    return new _ZodObject({
      ...this._def,
      unknownKeys: "passthrough"
    });
  }
  // const AugmentFactory =
  //   <Def extends ZodObjectDef>(def: Def) =>
  //   <Augmentation extends ZodRawShape>(
  //     augmentation: Augmentation
  //   ): ZodObject<
  //     extendShape<ReturnType<Def["shape"]>, Augmentation>,
  //     Def["unknownKeys"],
  //     Def["catchall"]
  //   > => {
  //     return new ZodObject({
  //       ...def,
  //       shape: () => ({
  //         ...def.shape(),
  //         ...augmentation,
  //       }),
  //     }) as any;
  //   };
  extend(augmentation) {
    return new _ZodObject({
      ...this._def,
      shape: () => ({
        ...this._def.shape(),
        ...augmentation
      })
    });
  }
  /**
   * Prior to zod@1.0.12 there was a bug in the
   * inferred type of merged objects. Please
   * upgrade if you are experiencing issues.
   */
  merge(merging) {
    const merged = new _ZodObject({
      unknownKeys: merging._def.unknownKeys,
      catchall: merging._def.catchall,
      shape: () => ({
        ...this._def.shape(),
        ...merging._def.shape()
      }),
      typeName: ZodFirstPartyTypeKind.ZodObject
    });
    return merged;
  }
  // merge<
  //   Incoming extends AnyZodObject,
  //   Augmentation extends Incoming["shape"],
  //   NewOutput extends {
  //     [k in keyof Augmentation | keyof Output]: k extends keyof Augmentation
  //       ? Augmentation[k]["_output"]
  //       : k extends keyof Output
  //       ? Output[k]
  //       : never;
  //   },
  //   NewInput extends {
  //     [k in keyof Augmentation | keyof Input]: k extends keyof Augmentation
  //       ? Augmentation[k]["_input"]
  //       : k extends keyof Input
  //       ? Input[k]
  //       : never;
  //   }
  // >(
  //   merging: Incoming
  // ): ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"],
  //   NewOutput,
  //   NewInput
  // > {
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  setKey(key, schema) {
    return this.augment({ [key]: schema });
  }
  // merge<Incoming extends AnyZodObject>(
  //   merging: Incoming
  // ): //ZodObject<T & Incoming["_shape"], UnknownKeys, Catchall> = (merging) => {
  // ZodObject<
  //   extendShape<T, ReturnType<Incoming["_def"]["shape"]>>,
  //   Incoming["_def"]["unknownKeys"],
  //   Incoming["_def"]["catchall"]
  // > {
  //   // const mergedShape = objectUtil.mergeShapes(
  //   //   this._def.shape(),
  //   //   merging._def.shape()
  //   // );
  //   const merged: any = new ZodObject({
  //     unknownKeys: merging._def.unknownKeys,
  //     catchall: merging._def.catchall,
  //     shape: () =>
  //       objectUtil.mergeShapes(this._def.shape(), merging._def.shape()),
  //     typeName: ZodFirstPartyTypeKind.ZodObject,
  //   }) as any;
  //   return merged;
  // }
  catchall(index) {
    return new _ZodObject({
      ...this._def,
      catchall: index
    });
  }
  pick(mask) {
    const shape = {};
    for (const key of util.objectKeys(mask)) {
      if (mask[key] && this.shape[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => shape
    });
  }
  omit(mask) {
    const shape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (!mask[key]) {
        shape[key] = this.shape[key];
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => shape
    });
  }
  /**
   * @deprecated
   */
  deepPartial() {
    return deepPartialify(this);
  }
  partial(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      const fieldSchema = this.shape[key];
      if (mask && !mask[key]) {
        newShape[key] = fieldSchema;
      } else {
        newShape[key] = fieldSchema.optional();
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => newShape
    });
  }
  required(mask) {
    const newShape = {};
    for (const key of util.objectKeys(this.shape)) {
      if (mask && !mask[key]) {
        newShape[key] = this.shape[key];
      } else {
        const fieldSchema = this.shape[key];
        let newField = fieldSchema;
        while (newField instanceof ZodOptional) {
          newField = newField._def.innerType;
        }
        newShape[key] = newField;
      }
    }
    return new _ZodObject({
      ...this._def,
      shape: () => newShape
    });
  }
  keyof() {
    return createZodEnum(util.objectKeys(this.shape));
  }
};
ZodObject.create = (shape, params) => {
  return new ZodObject({
    shape: () => shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.strictCreate = (shape, params) => {
  return new ZodObject({
    shape: () => shape,
    unknownKeys: "strict",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
ZodObject.lazycreate = (shape, params) => {
  return new ZodObject({
    shape,
    unknownKeys: "strip",
    catchall: ZodNever.create(),
    typeName: ZodFirstPartyTypeKind.ZodObject,
    ...processCreateParams(params)
  });
};
var ZodUnion = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const options = this._def.options;
    function handleResults(results) {
      for (const result of results) {
        if (result.result.status === "valid") {
          return result.result;
        }
      }
      for (const result of results) {
        if (result.result.status === "dirty") {
          ctx.common.issues.push(...result.ctx.common.issues);
          return result.result;
        }
      }
      const unionErrors = results.map((result) => new ZodError(result.ctx.common.issues));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return Promise.all(options.map(async (option) => {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        return {
          result: await option._parseAsync({
            data: ctx.data,
            path: ctx.path,
            parent: childCtx
          }),
          ctx: childCtx
        };
      })).then(handleResults);
    } else {
      let dirty = void 0;
      const issues = [];
      for (const option of options) {
        const childCtx = {
          ...ctx,
          common: {
            ...ctx.common,
            issues: []
          },
          parent: null
        };
        const result = option._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: childCtx
        });
        if (result.status === "valid") {
          return result;
        } else if (result.status === "dirty" && !dirty) {
          dirty = { result, ctx: childCtx };
        }
        if (childCtx.common.issues.length) {
          issues.push(childCtx.common.issues);
        }
      }
      if (dirty) {
        ctx.common.issues.push(...dirty.ctx.common.issues);
        return dirty.result;
      }
      const unionErrors = issues.map((issues2) => new ZodError(issues2));
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union,
        unionErrors
      });
      return INVALID;
    }
  }
  get options() {
    return this._def.options;
  }
};
ZodUnion.create = (types, params) => {
  return new ZodUnion({
    options: types,
    typeName: ZodFirstPartyTypeKind.ZodUnion,
    ...processCreateParams(params)
  });
};
var getDiscriminator = (type) => {
  if (type instanceof ZodLazy) {
    return getDiscriminator(type.schema);
  } else if (type instanceof ZodEffects) {
    return getDiscriminator(type.innerType());
  } else if (type instanceof ZodLiteral) {
    return [type.value];
  } else if (type instanceof ZodEnum) {
    return type.options;
  } else if (type instanceof ZodNativeEnum) {
    return util.objectValues(type.enum);
  } else if (type instanceof ZodDefault) {
    return getDiscriminator(type._def.innerType);
  } else if (type instanceof ZodUndefined) {
    return [void 0];
  } else if (type instanceof ZodNull) {
    return [null];
  } else if (type instanceof ZodOptional) {
    return [void 0, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodNullable) {
    return [null, ...getDiscriminator(type.unwrap())];
  } else if (type instanceof ZodBranded) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodReadonly) {
    return getDiscriminator(type.unwrap());
  } else if (type instanceof ZodCatch) {
    return getDiscriminator(type._def.innerType);
  } else {
    return [];
  }
};
var ZodDiscriminatedUnion = class _ZodDiscriminatedUnion extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const discriminator = this.discriminator;
    const discriminatorValue = ctx.data[discriminator];
    const option = this.optionsMap.get(discriminatorValue);
    if (!option) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_union_discriminator,
        options: Array.from(this.optionsMap.keys()),
        path: [discriminator]
      });
      return INVALID;
    }
    if (ctx.common.async) {
      return option._parseAsync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    } else {
      return option._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
    }
  }
  get discriminator() {
    return this._def.discriminator;
  }
  get options() {
    return this._def.options;
  }
  get optionsMap() {
    return this._def.optionsMap;
  }
  /**
   * The constructor of the discriminated union schema. Its behaviour is very similar to that of the normal z.union() constructor.
   * However, it only allows a union of objects, all of which need to share a discriminator property. This property must
   * have a different value for each object in the union.
   * @param discriminator the name of the discriminator property
   * @param types an array of object schemas
   * @param params
   */
  static create(discriminator, options, params) {
    const optionsMap = /* @__PURE__ */ new Map();
    for (const type of options) {
      const discriminatorValues = getDiscriminator(type.shape[discriminator]);
      if (!discriminatorValues.length) {
        throw new Error(`A discriminator value for key \`${discriminator}\` could not be extracted from all schema options`);
      }
      for (const value of discriminatorValues) {
        if (optionsMap.has(value)) {
          throw new Error(`Discriminator property ${String(discriminator)} has duplicate value ${String(value)}`);
        }
        optionsMap.set(value, type);
      }
    }
    return new _ZodDiscriminatedUnion({
      typeName: ZodFirstPartyTypeKind.ZodDiscriminatedUnion,
      discriminator,
      options,
      optionsMap,
      ...processCreateParams(params)
    });
  }
};
function mergeValues(a, b) {
  const aType = getParsedType(a);
  const bType = getParsedType(b);
  if (a === b) {
    return { valid: true, data: a };
  } else if (aType === ZodParsedType.object && bType === ZodParsedType.object) {
    const bKeys = util.objectKeys(b);
    const sharedKeys = util.objectKeys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  } else if (aType === ZodParsedType.array && bType === ZodParsedType.array) {
    if (a.length !== b.length) {
      return { valid: false };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return { valid: false };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  } else if (aType === ZodParsedType.date && bType === ZodParsedType.date && +a === +b) {
    return { valid: true, data: a };
  } else {
    return { valid: false };
  }
}
var ZodIntersection = class extends ZodType {
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    const handleParsed = (parsedLeft, parsedRight) => {
      if (isAborted(parsedLeft) || isAborted(parsedRight)) {
        return INVALID;
      }
      const merged = mergeValues(parsedLeft.value, parsedRight.value);
      if (!merged.valid) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.invalid_intersection_types
        });
        return INVALID;
      }
      if (isDirty(parsedLeft) || isDirty(parsedRight)) {
        status3.dirty();
      }
      return { status: status3.value, value: merged.data };
    };
    if (ctx.common.async) {
      return Promise.all([
        this._def.left._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        }),
        this._def.right._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        })
      ]).then(([left, right]) => handleParsed(left, right));
    } else {
      return handleParsed(this._def.left._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }), this._def.right._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      }));
    }
  }
};
ZodIntersection.create = (left, right, params) => {
  return new ZodIntersection({
    left,
    right,
    typeName: ZodFirstPartyTypeKind.ZodIntersection,
    ...processCreateParams(params)
  });
};
var ZodTuple = class _ZodTuple extends ZodType {
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.array) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.array,
        received: ctx.parsedType
      });
      return INVALID;
    }
    if (ctx.data.length < this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_small,
        minimum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      return INVALID;
    }
    const rest = this._def.rest;
    if (!rest && ctx.data.length > this._def.items.length) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.too_big,
        maximum: this._def.items.length,
        inclusive: true,
        exact: false,
        type: "array"
      });
      status3.dirty();
    }
    const items = [...ctx.data].map((item, itemIndex) => {
      const schema = this._def.items[itemIndex] || this._def.rest;
      if (!schema)
        return null;
      return schema._parse(new ParseInputLazyPath(ctx, item, ctx.path, itemIndex));
    }).filter((x) => !!x);
    if (ctx.common.async) {
      return Promise.all(items).then((results) => {
        return ParseStatus.mergeArray(status3, results);
      });
    } else {
      return ParseStatus.mergeArray(status3, items);
    }
  }
  get items() {
    return this._def.items;
  }
  rest(rest) {
    return new _ZodTuple({
      ...this._def,
      rest
    });
  }
};
ZodTuple.create = (schemas, params) => {
  if (!Array.isArray(schemas)) {
    throw new Error("You must pass an array of schemas to z.tuple([ ... ])");
  }
  return new ZodTuple({
    items: schemas,
    typeName: ZodFirstPartyTypeKind.ZodTuple,
    rest: null,
    ...processCreateParams(params)
  });
};
var ZodRecord = class _ZodRecord extends ZodType {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.object) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.object,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const pairs = [];
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    for (const key in ctx.data) {
      pairs.push({
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, key)),
        value: valueType._parse(new ParseInputLazyPath(ctx, ctx.data[key], ctx.path, key)),
        alwaysSet: key in ctx.data
      });
    }
    if (ctx.common.async) {
      return ParseStatus.mergeObjectAsync(status3, pairs);
    } else {
      return ParseStatus.mergeObjectSync(status3, pairs);
    }
  }
  get element() {
    return this._def.valueType;
  }
  static create(first, second, third) {
    if (second instanceof ZodType) {
      return new _ZodRecord({
        keyType: first,
        valueType: second,
        typeName: ZodFirstPartyTypeKind.ZodRecord,
        ...processCreateParams(third)
      });
    }
    return new _ZodRecord({
      keyType: ZodString.create(),
      valueType: first,
      typeName: ZodFirstPartyTypeKind.ZodRecord,
      ...processCreateParams(second)
    });
  }
};
var ZodMap = class extends ZodType {
  get keySchema() {
    return this._def.keyType;
  }
  get valueSchema() {
    return this._def.valueType;
  }
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.map) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.map,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const keyType = this._def.keyType;
    const valueType = this._def.valueType;
    const pairs = [...ctx.data.entries()].map(([key, value], index) => {
      return {
        key: keyType._parse(new ParseInputLazyPath(ctx, key, ctx.path, [index, "key"])),
        value: valueType._parse(new ParseInputLazyPath(ctx, value, ctx.path, [index, "value"]))
      };
    });
    if (ctx.common.async) {
      const finalMap = /* @__PURE__ */ new Map();
      return Promise.resolve().then(async () => {
        for (const pair of pairs) {
          const key = await pair.key;
          const value = await pair.value;
          if (key.status === "aborted" || value.status === "aborted") {
            return INVALID;
          }
          if (key.status === "dirty" || value.status === "dirty") {
            status3.dirty();
          }
          finalMap.set(key.value, value.value);
        }
        return { status: status3.value, value: finalMap };
      });
    } else {
      const finalMap = /* @__PURE__ */ new Map();
      for (const pair of pairs) {
        const key = pair.key;
        const value = pair.value;
        if (key.status === "aborted" || value.status === "aborted") {
          return INVALID;
        }
        if (key.status === "dirty" || value.status === "dirty") {
          status3.dirty();
        }
        finalMap.set(key.value, value.value);
      }
      return { status: status3.value, value: finalMap };
    }
  }
};
ZodMap.create = (keyType, valueType, params) => {
  return new ZodMap({
    valueType,
    keyType,
    typeName: ZodFirstPartyTypeKind.ZodMap,
    ...processCreateParams(params)
  });
};
var ZodSet = class _ZodSet extends ZodType {
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.set) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.set,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const def = this._def;
    if (def.minSize !== null) {
      if (ctx.data.size < def.minSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_small,
          minimum: def.minSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.minSize.message
        });
        status3.dirty();
      }
    }
    if (def.maxSize !== null) {
      if (ctx.data.size > def.maxSize.value) {
        addIssueToContext(ctx, {
          code: ZodIssueCode.too_big,
          maximum: def.maxSize.value,
          type: "set",
          inclusive: true,
          exact: false,
          message: def.maxSize.message
        });
        status3.dirty();
      }
    }
    const valueType = this._def.valueType;
    function finalizeSet(elements2) {
      const parsedSet = /* @__PURE__ */ new Set();
      for (const element of elements2) {
        if (element.status === "aborted")
          return INVALID;
        if (element.status === "dirty")
          status3.dirty();
        parsedSet.add(element.value);
      }
      return { status: status3.value, value: parsedSet };
    }
    const elements = [...ctx.data.values()].map((item, i) => valueType._parse(new ParseInputLazyPath(ctx, item, ctx.path, i)));
    if (ctx.common.async) {
      return Promise.all(elements).then((elements2) => finalizeSet(elements2));
    } else {
      return finalizeSet(elements);
    }
  }
  min(minSize, message) {
    return new _ZodSet({
      ...this._def,
      minSize: { value: minSize, message: errorUtil.toString(message) }
    });
  }
  max(maxSize, message) {
    return new _ZodSet({
      ...this._def,
      maxSize: { value: maxSize, message: errorUtil.toString(message) }
    });
  }
  size(size, message) {
    return this.min(size, message).max(size, message);
  }
  nonempty(message) {
    return this.min(1, message);
  }
};
ZodSet.create = (valueType, params) => {
  return new ZodSet({
    valueType,
    minSize: null,
    maxSize: null,
    typeName: ZodFirstPartyTypeKind.ZodSet,
    ...processCreateParams(params)
  });
};
var ZodFunction = class _ZodFunction extends ZodType {
  constructor() {
    super(...arguments);
    this.validate = this.implement;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.function) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.function,
        received: ctx.parsedType
      });
      return INVALID;
    }
    function makeArgsIssue(args, error) {
      return makeIssue({
        data: args,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_arguments,
          argumentsError: error
        }
      });
    }
    function makeReturnsIssue(returns, error) {
      return makeIssue({
        data: returns,
        path: ctx.path,
        errorMaps: [ctx.common.contextualErrorMap, ctx.schemaErrorMap, getErrorMap(), en_default].filter((x) => !!x),
        issueData: {
          code: ZodIssueCode.invalid_return_type,
          returnTypeError: error
        }
      });
    }
    const params = { errorMap: ctx.common.contextualErrorMap };
    const fn = ctx.data;
    if (this._def.returns instanceof ZodPromise) {
      const me = this;
      return OK(async function(...args) {
        const error = new ZodError([]);
        const parsedArgs = await me._def.args.parseAsync(args, params).catch((e) => {
          error.addIssue(makeArgsIssue(args, e));
          throw error;
        });
        const result = await Reflect.apply(fn, this, parsedArgs);
        const parsedReturns = await me._def.returns._def.type.parseAsync(result, params).catch((e) => {
          error.addIssue(makeReturnsIssue(result, e));
          throw error;
        });
        return parsedReturns;
      });
    } else {
      const me = this;
      return OK(function(...args) {
        const parsedArgs = me._def.args.safeParse(args, params);
        if (!parsedArgs.success) {
          throw new ZodError([makeArgsIssue(args, parsedArgs.error)]);
        }
        const result = Reflect.apply(fn, this, parsedArgs.data);
        const parsedReturns = me._def.returns.safeParse(result, params);
        if (!parsedReturns.success) {
          throw new ZodError([makeReturnsIssue(result, parsedReturns.error)]);
        }
        return parsedReturns.data;
      });
    }
  }
  parameters() {
    return this._def.args;
  }
  returnType() {
    return this._def.returns;
  }
  args(...items) {
    return new _ZodFunction({
      ...this._def,
      args: ZodTuple.create(items).rest(ZodUnknown.create())
    });
  }
  returns(returnType) {
    return new _ZodFunction({
      ...this._def,
      returns: returnType
    });
  }
  implement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  strictImplement(func) {
    const validatedFunc = this.parse(func);
    return validatedFunc;
  }
  static create(args, returns, params) {
    return new _ZodFunction({
      args: args ? args : ZodTuple.create([]).rest(ZodUnknown.create()),
      returns: returns || ZodUnknown.create(),
      typeName: ZodFirstPartyTypeKind.ZodFunction,
      ...processCreateParams(params)
    });
  }
};
var ZodLazy = class extends ZodType {
  get schema() {
    return this._def.getter();
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const lazySchema = this._def.getter();
    return lazySchema._parse({ data: ctx.data, path: ctx.path, parent: ctx });
  }
};
ZodLazy.create = (getter, params) => {
  return new ZodLazy({
    getter,
    typeName: ZodFirstPartyTypeKind.ZodLazy,
    ...processCreateParams(params)
  });
};
var ZodLiteral = class extends ZodType {
  _parse(input) {
    if (input.data !== this._def.value) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_literal,
        expected: this._def.value
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
  get value() {
    return this._def.value;
  }
};
ZodLiteral.create = (value, params) => {
  return new ZodLiteral({
    value,
    typeName: ZodFirstPartyTypeKind.ZodLiteral,
    ...processCreateParams(params)
  });
};
function createZodEnum(values, params) {
  return new ZodEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodEnum,
    ...processCreateParams(params)
  });
}
var ZodEnum = class _ZodEnum extends ZodType {
  _parse(input) {
    if (typeof input.data !== "string") {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(this._def.values);
    }
    if (!this._cache.has(input.data)) {
      const ctx = this._getOrReturnCtx(input);
      const expectedValues = this._def.values;
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get options() {
    return this._def.values;
  }
  get enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Values() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  get Enum() {
    const enumValues = {};
    for (const val of this._def.values) {
      enumValues[val] = val;
    }
    return enumValues;
  }
  extract(values, newDef = this._def) {
    return _ZodEnum.create(values, {
      ...this._def,
      ...newDef
    });
  }
  exclude(values, newDef = this._def) {
    return _ZodEnum.create(this.options.filter((opt) => !values.includes(opt)), {
      ...this._def,
      ...newDef
    });
  }
};
ZodEnum.create = createZodEnum;
var ZodNativeEnum = class extends ZodType {
  _parse(input) {
    const nativeEnumValues = util.getValidEnumValues(this._def.values);
    const ctx = this._getOrReturnCtx(input);
    if (ctx.parsedType !== ZodParsedType.string && ctx.parsedType !== ZodParsedType.number) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        expected: util.joinValues(expectedValues),
        received: ctx.parsedType,
        code: ZodIssueCode.invalid_type
      });
      return INVALID;
    }
    if (!this._cache) {
      this._cache = new Set(util.getValidEnumValues(this._def.values));
    }
    if (!this._cache.has(input.data)) {
      const expectedValues = util.objectValues(nativeEnumValues);
      addIssueToContext(ctx, {
        received: ctx.data,
        code: ZodIssueCode.invalid_enum_value,
        options: expectedValues
      });
      return INVALID;
    }
    return OK(input.data);
  }
  get enum() {
    return this._def.values;
  }
};
ZodNativeEnum.create = (values, params) => {
  return new ZodNativeEnum({
    values,
    typeName: ZodFirstPartyTypeKind.ZodNativeEnum,
    ...processCreateParams(params)
  });
};
var ZodPromise = class extends ZodType {
  unwrap() {
    return this._def.type;
  }
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    if (ctx.parsedType !== ZodParsedType.promise && ctx.common.async === false) {
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.promise,
        received: ctx.parsedType
      });
      return INVALID;
    }
    const promisified = ctx.parsedType === ZodParsedType.promise ? ctx.data : Promise.resolve(ctx.data);
    return OK(promisified.then((data) => {
      return this._def.type.parseAsync(data, {
        path: ctx.path,
        errorMap: ctx.common.contextualErrorMap
      });
    }));
  }
};
ZodPromise.create = (schema, params) => {
  return new ZodPromise({
    type: schema,
    typeName: ZodFirstPartyTypeKind.ZodPromise,
    ...processCreateParams(params)
  });
};
var ZodEffects = class extends ZodType {
  innerType() {
    return this._def.schema;
  }
  sourceType() {
    return this._def.schema._def.typeName === ZodFirstPartyTypeKind.ZodEffects ? this._def.schema.sourceType() : this._def.schema;
  }
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    const effect = this._def.effect || null;
    const checkCtx = {
      addIssue: (arg) => {
        addIssueToContext(ctx, arg);
        if (arg.fatal) {
          status3.abort();
        } else {
          status3.dirty();
        }
      },
      get path() {
        return ctx.path;
      }
    };
    checkCtx.addIssue = checkCtx.addIssue.bind(checkCtx);
    if (effect.type === "preprocess") {
      const processed = effect.transform(ctx.data, checkCtx);
      if (ctx.common.async) {
        return Promise.resolve(processed).then(async (processed2) => {
          if (status3.value === "aborted")
            return INVALID;
          const result = await this._def.schema._parseAsync({
            data: processed2,
            path: ctx.path,
            parent: ctx
          });
          if (result.status === "aborted")
            return INVALID;
          if (result.status === "dirty")
            return DIRTY(result.value);
          if (status3.value === "dirty")
            return DIRTY(result.value);
          return result;
        });
      } else {
        if (status3.value === "aborted")
          return INVALID;
        const result = this._def.schema._parseSync({
          data: processed,
          path: ctx.path,
          parent: ctx
        });
        if (result.status === "aborted")
          return INVALID;
        if (result.status === "dirty")
          return DIRTY(result.value);
        if (status3.value === "dirty")
          return DIRTY(result.value);
        return result;
      }
    }
    if (effect.type === "refinement") {
      const executeRefinement = (acc) => {
        const result = effect.refinement(acc, checkCtx);
        if (ctx.common.async) {
          return Promise.resolve(result);
        }
        if (result instanceof Promise) {
          throw new Error("Async refinement encountered during synchronous parse operation. Use .parseAsync instead.");
        }
        return acc;
      };
      if (ctx.common.async === false) {
        const inner = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inner.status === "aborted")
          return INVALID;
        if (inner.status === "dirty")
          status3.dirty();
        executeRefinement(inner.value);
        return { status: status3.value, value: inner.value };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((inner) => {
          if (inner.status === "aborted")
            return INVALID;
          if (inner.status === "dirty")
            status3.dirty();
          return executeRefinement(inner.value).then(() => {
            return { status: status3.value, value: inner.value };
          });
        });
      }
    }
    if (effect.type === "transform") {
      if (ctx.common.async === false) {
        const base = this._def.schema._parseSync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (!isValid(base))
          return INVALID;
        const result = effect.transform(base.value, checkCtx);
        if (result instanceof Promise) {
          throw new Error(`Asynchronous transform encountered during synchronous parse operation. Use .parseAsync instead.`);
        }
        return { status: status3.value, value: result };
      } else {
        return this._def.schema._parseAsync({ data: ctx.data, path: ctx.path, parent: ctx }).then((base) => {
          if (!isValid(base))
            return INVALID;
          return Promise.resolve(effect.transform(base.value, checkCtx)).then((result) => ({
            status: status3.value,
            value: result
          }));
        });
      }
    }
    util.assertNever(effect);
  }
};
ZodEffects.create = (schema, effect, params) => {
  return new ZodEffects({
    schema,
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    effect,
    ...processCreateParams(params)
  });
};
ZodEffects.createWithPreprocess = (preprocess, schema, params) => {
  return new ZodEffects({
    schema,
    effect: { type: "preprocess", transform: preprocess },
    typeName: ZodFirstPartyTypeKind.ZodEffects,
    ...processCreateParams(params)
  });
};
var ZodOptional = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.undefined) {
      return OK(void 0);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodOptional.create = (type, params) => {
  return new ZodOptional({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodOptional,
    ...processCreateParams(params)
  });
};
var ZodNullable = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType === ZodParsedType.null) {
      return OK(null);
    }
    return this._def.innerType._parse(input);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodNullable.create = (type, params) => {
  return new ZodNullable({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodNullable,
    ...processCreateParams(params)
  });
};
var ZodDefault = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    let data = ctx.data;
    if (ctx.parsedType === ZodParsedType.undefined) {
      data = this._def.defaultValue();
    }
    return this._def.innerType._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  removeDefault() {
    return this._def.innerType;
  }
};
ZodDefault.create = (type, params) => {
  return new ZodDefault({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodDefault,
    defaultValue: typeof params.default === "function" ? params.default : () => params.default,
    ...processCreateParams(params)
  });
};
var ZodCatch = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const newCtx = {
      ...ctx,
      common: {
        ...ctx.common,
        issues: []
      }
    };
    const result = this._def.innerType._parse({
      data: newCtx.data,
      path: newCtx.path,
      parent: {
        ...newCtx
      }
    });
    if (isAsync(result)) {
      return result.then((result2) => {
        return {
          status: "valid",
          value: result2.status === "valid" ? result2.value : this._def.catchValue({
            get error() {
              return new ZodError(newCtx.common.issues);
            },
            input: newCtx.data
          })
        };
      });
    } else {
      return {
        status: "valid",
        value: result.status === "valid" ? result.value : this._def.catchValue({
          get error() {
            return new ZodError(newCtx.common.issues);
          },
          input: newCtx.data
        })
      };
    }
  }
  removeCatch() {
    return this._def.innerType;
  }
};
ZodCatch.create = (type, params) => {
  return new ZodCatch({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodCatch,
    catchValue: typeof params.catch === "function" ? params.catch : () => params.catch,
    ...processCreateParams(params)
  });
};
var ZodNaN = class extends ZodType {
  _parse(input) {
    const parsedType = this._getType(input);
    if (parsedType !== ZodParsedType.nan) {
      const ctx = this._getOrReturnCtx(input);
      addIssueToContext(ctx, {
        code: ZodIssueCode.invalid_type,
        expected: ZodParsedType.nan,
        received: ctx.parsedType
      });
      return INVALID;
    }
    return { status: "valid", value: input.data };
  }
};
ZodNaN.create = (params) => {
  return new ZodNaN({
    typeName: ZodFirstPartyTypeKind.ZodNaN,
    ...processCreateParams(params)
  });
};
var BRAND = Symbol("zod_brand");
var ZodBranded = class extends ZodType {
  _parse(input) {
    const { ctx } = this._processInputParams(input);
    const data = ctx.data;
    return this._def.type._parse({
      data,
      path: ctx.path,
      parent: ctx
    });
  }
  unwrap() {
    return this._def.type;
  }
};
var ZodPipeline = class _ZodPipeline extends ZodType {
  _parse(input) {
    const { status: status3, ctx } = this._processInputParams(input);
    if (ctx.common.async) {
      const handleAsync = async () => {
        const inResult = await this._def.in._parseAsync({
          data: ctx.data,
          path: ctx.path,
          parent: ctx
        });
        if (inResult.status === "aborted")
          return INVALID;
        if (inResult.status === "dirty") {
          status3.dirty();
          return DIRTY(inResult.value);
        } else {
          return this._def.out._parseAsync({
            data: inResult.value,
            path: ctx.path,
            parent: ctx
          });
        }
      };
      return handleAsync();
    } else {
      const inResult = this._def.in._parseSync({
        data: ctx.data,
        path: ctx.path,
        parent: ctx
      });
      if (inResult.status === "aborted")
        return INVALID;
      if (inResult.status === "dirty") {
        status3.dirty();
        return {
          status: "dirty",
          value: inResult.value
        };
      } else {
        return this._def.out._parseSync({
          data: inResult.value,
          path: ctx.path,
          parent: ctx
        });
      }
    }
  }
  static create(a, b) {
    return new _ZodPipeline({
      in: a,
      out: b,
      typeName: ZodFirstPartyTypeKind.ZodPipeline
    });
  }
};
var ZodReadonly = class extends ZodType {
  _parse(input) {
    const result = this._def.innerType._parse(input);
    const freeze = (data) => {
      if (isValid(data)) {
        data.value = Object.freeze(data.value);
      }
      return data;
    };
    return isAsync(result) ? result.then((data) => freeze(data)) : freeze(result);
  }
  unwrap() {
    return this._def.innerType;
  }
};
ZodReadonly.create = (type, params) => {
  return new ZodReadonly({
    innerType: type,
    typeName: ZodFirstPartyTypeKind.ZodReadonly,
    ...processCreateParams(params)
  });
};
function cleanParams(params, data) {
  const p = typeof params === "function" ? params(data) : typeof params === "string" ? { message: params } : params;
  const p2 = typeof p === "string" ? { message: p } : p;
  return p2;
}
function custom(check, _params = {}, fatal) {
  if (check)
    return ZodAny.create().superRefine((data, ctx) => {
      const r = check(data);
      if (r instanceof Promise) {
        return r.then((r3) => {
          if (!r3) {
            const params = cleanParams(_params, data);
            const _fatal = params.fatal ?? fatal ?? true;
            ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
          }
        });
      }
      if (!r) {
        const params = cleanParams(_params, data);
        const _fatal = params.fatal ?? fatal ?? true;
        ctx.addIssue({ code: "custom", ...params, fatal: _fatal });
      }
      return;
    });
  return ZodAny.create();
}
var late = {
  object: ZodObject.lazycreate
};
var ZodFirstPartyTypeKind;
(function(ZodFirstPartyTypeKind2) {
  ZodFirstPartyTypeKind2["ZodString"] = "ZodString";
  ZodFirstPartyTypeKind2["ZodNumber"] = "ZodNumber";
  ZodFirstPartyTypeKind2["ZodNaN"] = "ZodNaN";
  ZodFirstPartyTypeKind2["ZodBigInt"] = "ZodBigInt";
  ZodFirstPartyTypeKind2["ZodBoolean"] = "ZodBoolean";
  ZodFirstPartyTypeKind2["ZodDate"] = "ZodDate";
  ZodFirstPartyTypeKind2["ZodSymbol"] = "ZodSymbol";
  ZodFirstPartyTypeKind2["ZodUndefined"] = "ZodUndefined";
  ZodFirstPartyTypeKind2["ZodNull"] = "ZodNull";
  ZodFirstPartyTypeKind2["ZodAny"] = "ZodAny";
  ZodFirstPartyTypeKind2["ZodUnknown"] = "ZodUnknown";
  ZodFirstPartyTypeKind2["ZodNever"] = "ZodNever";
  ZodFirstPartyTypeKind2["ZodVoid"] = "ZodVoid";
  ZodFirstPartyTypeKind2["ZodArray"] = "ZodArray";
  ZodFirstPartyTypeKind2["ZodObject"] = "ZodObject";
  ZodFirstPartyTypeKind2["ZodUnion"] = "ZodUnion";
  ZodFirstPartyTypeKind2["ZodDiscriminatedUnion"] = "ZodDiscriminatedUnion";
  ZodFirstPartyTypeKind2["ZodIntersection"] = "ZodIntersection";
  ZodFirstPartyTypeKind2["ZodTuple"] = "ZodTuple";
  ZodFirstPartyTypeKind2["ZodRecord"] = "ZodRecord";
  ZodFirstPartyTypeKind2["ZodMap"] = "ZodMap";
  ZodFirstPartyTypeKind2["ZodSet"] = "ZodSet";
  ZodFirstPartyTypeKind2["ZodFunction"] = "ZodFunction";
  ZodFirstPartyTypeKind2["ZodLazy"] = "ZodLazy";
  ZodFirstPartyTypeKind2["ZodLiteral"] = "ZodLiteral";
  ZodFirstPartyTypeKind2["ZodEnum"] = "ZodEnum";
  ZodFirstPartyTypeKind2["ZodEffects"] = "ZodEffects";
  ZodFirstPartyTypeKind2["ZodNativeEnum"] = "ZodNativeEnum";
  ZodFirstPartyTypeKind2["ZodOptional"] = "ZodOptional";
  ZodFirstPartyTypeKind2["ZodNullable"] = "ZodNullable";
  ZodFirstPartyTypeKind2["ZodDefault"] = "ZodDefault";
  ZodFirstPartyTypeKind2["ZodCatch"] = "ZodCatch";
  ZodFirstPartyTypeKind2["ZodPromise"] = "ZodPromise";
  ZodFirstPartyTypeKind2["ZodBranded"] = "ZodBranded";
  ZodFirstPartyTypeKind2["ZodPipeline"] = "ZodPipeline";
  ZodFirstPartyTypeKind2["ZodReadonly"] = "ZodReadonly";
})(ZodFirstPartyTypeKind || (ZodFirstPartyTypeKind = {}));
var instanceOfType = (cls, params = {
  message: `Input not instance of ${cls.name}`
}) => custom((data) => data instanceof cls, params);
var stringType = ZodString.create;
var numberType = ZodNumber.create;
var nanType = ZodNaN.create;
var bigIntType = ZodBigInt.create;
var booleanType = ZodBoolean.create;
var dateType = ZodDate.create;
var symbolType = ZodSymbol.create;
var undefinedType = ZodUndefined.create;
var nullType = ZodNull.create;
var anyType = ZodAny.create;
var unknownType = ZodUnknown.create;
var neverType = ZodNever.create;
var voidType = ZodVoid.create;
var arrayType = ZodArray.create;
var objectType = ZodObject.create;
var strictObjectType = ZodObject.strictCreate;
var unionType = ZodUnion.create;
var discriminatedUnionType = ZodDiscriminatedUnion.create;
var intersectionType = ZodIntersection.create;
var tupleType = ZodTuple.create;
var recordType = ZodRecord.create;
var mapType = ZodMap.create;
var setType = ZodSet.create;
var functionType = ZodFunction.create;
var lazyType = ZodLazy.create;
var literalType = ZodLiteral.create;
var enumType = ZodEnum.create;
var nativeEnumType = ZodNativeEnum.create;
var promiseType = ZodPromise.create;
var effectsType = ZodEffects.create;
var optionalType = ZodOptional.create;
var nullableType = ZodNullable.create;
var preprocessType = ZodEffects.createWithPreprocess;
var pipelineType = ZodPipeline.create;
var ostring = () => stringType().optional();
var onumber = () => numberType().optional();
var oboolean = () => booleanType().optional();
var coerce = {
  string: ((arg) => ZodString.create({ ...arg, coerce: true })),
  number: ((arg) => ZodNumber.create({ ...arg, coerce: true })),
  boolean: ((arg) => ZodBoolean.create({
    ...arg,
    coerce: true
  })),
  bigint: ((arg) => ZodBigInt.create({ ...arg, coerce: true })),
  date: ((arg) => ZodDate.create({ ...arg, coerce: true }))
};
var NEVER = INVALID;

// src/lib/bookings.functions.ts
init_roles_server();
init_roles();

// src/lib/booking-links.ts
var DEAD = /* @__PURE__ */ new Set(["cancelled", "canceled", "void", "voided"]);
function liveSiblings(siblings, bookingId) {
  return siblings.filter((s2) => s2.id !== bookingId && !DEAD.has(String(s2.status ?? "").toLowerCase()));
}
function agreementBelongsToBooking(a, booking, siblings = []) {
  if (a.rental_id) return a.rental_id === booking.id;
  if (!booking.applicationId || a.application_id !== booking.applicationId) return false;
  const others = liveSiblings(siblings, booking.id);
  if (others.length === 0) return true;
  if (!a.vehicle_id || !booking.vehicleId) return false;
  return a.vehicle_id === booking.vehicleId;
}
function selectBookingAgreements(rows2, booking, siblings = []) {
  return rows2.filter((a) => agreementBelongsToBooking(a, booking, siblings));
}
function paymentBelongsToBooking(p, booking, siblings = []) {
  if (p.rental_id) return p.rental_id === booking.id;
  if (!booking.applicationId || p.driver_id !== booking.applicationId) return false;
  return liveSiblings(siblings, booking.id).length === 0;
}

// src/lib/bookings-list.ts
var BOOKING_PHASE_FILTERS = ["all", "active", "completed", "cancelled", "swap"];
function isBookingPhaseFilter(v) {
  return BOOKING_PHASE_FILTERS.includes(String(v));
}
var BOOKING_SORTS = ["recent", "oldest", "driver", "vehicle"];
function bookingPhase(status3) {
  const s2 = String(status3 ?? "").toLowerCase();
  if (s2 === "active") return "active";
  if (s2 === "cancelled" || s2 === "canceled" || s2 === "void" || s2 === "voided") return "cancelled";
  if (s2 === "reserved" || s2 === "pending" || s2 === "upcoming") return "reserved";
  return "completed";
}
var PHASE_STATUSES = {
  active: ["active"],
  cancelled: ["cancelled", "canceled", "void", "voided"],
  completed: ["ended", "completed", "closed", "returned", "finished"],
  // Swap is not a stored status. The rows are cancelled rentals a completed
  // swap ended; the list reads rental_vehicle_swaps and relabels them.
  swap: ["cancelled", "canceled", "void", "voided"]
};
var PAST_STATUS_VALUES = [
  ...PHASE_STATUSES.completed,
  ...PHASE_STATUSES.cancelled
];
function statusesForBookingList(input) {
  if (input.scope === "completed") return PHASE_STATUSES.completed;
  if (input.scope === "cancelled") return PHASE_STATUSES.cancelled;
  const scope = input.scope === "past" ? "past" : "all";
  if (scope === "past") {
    if (input.phase === "completed") return PHASE_STATUSES.completed;
    if (input.phase === "cancelled" || input.phase === "swap") return PHASE_STATUSES.cancelled;
    return PAST_STATUS_VALUES;
  }
  if (input.phase === "all") return null;
  return PHASE_STATUSES[input.phase];
}
function isPastPhase(phase) {
  return phase === "completed" || phase === "cancelled" || phase === "swap";
}
var BOOKING_LIST_PAGE_SIZE = 25;
function vehicleLabelOf(v) {
  if (!v) return null;
  const s2 = [v.year, v.make, v.model].filter(Boolean).join(" ").trim();
  return s2 || null;
}
function bookingUnavailable(b) {
  const out = [];
  if (!b.applicationId) out.push("Driver record not linked");
  if (!b.startDate) out.push("Start date not recorded");
  if (b.phase !== "active" && !b.endDate) out.push("End date not recorded");
  if (b.pickupMileage == null) out.push("Pickup mileage not recorded");
  if (b.returnMileage == null)
    out.push(
      b.phase === "active" ? "Return mileage pending return" : "Return mileage not recorded"
    );
  if (!b.inspectionCount) out.push("No inspection on file");
  if (!b.agreementCount) out.push("No agreement on file");
  return out;
}
function bookingSearchTargets(raw) {
  return raw.replace(/[,()*%\\"':]/g, " ").trim().slice(0, 100);
}

// src/lib/vehicle-thumbnail.ts
var KEY_PREFIX = "vehicle_list_thumbnail:";
function vehicleListThumbnailKey(vehicleId) {
  return `${KEY_PREFIX}${vehicleId}`;
}
function readVehicleListThumbnailMediaId(value) {
  if (!value || typeof value !== "object") return null;
  const mediaId = value.mediaId;
  return typeof mediaId === "string" && mediaId.trim() ? mediaId : null;
}
function readConfirmedCarMediaIds(value) {
  if (!value || typeof value !== "object") return [];
  const raw = value.carMediaIds;
  const ids = Array.isArray(raw) ? raw.filter((id) => typeof id === "string" && !!id.trim()) : [];
  return [...new Set(ids)];
}
function chooseVehicleThumbnailPaths(media, settings) {
  const selected = /* @__PURE__ */ new Map();
  const confirmed = /* @__PURE__ */ new Map();
  for (const setting of settings) {
    if (!setting.key.startsWith(KEY_PREFIX)) continue;
    const vehicleId = setting.key.slice(KEY_PREFIX.length);
    const mediaId = readVehicleListThumbnailMediaId(setting.value);
    if (mediaId) selected.set(vehicleId, mediaId);
    confirmed.set(vehicleId, new Set(readConfirmedCarMediaIds(setting.value)));
  }
  const paths = /* @__PURE__ */ new Map();
  for (const photo of media) {
    if (!confirmed.get(photo.vehicle_id)?.has(photo.id)) continue;
    if (!paths.has(photo.vehicle_id) || selected.get(photo.vehicle_id) === photo.id) {
      paths.set(photo.vehicle_id, photo.storage_path);
    }
  }
  return paths;
}

// src/lib/vehicle-thumbs.server.ts
async function loadVehicleThumbnailPaths(sb, vehicleIds) {
  const ids = [...new Set(vehicleIds.filter((v) => !!v))];
  if (!ids.length) return /* @__PURE__ */ new Map();
  try {
    const [media, settings] = await Promise.all([
      sb.from("vehicle_media").select("id,vehicle_id,storage_path").in("vehicle_id", ids).eq("kind", "original").order("is_primary", { ascending: false }).order("sort_order", { ascending: true }).order("created_at", { ascending: true }),
      sb.from("app_settings").select("key,value").in("key", ids.map((id) => vehicleListThumbnailKey(id)))
    ]);
    return chooseVehicleThumbnailPaths(media.data ?? [], settings.data ?? []);
  } catch {
    return /* @__PURE__ */ new Map();
  }
}

// src/lib/vehicle-label.ts
function vinLast6(vin) {
  const n3 = String(vin ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return n3.length >= 6 ? n3.slice(-6) : n3;
}

// src/lib/fleet-api.server.ts
function tableMissing(err, table2) {
  const code = String(err?.code ?? "");
  const msg = String(err?.message ?? "");
  return code === "42P01" || code === "PGRST205" || msg.includes(table2) && /does not exist|not find/i.test(msg);
}

// src/lib/vehicle-swap.ts
var VEHICLE_SWAPS_TABLE = "rental_vehicle_swaps";

// src/lib/swap-ended-rental.ts
var CANCELLED = /* @__PURE__ */ new Set(["cancelled", "canceled", "void", "voided"]);
function isCancelledRentalStatus(status3) {
  return CANCELLED.has(String(status3 ?? "").toLowerCase());
}
function etCalendarDate(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const year = get("year");
  const month = get("month");
  const day4 = get("day");
  if (!year || !month || !day4) return null;
  return `${year}-${month}-${day4}`;
}
function calendarDays(start, end) {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(start.trim());
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(end.trim());
  if (!a || !b) return null;
  const ms = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3])) - Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  return Math.round(ms / 864e5);
}
function unit(n3, word) {
  return `${n3} ${word}${n3 === 1 ? "" : "s"}`;
}
function rentalLengthLabel(start, end) {
  if (!start || !end) return null;
  const days = calendarDays(start, end);
  if (days == null || days < 0) return null;
  if (days === 0) return "Same Day";
  const weeks = Math.floor(days / 7);
  const rem = days % 7;
  const daysLabel = unit(days, "Day");
  if (weeks === 0) return daysLabel;
  const weeksLabel = unit(weeks, "Week");
  if (rem === 0) return `${daysLabel} (${weeksLabel})`;
  return `${daysLabel} (${weeksLabel} ${unit(rem, "Day")})`;
}
function swapEndsByRentalId(rentals, swaps) {
  const out = /* @__PURE__ */ new Map();
  const cancelled = rentals.filter((r) => isCancelledRentalStatus(r.status) && r.vehicleId && r.applicationId);
  const byId = new Map(rentals.map((r) => [r.id, r]));
  const ordered = [...swaps].filter((s2) => s2.completedAt).sort((a, b) => a.completedAt.localeCompare(b.completedAt));
  for (const swap of ordered) {
    const end = etCalendarDate(swap.completedAt);
    if (!end) continue;
    const continuing = byId.get(swap.rentalId);
    const candidates = cancelled.filter((r) => {
      if (out.has(r.id)) return false;
      if (r.applicationId !== swap.applicationId) return false;
      if (r.vehicleId !== swap.fromVehicleId) return false;
      if (r.startDate && r.startDate > end) return false;
      if (r.endDate && r.endDate < end) return false;
      if (r.id === swap.rentalId) return true;
      if (continuing?.startDate && r.startDate && r.startDate < continuing.startDate) return false;
      return true;
    });
    if (!candidates.length) continue;
    candidates.sort((a, b) => {
      const aSame = a.id === swap.rentalId ? 1 : 0;
      const bSame = b.id === swap.rentalId ? 1 : 0;
      if (aSame !== bSame) return bSame - aSame;
      const as = a.startDate ?? "";
      const bs = b.startDate ?? "";
      if (as !== bs) return bs.localeCompare(as);
      return b.id.localeCompare(a.id);
    });
    out.set(candidates[0].id, swap);
  }
  return out;
}
function presentRentalSpan(rental, swap) {
  const phase = swap ? "swap" : bookingPhase(rental.status);
  const recorded = rental.endDate ? rental.endDate.slice(0, 10) : null;
  const endDate = recorded ?? (swap ? etCalendarDate(swap.completedAt) : null);
  const lengthLabel = phase === "active" || phase === "reserved" ? null : rentalLengthLabel(rental.startDate, endDate);
  return { phase, endDate, lengthLabel };
}

// src/lib/active-rentals.ts
function dateOnly(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value ?? "").trim());
  if (!match) return null;
  const [, month, day4] = match[1].split("-").map(Number);
  if (month < 1 || month > 12 || day4 < 1 || day4 > 31) return null;
  return match[1];
}
function calendarDaysBetween(from, to) {
  const a = dateOnly(from);
  const b = dateOnly(to);
  if (!a || !b) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 864e5);
}

// src/lib/rental-length-order.ts
function owesAmount(amount) {
  const n3 = Number(amount);
  return Number.isFinite(n3) && n3 > 0;
}
function orderByLength(rows2, days, order) {
  if (order === "default") return [...rows2];
  return [...rows2].sort((a, b) => {
    const ad = days(a);
    const bd = days(b);
    if (ad == null || bd == null) {
      if (ad == null && bd == null) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      return ad == null ? 1 : -1;
    }
    if (ad !== bd) return order === "longest" ? bd - ad : ad - bd;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
function pageOf(rows2, page, pageSize) {
  const start = Math.max(0, (Math.max(1, page) - 1) * pageSize);
  return rows2.slice(start, start + pageSize);
}
function endedLengthDays(start, end) {
  const days = calendarDaysBetween(start, end);
  if (days == null || days < 0) return null;
  return days;
}
function endedLengthCandidates(spans, present, opts) {
  const allowed = opts.statusFilter ? new Set(opts.statusFilter) : null;
  const out = [];
  for (const span of spans) {
    if (allowed && !allowed.has(String(span.status ?? ""))) continue;
    const presented = present(span);
    if (opts.phase === "swap" && presented.phase !== "swap") continue;
    if (opts.scope === "past" && opts.phase === "cancelled" && presented.phase === "swap") continue;
    if (opts.showsEnded && presented.phase !== "completed" && presented.phase !== "cancelled" && presented.phase !== "swap") {
      continue;
    }
    if (!opts.showsEnded && opts.phase !== "all" && opts.phase !== "swap" && presented.phase !== opts.phase) continue;
    out.push({ id: span.id, days: endedLengthDays(span.startDate, presented.endDate) });
  }
  return out;
}

// src/lib/bookings.functions.ts
var admin = async () => (await Promise.resolve().then(() => (init_supabase(), supabase_exports))).supabaseAdmin;
var INCIDENT_OPERATIONAL = "id,incident_type,occurred_at,reported_at,severity,status,at_fault,drivable,claim_number,description";
var INCIDENT_WITH_MONEY = "id,incident_type,occurred_at,reported_at,severity,status,at_fault,drivable,claim_number,description,estimated_cost,actual_cost,driver_responsible_amount";
var SERVICE_OPERATIONAL = "id,item,category,status,priority,due_date,performed_on,odometer,vendor_name_raw";
var SERVICE_WITH_MONEY = "id,item,category,status,priority,due_date,performed_on,odometer,vendor_name_raw,total_cost";
var RENTAL_OPERATIONAL = "id,status,start_date,end_date,created_at,vehicle_id,driver_id,application_id,pickup_reading_id,return_reading_id";
var RENTAL_WITH_MONEY = "id,status,start_date,end_date,created_at,vehicle_id,driver_id,application_id,pickup_reading_id,return_reading_id,weekly_rate,deposit_amount,deposit_held,deposit_status,deposit_refund_amount,payment_status,next_payment_due,autopay_active";
var listInput = (d) => external_exports.object({
  q: external_exports.string().max(100).optional().default(""),
  phase: external_exports.string().max(20).optional().default("all"),
  scope: external_exports.enum(["past", "all", "completed", "cancelled"]).optional().default("all"),
  vehicleId: external_exports.string().uuid().optional(),
  sort: external_exports.string().max(20).optional().default("recent"),
  length: external_exports.enum(["default", "longest", "shortest"]).optional().default("default"),
  owes: external_exports.boolean().optional().default(false),
  page: external_exports.number().int().min(1).max(1e5).optional().default(1),
  pageSize: external_exports.number().int().min(1).max(100).optional().default(BOOKING_LIST_PAGE_SIZE)
}).parse(d);
var APPLICATION_SEARCH_COLUMNS = ["full_name", "email", "phone"];
var VEHICLE_SEARCH_COLUMNS = [
  "unit_number",
  "license_plate",
  "vin",
  "make",
  "model"
];
var SWAP_COLUMNS = "id,swap_number,rental_id,application_id,from_vehicle_id,completed_at,reason_code,reason";
async function unpaidBalances(sb, ids) {
  const { LEDGER_PAYMENT_COLUMNS: LEDGER_PAYMENT_COLUMNS2, LEDGER_RENTAL_COLUMNS: LEDGER_RENTAL_COLUMNS2, bookingBalance: bookingBalance2, ledgerPaymentFromRow: ledgerPaymentFromRow2, ledgerRentalFromRow: ledgerRentalFromRow2, ledgerToday: ledgerToday2 } = await Promise.resolve().then(() => (init_rental_ledger(), rental_ledger_exports));
  const today = ledgerToday2();
  const byRental = /* @__PURE__ */ new Map();
  const rentals = [];
  for (let i = 0; i < ids.length; i += 150) {
    const slice = ids.slice(i, i + 150);
    if (!slice.length) continue;
    const [{ data }, { data: rentalRows }] = await Promise.all([
      sb.from("payments").select(LEDGER_PAYMENT_COLUMNS2).in("rental_id", slice),
      sb.from("rentals").select(LEDGER_RENTAL_COLUMNS2).in("id", slice)
    ]);
    rentals.push(...rentalRows ?? []);
    for (const row of data ?? []) {
      const p = ledgerPaymentFromRow2(row);
      if (!p.rentalId) continue;
      (byRental.get(p.rentalId) ?? byRental.set(p.rentalId, []).get(p.rentalId)).push(p);
    }
  }
  let plans = /* @__PURE__ */ new Map();
  try {
    const { loadDailyRentPlans: loadDailyRentPlans2 } = await Promise.resolve().then(() => (init_daily_rent_plans_server(), daily_rent_plans_server_exports));
    const { supabaseAdmin: supabaseAdmin2 } = await Promise.resolve().then(() => (init_supabase(), supabase_exports));
    plans = await loadDailyRentPlans2(supabaseAdmin2);
  } catch {
  }
  const balance = /* @__PURE__ */ new Map();
  for (const r of rentals) {
    const rental = ledgerRentalFromRow2(r);
    balance.set(rental.id, bookingBalance2({ today, rental, payments: byRental.get(rental.id) ?? [], dailyPlan: plans.get(rental.id) ?? null }));
  }
  return balance;
}
async function dailyDueOf(rental, payments) {
  const { loadDailyRentPlans: loadDailyRentPlans2 } = await Promise.resolve().then(() => (init_daily_rent_plans_server(), daily_rent_plans_server_exports));
  const { supabaseAdmin: supabaseAdmin2 } = await Promise.resolve().then(() => (init_supabase(), supabase_exports));
  const { activeDailyPlan: activeDailyPlan2, rentStanding: rentStanding2 } = await Promise.resolve().then(() => (init_rent_standing(), rent_standing_exports));
  const { ledgerToday: ledgerToday2 } = await Promise.resolve().then(() => (init_rental_ledger(), rental_ledger_exports));
  const plan = (await loadDailyRentPlans2(supabaseAdmin2)).get(String(rental.id)) ?? null;
  const today = ledgerToday2();
  const active = activeDailyPlan2(plan, today);
  if (!active) return null;
  const standing = rentStanding2({
    today,
    nextPaymentDue: rental.next_payment_due ?? null,
    weeklyRate: rental.weekly_rate == null ? null : Number(rental.weekly_rate),
    payments: payments.map((p) => ({ type: p.type ?? "rent", reason: null, notes: null, status: p.status, amount: p.amount, balanceDue: p.balanceDue, lateFees: p.lateFees, dueDate: p.dueDate, paidDate: p.paidDate })),
    dailyPlan: plan
  });
  return { nextDue: standing.nextDue, rate: active.dailyRate };
}
function spanOf(r) {
  return {
    id: String(r.id),
    status: r.status ?? null,
    vehicleId: r.vehicle_id ?? null,
    applicationId: r.application_id ?? null,
    startDate: r.start_date ?? null,
    endDate: r.end_date ?? null
  };
}
function swapOf(r) {
  const completedAt = r.completed_at ? String(r.completed_at) : "";
  if (!completedAt || !r.id || !r.rental_id || !r.application_id || !r.from_vehicle_id) return null;
  return {
    id: String(r.id),
    swapNumber: r.swap_number == null ? null : Number(r.swap_number),
    rentalId: String(r.rental_id),
    applicationId: String(r.application_id),
    fromVehicleId: String(r.from_vehicle_id),
    completedAt,
    reasonCode: String(r.reason_code ?? ""),
    reason: String(r.reason ?? "")
  };
}
async function loadCompletedSwaps(sb, applicationId) {
  let q = sb.from(VEHICLE_SWAPS_TABLE).select(SWAP_COLUMNS).eq("status", "completed").limit(2e3);
  if (applicationId) q = q.eq("application_id", applicationId);
  const { data, error } = await q;
  if (error) {
    if (!tableMissing(error, VEHICLE_SWAPS_TABLE)) {
      console.error("[bookings] vehicle swaps could not be read", error.message);
    }
    return [];
  }
  return (data ?? []).flatMap((row) => {
    const swap = swapOf(row);
    return swap ? [swap] : [];
  });
}
function bookingIlikeOr(columns, term) {
  const safe = term.replace(/[,()*%\\"':]/g, "");
  return columns.map((column) => column + ".ilike.*" + safe + "*").join(",");
}
var listBookings = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(listInput).handler(async ({ data, context }) => {
  const actor = await requireStaff(context.userId);
  const canSeeMoney = tierAllows(actor.tier, "manager");
  const sb = await admin();
  const phase = isBookingPhaseFilter(data.phase) ? data.phase : "all";
  const scope = data.scope === "past" || data.scope === "completed" || data.scope === "cancelled" ? data.scope : "all";
  const showsEnded = scope !== "all";
  const statusFilter = statusesForBookingList({ scope, phase });
  const sort = BOOKING_SORTS.includes(data.sort) ? data.sort : "recent";
  const q = bookingSearchTargets(data.q);
  let searchRentalIds = null;
  if (q) {
    const [{ data: apps2 }, { data: vehs }] = await Promise.all([
      sb.from("applications").select("id").or(bookingIlikeOr(APPLICATION_SEARCH_COLUMNS, q)).limit(500),
      sb.from("vehicles").select("id").or(bookingIlikeOr(VEHICLE_SEARCH_COLUMNS, q)).limit(500)
    ]);
    const appIds2 = (apps2 ?? []).map((a) => a.id);
    const vehIds2 = (vehs ?? []).map((v) => v.id);
    const ids = /* @__PURE__ */ new Set();
    if (appIds2.length) {
      const { data: r } = await sb.from("rentals").select("id").in("application_id", appIds2).limit(2e3);
      for (const x of r ?? []) ids.add(x.id);
    }
    if (vehIds2.length) {
      const { data: r } = await sb.from("rentals").select("id").in("vehicle_id", vehIds2).limit(2e3);
      for (const x of r ?? []) ids.add(x.id);
    }
    searchRentalIds = [...ids];
  }
  const scoped = (query2) => {
    let x = query2;
    if (data.vehicleId) x = x.eq("vehicle_id", data.vehicleId);
    if (searchRentalIds) x = x.in("id", searchRentalIds);
    return x;
  };
  const empty = { active: 0, completed: 0, cancelled: 0, swap: 0 };
  if (searchRentalIds && !searchRentalIds.length) {
    return {
      rows: [],
      total: 0,
      page: data.page,
      pageSize: data.pageSize,
      counts: empty,
      canSeeMoney
    };
  }
  const { data: statusRows } = await scoped(
    sb.from("rentals").select("id,status,vehicle_id,application_id,start_date,end_date,created_at")
  ).limit(5e3);
  const classifySwaps = showsEnded || phase === "swap";
  const swaps = classifySwaps ? await loadCompletedSwaps(sb) : [];
  const spans = (statusRows ?? []).map(spanOf);
  const swapById = classifySwaps ? swapEndsByRentalId(spans, swaps) : /* @__PURE__ */ new Map();
  const counts = { ...empty };
  for (const span of spans) {
    const swap = swapById.get(span.id) ?? null;
    const p = classifySwaps ? presentRentalSpan(span, swap).phase : bookingPhase(span.status);
    if (p === "reserved") continue;
    if (showsEnded && !isPastPhase(p)) continue;
    counts[p] += 1;
  }
  const swapIds = [...swapById.keys()];
  if (phase === "swap" && !swapIds.length) {
    return { rows: [], total: 0, page: data.page, pageSize: data.pageSize, counts, canSeeMoney };
  }
  const lengthOrder = data.length === "longest" || data.length === "shortest" ? data.length : "default";
  let lengthPageIds = null;
  let lengthTotal = null;
  let owesCount = null;
  const createdAtOf = new Map(
    (statusRows ?? []).map((row) => [String(row.id), String(row.created_at ?? "")])
  );
  if (data.owes && !canSeeMoney) {
    return { rows: [], total: 0, page: data.page, pageSize: data.pageSize, counts, canSeeMoney, owesCount: null };
  }
  if (canSeeMoney && showsEnded) {
    const matched = endedLengthCandidates(
      spans,
      (span) => presentRentalSpan(span, swapById.get(span.id) ?? null),
      { statusFilter, scope, phase, showsEnded }
    );
    const balances = await unpaidBalances(sb, matched.map((row) => row.id));
    const owing = matched.filter((row) => owesAmount(balances.get(row.id) ?? 0));
    owesCount = owing.length;
    if (data.owes) {
      const ordered = lengthOrder === "default" ? [...owing].sort((a, b) => {
        const createdA = createdAtOf.get(a.id) ?? "";
        const createdB = createdAtOf.get(b.id) ?? "";
        if (createdA !== createdB) {
          return sort === "oldest" ? createdA.localeCompare(createdB) : createdB.localeCompare(createdA);
        }
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      }) : orderByLength(owing, (row) => row.days, lengthOrder);
      lengthTotal = ordered.length;
      lengthPageIds = pageOf(ordered, data.page, data.pageSize).map((row) => row.id);
      if (!lengthPageIds.length) {
        return {
          rows: [],
          total: lengthTotal,
          page: data.page,
          pageSize: data.pageSize,
          counts,
          canSeeMoney,
          owesCount
        };
      }
    }
  }
  if (lengthOrder !== "default" && !data.owes) {
    const matched = endedLengthCandidates(
      spans,
      (span) => presentRentalSpan(span, swapById.get(span.id) ?? null),
      { statusFilter, scope, phase, showsEnded }
    );
    const ordered = orderByLength(matched, (row) => row.days, lengthOrder);
    lengthTotal = ordered.length;
    lengthPageIds = pageOf(ordered, data.page, data.pageSize).map((row) => row.id);
    if (!lengthPageIds.length) {
      return { rows: [], total: lengthTotal, page: data.page, pageSize: data.pageSize, counts, canSeeMoney, owesCount };
    }
  }
  let query = scoped(
    sb.from("rentals").select(canSeeMoney ? RENTAL_WITH_MONEY : RENTAL_OPERATIONAL, { count: "exact" })
  );
  const from = (data.page - 1) * data.pageSize;
  if (lengthPageIds) {
    query = query.in("id", lengthPageIds);
  } else {
    if (statusFilter) query = query.in("status", statusFilter);
    if (phase === "swap") query = query.in("id", swapIds);
    else if (scope === "past" && phase === "cancelled" && swapIds.length) {
      query = query.not("id", "in", `(${swapIds.join(",")})`);
    }
    if (sort === "oldest")
      query = query.order("created_at", { ascending: true, nullsFirst: false });
    else query = query.order("created_at", { ascending: false, nullsFirst: false });
    query = query.order("id", { ascending: true });
    query = query.range(from, from + data.pageSize - 1);
  }
  const { data: rentals, count } = await query;
  const rows2 = rentals ?? [];
  const appIds = [...new Set(rows2.map((r) => r.application_id).filter(Boolean))];
  const vehIds = [...new Set(rows2.map((r) => r.vehicle_id).filter(Boolean))];
  const [apps, vehicles] = await Promise.all([
    appIds.length ? sb.from("applications").select("id,full_name,email").in("id", appIds) : Promise.resolve({ data: [] }),
    vehIds.length ? sb.from("vehicles").select("id,unit_number,year,make,model,license_plate,vin").in("id", vehIds) : Promise.resolve({ data: [] })
  ]);
  const thumbs = await loadVehicleThumbnailPaths(sb, vehIds);
  const appById = new Map((apps.data ?? []).map((a) => [String(a.id), a]));
  const vehById = new Map((vehicles.data ?? []).map((v) => [String(v.id), v]));
  const balance = canSeeMoney && rows2.length ? await unpaidBalances(sb, rows2.map((r) => String(r.id))) : /* @__PURE__ */ new Map();
  const dailyRates = /* @__PURE__ */ new Map();
  if (canSeeMoney && rows2.length) {
    try {
      const { loadDailyRentPlans: loadDailyRentPlans2 } = await Promise.resolve().then(() => (init_daily_rent_plans_server(), daily_rent_plans_server_exports));
      const { supabaseAdmin: supabaseAdmin2 } = await Promise.resolve().then(() => (init_supabase(), supabase_exports));
      const { activeDailyPlan: activeDailyPlan2 } = await Promise.resolve().then(() => (init_rent_standing(), rent_standing_exports));
      const { ledgerToday: ledgerToday2 } = await Promise.resolve().then(() => (init_rental_ledger(), rental_ledger_exports));
      const plans = await loadDailyRentPlans2(supabaseAdmin2);
      const today = ledgerToday2();
      for (const r of rows2) {
        const active = activeDailyPlan2(plans.get(String(r.id)) ?? null, today);
        if (active && String(r.status ?? "") === "active") dailyRates.set(String(r.id), active.dailyRate);
      }
    } catch {
    }
  }
  let revenue = null;
  if (canSeeMoney && appIds.length) {
    const { loadDriverRevenue: loadDriverRevenue2 } = await Promise.resolve().then(() => (init_driver_revenue_server(), driver_revenue_server_exports));
    revenue = await loadDriverRevenue2(sb, appIds);
  }
  const out = rows2.map((r) => {
    const app = r.application_id ? appById.get(String(r.application_id)) : void 0;
    const veh = r.vehicle_id ? vehById.get(String(r.vehicle_id)) : void 0;
    const span = spanOf(r);
    const presented = presentRentalSpan(span, swapById.get(span.id) ?? null);
    const phaseOf = presented.phase;
    const endDate = presented.endDate;
    const row = {
      id: String(r.id),
      source: "rental",
      phase: phaseOf,
      status: r.status ?? null,
      startDate: span.startDate,
      endDate,
      openEnded: !endDate && phaseOf === "active",
      ...showsEnded && presented.lengthLabel ? { lengthLabel: presented.lengthLabel } : {},
      driverName: app?.full_name ?? null,
      driverEmail: app?.email ?? null,
      applicationId: r.application_id ?? null,
      driverUserId: r.driver_id ?? null,
      vehicleId: r.vehicle_id ?? null,
      unitNumber: veh?.unit_number ?? null,
      vehicleLabel: vehicleLabelOf(veh) ?? null,
      plate: veh?.license_plate ?? null,
      vinLast6: vinLast6(veh?.vin) || null,
      thumbnailPath: r.vehicle_id ? thumbs.get(String(r.vehicle_id)) ?? null : null
    };
    if (canSeeMoney) {
      row.weeklyRate = r.weekly_rate == null ? null : Number(r.weekly_rate);
      if (dailyRates.has(String(r.id))) row.dailyRate = dailyRates.get(String(r.id)) ?? null;
      row.paymentStatus = r.payment_status ?? null;
      row.depositStatus = r.deposit_status ?? null;
      row.balanceDue = balance.get(String(r.id)) ?? 0;
      row.driverRevenue = revenue?.ok && r.application_id ? revenue.totals[String(r.application_id)] ?? 0 : null;
    }
    return row;
  });
  if (lengthPageIds) {
    const rank = new Map(lengthPageIds.map((id, index) => [id, index]));
    out.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  } else if (sort === "driver") {
    out.sort((a, b) => (a.driverName ?? "~").localeCompare(b.driverName ?? "~"));
  } else if (sort === "vehicle") {
    out.sort((a, b) => (a.unitNumber ?? "~").localeCompare(b.unitNumber ?? "~"));
  }
  return {
    rows: out,
    total: lengthTotal ?? count ?? 0,
    page: data.page,
    pageSize: data.pageSize,
    counts,
    canSeeMoney,
    owesCount
  };
});
var getBooking = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator((d) => external_exports.object({ rentalId: external_exports.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const actor = await requireStaff(context.userId);
  const canSeeMoney = tierAllows(actor.tier, "manager");
  const sb = await admin();
  const { data: r } = await sb.from("rentals").select(canSeeMoney ? RENTAL_WITH_MONEY : RENTAL_OPERATIONAL).eq("id", data.rentalId).maybeSingle();
  if (!r) return null;
  const rental = r;
  const rentalSpan = spanOf(rental);
  let swapForRental = null;
  if (rentalSpan.applicationId && isCancelledRentalStatus(rentalSpan.status)) {
    const [swaps, peers] = await Promise.all([
      loadCompletedSwaps(sb, rentalSpan.applicationId),
      sb.from("rentals").select("id,status,vehicle_id,application_id,start_date,end_date").eq("application_id", rentalSpan.applicationId).limit(200)
    ]);
    const peerSpans = (peers.data ?? []).map(spanOf);
    if (!peerSpans.some((s2) => s2.id === rentalSpan.id)) peerSpans.push(rentalSpan);
    swapForRental = swapEndsByRentalId(peerSpans, swaps).get(rentalSpan.id) ?? null;
  }
  const presented = presentRentalSpan(rentalSpan, swapForRental);
  const phaseOf = presented.phase;
  const readingIds = [rental.pickup_reading_id, rental.return_reading_id].filter(
    Boolean
  );
  const [app, veh, insp, agree, siblingRes, readings, media, inc, svc] = await Promise.all([
    rental.application_id ? sb.from("applications").select("id,full_name,email,phone,status,user_id").eq("id", String(rental.application_id)).maybeSingle() : Promise.resolve({ data: null }),
    rental.vehicle_id ? sb.from("vehicles").select("id,unit_number,year,make,model,license_plate,vin,color,status").eq("id", String(rental.vehicle_id)).maybeSingle() : Promise.resolve({ data: null }),
    sb.from("inspections").select(
      "id,inspection_type,status,started_at,completed_at,odometer,inspector_name,driver_signed_at"
    ).eq("rental_id", data.rentalId).order("created_at", { ascending: false }),
    // The agreement is prepared and signed before the rental exists, so its
    // rental_id can be null: read it by rental OR by the same person while
    // unlinked, then keep the ones that fit this booking (booking-links.ts).
    sb.from("agreements").select("id,title,status,sent_at,signed_at,voided_at,archive_status,document_id,rental_id,application_id,vehicle_id").or(
      rental.application_id ? `rental_id.eq.${data.rentalId},and(rental_id.is.null,application_id.eq.${String(rental.application_id)})` : `rental_id.eq.${data.rentalId}`
    ).order("created_at", { ascending: false }),
    rental.application_id ? sb.from("rentals").select("id,vehicle_id,status").eq("application_id", String(rental.application_id)).neq("id", data.rentalId) : Promise.resolve({ data: [] }),
    // A rental may point at neither reading. PostgREST cannot parse an empty
    // `in()` list, so an unguarded ask here would fail the whole record for
    // exactly the rentals with the least on them.
    readingIds.length ? sb.from("odometer_readings").select("id,mileage").in("id", readingIds) : Promise.resolve({ data: [] }),
    sb.from("condition_media").select("id,inspection_id").eq("rental_id", data.rentalId),
    // Two literal column lists rather than one built from a flag: the typed
    // client parses the select string at the type level, so a conditional
    // expression is not something it can read.
    sb.from("incidents").select(canSeeMoney ? INCIDENT_WITH_MONEY : INCIDENT_OPERATIONAL).eq("rental_id", data.rentalId).order("occurred_at", { ascending: false, nullsFirst: false }),
    sb.from("maintenance_records").select(canSeeMoney ? SERVICE_WITH_MONEY : SERVICE_OPERATIONAL).eq("rental_id", data.rentalId).order("performed_on", { ascending: false, nullsFirst: false })
  ]);
  const mileageById = new Map(
    (readings.data ?? []).map((x) => [
      String(x.id),
      Number(x.mileage)
    ])
  );
  const photosByInspection = /* @__PURE__ */ new Map();
  for (const m of media.data ?? []) {
    const key = String(m.inspection_id ?? "");
    if (key) photosByInspection.set(key, (photosByInspection.get(key) ?? 0) + 1);
  }
  const inspections = (insp.data ?? []).map((i) => ({
    id: String(i.id),
    type: i.inspection_type ?? null,
    status: i.status ?? null,
    startedAt: i.started_at ?? null,
    completedAt: i.completed_at ?? null,
    odometer: i.odometer == null ? null : Number(i.odometer),
    inspector: i.inspector_name ?? null,
    driverSignedAt: i.driver_signed_at ?? null,
    photoCount: photosByInspection.get(String(i.id)) ?? 0
  }));
  const bookingRef = {
    id: data.rentalId,
    applicationId: rental.application_id ?? null,
    vehicleId: rental.vehicle_id ?? null
  };
  const siblings = (siblingRes.data ?? []).map((x) => ({
    id: String(x.id),
    vehicleId: x.vehicle_id ?? null,
    status: x.status ?? null
  }));
  const agreementRows = selectBookingAgreements(
    (agree.data ?? []).map((a) => ({
      ...a,
      rental_id: a.rental_id ?? null,
      application_id: a.application_id ?? null,
      vehicle_id: a.vehicle_id ?? null
    })),
    bookingRef,
    siblings
  );
  const { loadAgreementOpens: loadAgreementOpens2 } = await Promise.resolve().then(() => (init_agreement_opens_server(), agreement_opens_server_exports));
  const { opensFor: opensFor2 } = await Promise.resolve().then(() => (init_agreement_opens(), agreement_opens_exports));
  const agreementOpens = await loadAgreementOpens2(sb, agreementRows.map((a) => String(a.id)));
  const agreements = agreementRows.map((a) => ({
    id: String(a.id),
    title: a.title ?? null,
    status: a.status ?? null,
    sentAt: a.sent_at ?? null,
    signedAt: a.signed_at ?? null,
    voidedAt: a.voided_at ?? null,
    archiveStatus: a.archive_status ?? null,
    documentId: a.document_id ?? null,
    opens: opensFor2(agreementOpens, String(a.id))
  }));
  const incidents = (inc.data ?? []).map((i) => {
    const row = {
      id: String(i.id),
      type: i.incident_type ?? null,
      occurredAt: i.occurred_at ?? null,
      reportedAt: i.reported_at ?? null,
      severity: i.severity ?? null,
      status: i.status ?? null,
      atFault: i.at_fault ?? null,
      drivable: i.drivable ?? null,
      claimNumber: i.claim_number ?? null,
      description: i.description ?? null
    };
    if (canSeeMoney) {
      row.estimatedCost = i.estimated_cost == null ? null : Number(i.estimated_cost);
      row.actualCost = i.actual_cost == null ? null : Number(i.actual_cost);
      row.driverResponsible = i.driver_responsible_amount == null ? null : Number(i.driver_responsible_amount);
    }
    return row;
  });
  const maintenance = (svc.data ?? []).map((m) => {
    const row = {
      id: String(m.id),
      item: m.item ?? null,
      category: m.category ?? null,
      status: m.status ?? null,
      priority: m.priority ?? null,
      dueDate: m.due_date ?? null,
      performedOn: m.performed_on ?? null,
      odometer: m.odometer == null ? null : Number(m.odometer),
      vendorName: m.vendor_name_raw ?? null
    };
    if (canSeeMoney) row.totalCost = m.total_cost == null ? null : Number(m.total_cost);
    return row;
  });
  let money2;
  let paymentCount = 0;
  let chargeCount = 0;
  if (canSeeMoney) {
    const [pay, charges] = await Promise.all([
      sb.from("payments").select("id,type,reason,notes,status,amount,late_fees,balance_due,due_date,paid_date,net_collected,rental_id,driver_id,created_at").or(
        rental.application_id ? `rental_id.eq.${data.rentalId},and(rental_id.is.null,driver_id.eq.${String(rental.application_id)})` : `rental_id.eq.${data.rentalId}`
      ).order("due_date", { ascending: false, nullsFirst: false }),
      sb.from("toll_charges").select("id,charge_type,agency,amount,admin_fee,status,occurred_at").eq("rental_id", data.rentalId).order("occurred_at", { ascending: false, nullsFirst: false })
    ]);
    const { withoutSupersededCharges: withoutSupersededCharges2 } = await Promise.resolve().then(() => (init_superseded_charges(), superseded_charges_exports));
    const payments = withoutSupersededCharges2(pay.data ?? []).filter(
      (p) => paymentBelongsToBooking(
        { rental_id: p.rental_id ?? null, driver_id: p.driver_id ?? null },
        bookingRef,
        siblings
      )
    ).map((p) => ({
      id: String(p.id),
      type: p.type ?? null,
      status: p.status ?? null,
      amount: Number(p.amount ?? 0),
      lateFees: p.late_fees == null ? null : Number(p.late_fees),
      balanceDue: p.balance_due == null ? null : Number(p.balance_due),
      dueDate: p.due_date ?? null,
      paidDate: p.paid_date ?? null,
      netCollected: p.net_collected == null ? null : Number(p.net_collected)
    }));
    const chargeRows = (charges.data ?? []).map((c) => ({
      id: String(c.id),
      chargeType: c.charge_type ?? null,
      agency: c.agency ?? null,
      amount: Number(c.amount ?? 0),
      adminFee: c.admin_fee == null ? null : Number(c.admin_fee),
      status: c.status ?? null,
      occurredAt: c.occurred_at ?? null
    }));
    paymentCount = payments.length;
    chargeCount = chargeRows.length;
    money2 = {
      payments,
      charges: chargeRows,
      deposit: {
        amount: rental.deposit_amount == null ? null : Number(rental.deposit_amount),
        held: rental.deposit_held ?? null,
        status: rental.deposit_status ?? null,
        refunded: rental.deposit_refund_amount == null ? null : Number(rental.deposit_refund_amount)
      }
    };
  }
  const appRow = app.data ?? null;
  const vehRow = veh.data ?? null;
  const pickup = rental.pickup_reading_id ? mileageById.get(String(rental.pickup_reading_id)) ?? null : null;
  const ret = rental.return_reading_id ? mileageById.get(String(rental.return_reading_id)) ?? null : null;
  const booking = {
    id: String(rental.id),
    source: "rental",
    phase: phaseOf,
    status: rental.status ?? null,
    startDate: rentalSpan.startDate,
    endDate: presented.endDate,
    openEnded: !presented.endDate && phaseOf === "active",
    ...presented.lengthLabel ? { lengthLabel: presented.lengthLabel } : {},
    driverName: appRow?.full_name ?? null,
    driverEmail: appRow?.email ?? null,
    applicationId: rental.application_id ?? null,
    driverUserId: rental.driver_id ?? null,
    vehicleId: rental.vehicle_id ?? null,
    unitNumber: vehRow?.unit_number ?? null,
    vehicleLabel: vehicleLabelOf(vehRow) ?? null,
    plate: vehRow?.license_plate ?? null,
    vinLast6: vinLast6(vehRow?.vin) || null,
    thumbnailPath: rental.vehicle_id ? (await loadVehicleThumbnailPaths(sb, [String(rental.vehicle_id)])).get(String(rental.vehicle_id)) ?? null : null
  };
  if (canSeeMoney) {
    booking.weeklyRate = rental.weekly_rate == null ? null : Number(rental.weekly_rate);
    booking.paymentStatus = rental.payment_status ?? null;
    booking.depositStatus = rental.deposit_status ?? null;
    booking.autopayActive = rental.autopay_active === true;
    booking.nextPaymentDue = rental.next_payment_due ?? null;
    try {
      const daily = await dailyDueOf(rental, money2?.payments ?? []);
      if (daily) {
        booking.nextPaymentDue = daily.nextDue;
        booking.dailyRate = daily.rate;
      }
    } catch {
    }
    booking.nextCharge = null;
    try {
      const { rentalAutopayStatus: rentalAutopayStatus2 } = await Promise.resolve().then(() => (init_autopay_status_server(), autopay_status_server_exports));
      const status3 = await rentalAutopayStatus2(sb, String(rental.id));
      if (status3) {
        booking.autopayActive = status3.autopay;
        booking.nextCharge = status3.nextCharge;
      }
    } catch {
    }
    booking.balanceDue = (money2?.payments ?? []).filter((p) => p.status !== "paid").reduce((n3, p) => n3 + (p.balanceDue ?? p.amount ?? 0), 0);
  }
  return {
    booking,
    driver: {
      applicationId: rental.application_id ?? null,
      name: appRow?.full_name ?? null,
      email: appRow?.email ?? null,
      phone: appRow?.phone ?? null,
      applicationStatus: appRow?.status ?? null,
      portalUserId: rental.driver_id ?? null
    },
    vehicle: vehRow ? {
      id: String(vehRow.id),
      unitNumber: vehRow.unit_number ?? null,
      label: vehicleLabelOf(vehRow),
      plate: vehRow.license_plate ?? null,
      vin: vehRow.vin ?? null,
      color: vehRow.color ?? null,
      status: vehRow.status ?? null
    } : null,
    mileage: { pickup, return: ret },
    inspections,
    agreements,
    incidents,
    maintenance,
    money: money2,
    counts: {
      inspections: inspections.length,
      agreements: agreements.length,
      conditionPhotos: (media.data ?? []).length,
      payments: paymentCount,
      charges: chargeCount,
      incidents: incidents.length,
      maintenance: maintenance.length
    },
    canManage: canSeeMoney,
    unavailable: bookingUnavailable({
      phase: phaseOf,
      applicationId: rental.application_id ?? null,
      startDate: rentalSpan.startDate,
      endDate: presented.endDate,
      pickupMileage: pickup,
      returnMileage: ret,
      inspectionCount: inspections.length,
      agreementCount: agreements.length
    }),
    canSeeMoney
  };
});
export {
  getBooking,
  listBookings
};
