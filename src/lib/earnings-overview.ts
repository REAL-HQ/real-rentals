/**
 * Overview layout helpers for Accounting > Earnings. Pure. They only rearrange
 * numbers the Owner P&L already loaded: which statement lines show, which
 * source and renter rows are the top ones, and which attention items are
 * non-zero. No reads and no writes.
 */
import { formatDateUs } from "@/lib/fixed-costs";
import { EXPENSES_HELP } from "@/lib/earnings-hub";
import { ledgerTollCents, netAfterReserve, netWithLedgerTolls, reserveSetAside } from "@/lib/owner-pnl-fixed";

export type MoneyCell = number | string | null;

export type StatementRow = {
  id: string;
  label: string;
  help: string;
  current: MoneyCell;
  previous: MoneyCell;
  change: MoneyCell;
  parentId: string | null;
  /** Stays on screen when every amount is zero. */
  always: boolean;
};

type MonthBits = {
  revenueCents: number | null;
  refundsCents: number | null;
  expenseCents: number | null;
  netCents: number | null;
  feesComplete: boolean;
  revenueComplete: boolean;
  expensesComplete: boolean;
  refundsComplete: boolean;
};

type FixedPick = {
  totalCents: number;
  commercialCents: number;
  renterCents: number;
  gpsCents: number;
  reserveCents: number;
};

export type StatementInput = {
  current: MonthBits;
  previous: MonthBits | null;
  change: { revenueCents: number | null; refundsCents: number | null; expenseCents: number | null; netCents: number | null } | null;
  companyFeesCents: number | null;
  priorCompanyFeesCents: number | null;
  fixed?: { since: string; current: FixedPick | null; previous: FixedPick | null } | null;
  /** Toll and ticket bills for this period, from the same ledger read as the Earnings tiles. */
  tollsCents?: number | null;
};

const REFUNDS_HELP = "Money returned to renters. Taken off the total.";
const FEES_HELP = "Stripe processing fees. A company cost, not split by car, so each car net is revenue minus refunds minus expenses.";
const RESERVE_HELP = "A set-aside. It is not an expense and it does not lower Net. It shrinks, down to $0, to keep each car at its goal. Real repairs still show in Expenses.";
const NET_AFTER_RESERVE_HELP = "Net minus the reserve set-aside. The set-aside is not an expense.";
const NET_HELP = "Gross revenue minus refunds, expenses, tolls and tickets, fixed costs and fees. Renter reimbursements are included in expenses. The reserve set-aside is shown below and is not included.";
const TOLLS_HELP = "Toll and ticket bills for this period. They lower Net on this statement and on the Earnings tiles.";
const REVENUE_HELP = "Verified Stripe charges plus recorded payments, before refunds. Held funds are excluded.";

/** Explanatory paragraphs that moved onto ? tips. Factual notes stay on the page. */
const STANDING_NOTES = new Set([
  "Stripe fees are a company cost. They are not split by car, so each car net is revenue minus refunds minus expenses.",
  "All-time figures show only under All Time. The CSV keeps whole-company all-time columns, which ignore the filters.",
  "The reserve set-aside is not an expense and does not lower Net. It is shown below Net. Real repairs still show in Expenses.",
]);

export function amountIsZero(value: MoneyCell): boolean {
  return value === null || value === 0;
}

export function rowIsZero(row: Pick<StatementRow, "current" | "previous" | "change">): boolean {
  return amountIsZero(row.current) && amountIsZero(row.previous) && amountIsZero(row.change);
}

function netIsPartial(month: MonthBits): boolean {
  return !month.feesComplete && month.revenueComplete && month.expensesComplete && month.refundsComplete;
}

/**
 * P&L lines in statement order. Fixed Costs sits under Expenses, and its
 * parts sit under Fixed Costs. A filter that turns Fixed Costs off leaves
 * those lines out, same as before.
 */
export function statementRows(input: StatementInput): StatementRow[] {
  const prev = input.previous;
  const change = input.change;
  const rows: StatementRow[] = [
    { id: "revenue", label: "Revenue", help: REVENUE_HELP, current: input.current.revenueCents, previous: prev?.revenueCents ?? null, change: change?.revenueCents ?? null, parentId: null, always: true },
    { id: "refunds", label: "Refunds", help: REFUNDS_HELP, current: input.current.refundsCents, previous: prev?.refundsCents ?? null, change: change?.refundsCents ?? null, parentId: null, always: false },
    { id: "expenses", label: "Expenses", help: EXPENSES_HELP, current: input.current.expenseCents, previous: prev?.expenseCents ?? null, change: change?.expenseCents ?? null, parentId: null, always: true },
  ];
  const tolls = ledgerTollCents(input.tollsCents);
  if (tolls !== 0) {
    rows.push({
      id: "tolls",
      label: "Tolls & Tickets",
      help: TOLLS_HELP,
      current: tolls,
      previous: null,
      change: null,
      parentId: null,
      always: false,
    });
  }
  const fx = input.fixed?.current ? input.fixed : null;
  if (fx?.current) {
    const cur = fx.current;
    const prior = fx.previous;
    const since = fx.since
      ? `Counted in full each month from ${formatDateUs(fx.since)}. Commercial insurance, GPS, and Spare Trackers are company costs split across the cars.`
      : "Company costs counted in full each month. Commercial insurance, GPS, and Spare Trackers are split across the cars.";
    const line = (id: string, label: string, help: string, pick: (l: FixedPick) => number, parentId: string | null): StatementRow => ({
      id,
      label,
      help,
      parentId,
      always: false,
      current: pick(cur),
      previous: prior ? pick(prior) : null,
      change: prior ? pick(cur) - pick(prior) : null,
    });
    rows.push(line("fixed", "Fixed Costs", since, (l) => reserveSetAside(l).expenseCents, "expenses"));
    rows.push(line("commercial", "Commercial Insurance", "The fleet's commercial insurance, split across the cars.", (l) => l.commercialCents, "fixed"));
    rows.push(line("renter_insurance", "Renter Insurance", "Renter policy cost charged as a fixed cost.", (l) => l.renterCents, "fixed"));
    rows.push(line("gps", "GPS", "Tracker fees, spare trackers included. A recorded GPS bill is left out when Fixed Costs already charge one.", (l) => l.gpsCents, "fixed"));
  }
  const feesChange = input.companyFeesCents === null || input.priorCompanyFeesCents === null ? null : input.companyFeesCents - input.priorCompanyFeesCents;
  rows.push({
    id: "fees",
    label: "Fees",
    help: FEES_HELP,
    current: input.companyFeesCents === null ? "Unavailable" : input.companyFeesCents,
    previous: input.priorCompanyFeesCents,
    change: feesChange,
    parentId: null,
    always: false,
  });
  const currentNet: MoneyCell = netIsPartial(input.current) ? "Partial" : netWithLedgerTolls(input.current.netCents, tolls);
  const previousNet: MoneyCell = prev ? (netIsPartial(prev) ? "Partial" : prev.netCents) : null;
  const netChange = typeof currentNet === "number" && typeof previousNet === "number"
    ? (Number.isSafeInteger(currentNet - previousNet) ? currentNet - previousNet : null)
    : (change?.netCents ?? null);
  rows.push({
    id: "net",
    label: "Net",
    help: NET_HELP,
    current: currentNet,
    previous: previousNet,
    change: netChange,
    parentId: null,
    always: true,
  });
  const reserveNow = fx?.current?.reserveCents ?? 0;
  const reservePrev = fx?.previous?.reserveCents ?? 0;
  if (fx?.current && (reserveNow !== 0 || reservePrev !== 0)) {
    const netValue = rows[rows.length - 1]?.current;
    const priorNet = rows[rows.length - 1]?.previous;
    rows.push({
      id: "reserve",
      label: "Reserve Set-Aside",
      help: RESERVE_HELP,
      current: reserveNow,
      previous: fx.previous ? reservePrev : null,
      change: fx.previous ? reserveNow - reservePrev : null,
      parentId: null,
      always: false,
    });
    rows.push({
      id: "net_after_reserve",
      label: "Net After Reserve",
      help: NET_AFTER_RESERVE_HELP,
      current: typeof netValue === "number" ? netAfterReserve(netValue, reserveNow) : netValue,
      previous: typeof priorNet === "number" ? netAfterReserve(priorNet, reservePrev) : priorNet,
      change: typeof netValue === "number" && typeof priorNet === "number"
        ? (netAfterReserve(netValue, reserveNow) ?? 0) - (netAfterReserve(priorNet, reservePrev) ?? 0)
        : null,
      parentId: null,
      always: false,
    });
  }
  return rows;
}

/** Hide $0 lines. A row stays hidden until every parent above it is open. */
export function visibleStatementRows(rows: readonly StatementRow[], opts: { showZeros: boolean; expandedIds: readonly string[] }): StatementRow[] {
  const expanded = new Set(opts.expandedIds);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const tucked = (row: StatementRow) => {
    let parentId = row.parentId;
    while (parentId) {
      if (!expanded.has(parentId)) return true;
      parentId = byId.get(parentId)?.parentId ?? null;
    }
    return false;
  };
  return rows.filter((row) => {
    if (tucked(row)) return false;
    if (opts.showZeros || row.always) return true;
    return !rowIsZero(row);
  });
}

/** Non-zero rows, largest first. Show All reveals every non-zero row. Zeros stay out. */
export function topNonZero<T>(rows: readonly T[], cents: (row: T) => number, showAll: boolean, limit = 5): { shown: T[]; more: number; zeroCount: number } {
  const nonzero = rows.filter((row) => cents(row) !== 0);
  const ranked = [...nonzero].sort((a, b) => cents(b) - cents(a) || 0);
  const zeroCount = rows.length - nonzero.length;
  if (showAll || ranked.length <= limit) return { shown: ranked, more: 0, zeroCount };
  return { shown: ranked.slice(0, limit), more: ranked.length - limit, zeroCount };
}

export type AttentionItem = { id: string; label: string; cents: number; detail?: string };

/**
 * Open charges, held funds, and unattributed payments. Overdue stays on the
 * KPI row, so it is not repeated here. An all-zero snapshot returns nothing.
 */
export function attentionItems(input: {
  openCents: number;
  openCount: number;
  depositsHeldCents: number;
  depositCount: number;
  unattributedRevenueCents: number | null;
  unattributedCount: number;
  depositsExcludedCents?: number | null;
  depositRefundsExcludedCents?: number | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (input.openCents > 0) {
    const n = input.openCount;
    items.push({ id: "open", label: "Open", cents: input.openCents, detail: `${n} ${n === 1 ? "Charge" : "Charges"}` });
  }
  if (input.depositsHeldCents > 0) {
    const n = input.depositCount;
    items.push({ id: "held", label: "Held Funds", cents: input.depositsHeldCents, detail: `${n} ${n === 1 ? "Rental" : "Rentals"}` });
  }
  if ((input.depositsExcludedCents ?? 0) > 0) items.push({ id: "excluded", label: "Held Funds Excluded", cents: input.depositsExcludedCents ?? 0 });
  if ((input.depositRefundsExcludedCents ?? 0) > 0) items.push({ id: "returned", label: "Held Funds Returned", cents: input.depositRefundsExcludedCents ?? 0 });
  const unattributed = input.unattributedRevenueCents ?? 0;
  if (unattributed > 0 || input.unattributedCount > 0) {
    const n = input.unattributedCount;
    items.push({
      id: "unattributed",
      label: "Unattributed",
      cents: unattributed,
      detail: n > 0 ? `${n} ${n === 1 ? "Payment" : "Payments"}` : undefined,
    });
  }
  return items;
}

/** Notes that are facts about this range, not the standing explanations. */
export function factualNotes(notes: readonly string[]): string[] {
  return notes.filter((note) => !STANDING_NOTES.has(note) && !note.startsWith("Fixed Costs count from "));
}
