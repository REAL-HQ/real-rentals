// Loan Agreement template (Dolmar t1090u): the lender loan agreement used in
// September 2026, filled from ten fields. Client-safe: no bank details here.
// The Exhibit A wire details are added on the server for the sent copy only
// (a server-only module); this file only prints a placeholder row.
//
// Wording is the agreement as sent, with three decided changes: the borrower is
// "Real Rentals LLC, a Florida limited liability company", Section 5(a) says
// "full limited liability company power", and the Exhibit B TOTAL row has no
// dash. Dates print like Dec 24, 2026. Everything computed (total repaid,
// interest, final date, schedule, amounts in words) comes from the fields.
import { layoutSafeValue } from "@/lib/agreement-layout";
import { numberWords, ordinal, ownerDateLabel } from "@/lib/owner-agreement";

type Values = Record<string, string>;

export const LOAN_DEFAULTS = { payments: "15", lateFee: "250", graceDays: "5" } as const;
export const WIRE_PLACEHOLDER = "Wire details provided on the sent copy.";
export const WIRE_PLACEHOLDER_ROW = "| Wire Details | " + WIRE_PLACEHOLDER;

const cents = (n: number) => Math.round(n * 100);
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function isYmd(s: string | undefined): boolean {
  if (!s || !YMD.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function moneyOf(s: string | undefined): number | null {
  const t = String(s ?? "").replace(/[$,\s]/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return Number.NaN;
  return Number(t);
}
function intOf(s: string | undefined): number | null {
  const t = String(s ?? "").replace(/[,\s]/g, "");
  if (!t) return null;
  if (!/^\d+$/.test(t)) return Number.NaN;
  return Number(t);
}
function addMonths(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
const usd2 = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const s = (v: string | undefined) => layoutSafeValue(String(v ?? "").trim());

const ONES = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function below1000(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
  const r = n % 100;
  return ONES[Math.floor(n / 100)] + " Hundred" + (r ? " " + below1000(r) : "");
}
function wordsTitle(n: number): string {
  if (n === 0) return "Zero";
  const out: string[] = [];
  const m = Math.floor(n / 1_000_000), k = Math.floor((n % 1_000_000) / 1000), r = n % 1000;
  if (m) out.push(below1000(m) + " Million");
  if (k) out.push(below1000(k) + " Thousand");
  if (r) out.push(below1000(r));
  return out.join(" ");
}
/** "Forty-Eight Thousand and 00/100 Dollars" for 48000. */
export function dollarWords(n: number): string {
  const c = cents(n);
  return wordsTitle(Math.floor(c / 100)) + " and " + String(c % 100).padStart(2, "0") + "/100 Dollars";
}

const DAY_WORDS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth", "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh", "twenty-eighth"];

export type LoanRow = { n: number; date: string; amount: number; remaining: number };
export type LoanTerms = { principal: number; monthly: number; count: number; total: number; interest: number; pct: number; first: string; final: string; dueDay: number; rows: LoanRow[] };

/** Everything computed from the fields, or null until the money, count and first date are valid. */
export function loanTerms(v: Values): LoanTerms | null {
  const principal = moneyOf(v.loanAmount), monthly = moneyOf(v.monthlyPayment), count = intOf(v.payments);
  if (principal === null || monthly === null || count === null || Number.isNaN(principal) || Number.isNaN(monthly) || Number.isNaN(count)) return null;
  if (!(principal > 0) || !(monthly > 0) || !(count > 0) || count > 120 || !isYmd(v.firstPayment)) return null;
  const totalC = cents(monthly) * count;
  const rows: LoanRow[] = [];
  for (let i = 0; i < count; i++) rows.push({ n: i + 1, date: addMonths(v.firstPayment, i), amount: monthly, remaining: (totalC - cents(monthly) * (i + 1)) / 100 });
  const interestC = totalC - cents(principal);
  return {
    principal, monthly, count, total: totalC / 100, interest: interestC / 100,
    pct: Math.round((interestC / cents(principal)) * 10000) / 100,
    first: v.firstPayment, final: rows[rows.length - 1].date, dueDay: Number(v.firstPayment.slice(8, 10)), rows,
  };
}

function pctText(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/** What is wrong with the filled values, as short sentences for staff (the plain missing-field checks run first). */
export function loanProblems(v: Values): string[] {
  const p: string[] = [];
  const principal = moneyOf(v.loanAmount), monthly = moneyOf(v.monthlyPayment), count = intOf(v.payments), late = moneyOf(v.lateFee), grace = intOf(v.graceDays);
  if (principal !== null && !Number.isNaN(principal) && !(principal > 0)) p.push("Loan Amount must be more than 0");
  if (monthly !== null && !Number.isNaN(monthly) && !(monthly > 0)) p.push("Monthly Payment must be more than 0");
  if (principal !== null && principal > 100_000_000) p.push("Loan Amount is too large");
  if (count !== null && !Number.isNaN(count) && (count < 1 || count > 120)) p.push("Payments must be from 1 to 120");
  if (grace !== null && !Number.isNaN(grace) && grace > 60) p.push("Grace Days must be 60 or fewer");
  if (late !== null && !Number.isNaN(late) && late > 100_000) p.push("Late Fee is too large");
  if (isYmd(v.firstPayment) && Number(v.firstPayment.slice(8, 10)) > 28) p.push("First Payment must fall on the 1st through the 28th, so every month has that day");
  if (String(v.signerTitle ?? "").trim() && !String(v.signerName ?? "").trim()) p.push("Enter Signer Name or clear Signer Title");
  if (principal && monthly && count && !Number.isNaN(principal + monthly + count) && cents(monthly) * count < cents(principal)) {
    p.push("Payments add up to less than the Loan Amount");
  }
  return p;
}

/** The person who signs: the Signer Name when set (a trustee, for example), else the Lender Name. */
export function loanSigner(v: Values): { name: string; field: string } {
  return String(v.signerName ?? "").trim() ? { name: v.signerName ?? "", field: "Signer Name" } : { name: v.lenderName ?? "", field: "Lender Name" };
}

const RR_ADDRESS = "19046 Bruce B Downs Blvd, STE B6 #890, Tampa, FL 33647";

/** The filled agreement body (layout markup). The Exhibit A bank rows are a placeholder here. */
export function renderLoanBody(v: Values, version: string): string {
  const t = loanTerms(v);
  const principalN = moneyOf(v.loanAmount), monthlyN = moneyOf(v.monthlyPayment), lateN = moneyOf(v.lateFee);
  const okP = principalN !== null && !Number.isNaN(principalN), okM = monthlyN !== null && !Number.isNaN(monthlyN), okL = lateN !== null && !Number.isNaN(lateN);
  const countN = intOf(v.payments), okC = countN !== null && !Number.isNaN(countN) && countN > 0;
  const graceN = intOf(v.graceDays), okG = graceN !== null && !Number.isNaN(graceN);
  const principal = okP ? usd2(principalN!) : "[Loan Amount]";
  const principalW = okP ? dollarWords(principalN!) : "[Loan Amount]";
  const monthly = okM ? usd2(monthlyN!) : "[Monthly Payment]";
  const monthlyW = okM ? dollarWords(monthlyN!) : "[Monthly Payment]";
  const count = okC ? String(countN) : "[Payments]";
  const countW = okC ? numberWords(countN!) : "[Payments]";
  const total = t ? usd2(t.total) : "[Total Payments]";
  const totalW = t ? dollarWords(t.total) : "[Total Payments]";
  const first = isYmd(v.firstPayment) ? ownerDateLabel(v.firstPayment) : "[First Payment]";
  const final = t ? ownerDateLabel(t.final) : "[Final Payment]";
  const dueDay = t ? DAY_WORDS[t.dueDay] + " (" + ordinal(t.dueDay) + ")" : "[Due Day]";
  const interest = t ? usd2(t.interest) + " (" + pctText(t.pct) + "% of Principal)" : "[Total Interest]";
  const late = okL ? usd2(lateN!) : "[Late Fee]";
  const lateW = okL ? dollarWords(lateN!) : "[Late Fee]";
  const grace = okG ? numberWords(graceN!) + " (" + graceN + ") business day" + (graceN === 1 ? "" : "s") : "[Grace Days]";
  const lender = s(v.lenderName);
  const signer = String(v.signerName ?? "").trim();
  const title = String(v.signerTitle ?? "").trim();

  const L: string[] = [];
  L.push("%%LAYOUT 1%%", "# LOAN AGREEMENT AND PROMISSORY NOTE", "#- REAL RENTALS · Version " + version, "");
  L.push('This Loan Agreement and Promissory Note (this "Agreement") is entered into and effective as of the date of the last signature below (the "Effective Date"), by and between:', "");
  L.push('**BORROWER.** Real Rentals LLC, a Florida limited liability company, with a principal business address of ' + RR_ADDRESS + ' ("Company" or "Borrower"); and');
  L.push('**LENDER.** ' + lender + ", with a principal address of " + s(v.lenderAddress) + ' ("Lender").');
  L.push('Company and Lender are each referred to herein as a "Party" and collectively as the "Parties".', "");
  L.push("## Key Terms Summary",
    "The following table summarizes the key financial terms of this Agreement. Full terms are set forth in the sections below and prevail over this summary in the event of any conflict.",
    "|#35 Term | Details",
    "| Loan Amount | " + principal,
    "| Term | " + count + (countN === 1 ? " Month" : " Months"),
    "| Monthly Payment | " + monthly,
    "| Total Payments | " + total,
    "| First Payment Due | " + first,
    "| Final Payment Due | " + final,
    "| Total Interest | " + interest,
    "| Governing Law | State of Florida", "");
  L.push("## Recitals",
    "WHEREAS, the Company operates a fleet rental business under the brand REAL RENTALS;",
    "WHEREAS, the Company wishes to borrow capital from Lender and repay such capital in fixed monthly installments over the Term set forth herein; and",
    "WHEREAS, Lender wishes to loan such capital to the Company on the terms and conditions set forth in this Agreement in exchange for the fixed monthly payments described herein.",
    "NOW, THEREFORE, in consideration of the mutual covenants and agreements set forth herein and other good and valuable consideration, the receipt and sufficiency of which are hereby acknowledged, the Parties agree as follows:", "");
  L.push("## 1. Loan Amount And Funding",
    '**1.1 Principal Amount.** Lender agrees to loan to the Company, and the Company agrees to accept from Lender, the principal sum of ' + principalW + " (" + principal + ') (the "Principal").',
    '**1.2 Funding.** Lender shall transmit the full Principal amount to the Company by wire transfer pursuant to the wire instructions attached hereto as Exhibit A within five (5) business days following the Effective Date. The date on which the Company receives cleared funds in its designated account shall be the "Funding Date."',
    "**1.3 Delivery Of Executed Note.** Upon receipt of cleared funds, the Company shall deliver to Lender a fully countersigned copy of this Agreement as evidence of the loan and the obligation to repay.", "");
  L.push("## 2. Repayment Terms",
    '**2.1 Fixed Monthly Payments.** The Company shall pay to Lender ' + countW + " (" + count + ") consecutive monthly payments of " + monthlyW + " (" + monthly + ') each (each, a "Monthly Payment"), for total payments of ' + totalW + " (" + total + ') (the "Total Repayment Amount").',
    "**2.2 Payment Schedule.** The first Monthly Payment shall be due on " + first + ", and each successive Monthly Payment shall be due on the " + dueDay + " day of each calendar month thereafter, with the final Monthly Payment due on " + final + ". A full payment schedule is attached as Exhibit B.",
    "**2.3 Fixed Payment Structure.** Each Monthly Payment is a fixed dollar amount and includes both a return of a portion of the Principal and an agreed return to the Lender. The Parties acknowledge that no formal amortization of principal versus interest is required by this Agreement; the Company's sole payment obligation is to make each Monthly Payment in full and on time until the Total Repayment Amount has been paid.",
    "**2.4 Payment Method.** All Monthly Payments shall be made by wire transfer, ACH, or such other electronic method as Lender may designate in writing. Lender shall provide the Company with accurate account and routing information and shall promptly notify the Company in writing of any change.",
    "**2.5 Application Of Payments.** All payments received shall be applied first to any accrued late fees, and thereafter to the Total Repayment Amount.", "");
  L.push("## 3. Prepayment",
    "**3.1 Right To Prepay.** The Company shall have the right, at its sole option and without penalty, to prepay all remaining Monthly Payments at any time by paying to Lender the then-remaining balance of the Total Repayment Amount. Upon such prepayment, all obligations of the Company under this Agreement shall be deemed satisfied.", "");
  L.push("## 4. Late Payments",
    "**4.1 Grace Period.** If any Monthly Payment is not received by Lender within " + grace + " after its due date, such payment shall be deemed late.",
    "**4.2 Late Fee.** For any late Monthly Payment, the Company shall pay a late fee of " + lateW + " (" + late + "), which shall be added to the next Monthly Payment.", "");
  L.push("## 5. Representations Of The Company",
    "The Company represents to Lender as of the Effective Date and as of the Funding Date that:",
    "(a) The Company is duly organized, validly existing, and in good standing under the laws of the State of Florida, and has full limited liability company power and authority to execute, deliver, and perform its obligations under this Agreement;",
    "(b) This Agreement has been duly authorized, executed, and delivered by the Company, and constitutes the Company's legal, valid, and binding obligation, enforceable in accordance with its terms;",
    "(c) The execution and performance of this Agreement do not violate the Company's organizational documents, any applicable law, or any material agreement to which the Company is a party; and",
    "(d) There is no litigation, arbitration, or governmental proceeding pending or, to the Company's knowledge, threatened against the Company that would materially adversely affect the Company's ability to perform its obligations under this Agreement.", "");
  L.push("## 6. Representations Of The Lender",
    "Lender represents to the Company as of the Effective Date that:",
    "(a) Lender has full legal capacity, power, and authority to execute, deliver, and perform this Agreement, and if Lender is a trust, entity, or other organization, the person signing on its behalf is duly authorized to do so and this Agreement is binding upon Lender; and",
    "(b) Lender is making this loan using Lender's own funds.", "");
  L.push("## 7. Confidentiality",
    '**7.1 Confidential Information.** Each Party agrees to keep confidential the terms of this Agreement and any non-public financial, operational, or business information disclosed by the other Party ("Confidential Information"), and to use such information solely for purposes of this Agreement.',
    "**7.2 Permitted Disclosure.** Confidential Information may be disclosed (a) to a Party's attorneys, accountants, or other advisors bound by confidentiality obligations; (b) as required by law; or (c) with the prior written consent of the other Party.", "");
  L.push("## 8. Notices",
    "All notices, requests, consents, or other communications under this Agreement shall be in writing and shall be deemed given (a) when delivered personally, (b) one (1) business day after being sent by nationally recognized overnight courier, (c) three (3) business days after being mailed by certified U.S. mail with return receipt requested, or (d) on the day of transmission by email with confirmation of receipt, in each case addressed to the Parties at their respective addresses first written above (or to such other address as either Party may designate by written notice to the other).", "");
  L.push("## 9. Governing Law And Dispute Resolution",
    "**9.1 Governing Law.** This Agreement shall be governed by and construed in accordance with the laws of the State of Florida, without regard to its conflict of laws principles.",
    "**9.2 Venue.** The Parties agree that any legal action, suit, or proceeding arising out of or relating to this Agreement shall be brought exclusively in the state or federal courts located in Hillsborough County, Florida, and each Party irrevocably submits to the personal jurisdiction of such courts.",
    "**9.3 Attorney's Fees.** In any legal action or proceeding to enforce or interpret this Agreement, the prevailing Party shall be entitled to recover its reasonable attorney's fees, court costs, and other reasonable expenses incurred, in addition to any other relief to which it may be entitled.", "");
  L.push("## 10. Miscellaneous",
    "**10.1 Entire Agreement.** This Agreement, including its Exhibits, constitutes the entire agreement between the Parties with respect to its subject matter, and supersedes all prior or contemporaneous negotiations, discussions, understandings, and agreements, whether oral or written.",
    "**10.2 Amendments.** This Agreement may be amended, modified, or supplemented only by a written instrument signed by both Parties.",
    "**10.3 Severability.** If any provision of this Agreement is held to be invalid, illegal, or unenforceable, the remaining provisions shall continue in full force and effect, and the invalid provision shall be modified to the minimum extent necessary to render it valid, legal, and enforceable while preserving the Parties' original intent to the greatest extent possible.",
    "**10.4 No Waiver.** No failure or delay by either Party in exercising any right, power, or remedy under this Agreement shall operate as a waiver thereof, nor shall any single or partial exercise preclude any further exercise of such right, power, or remedy.",
    "**10.5 Assignment.** Neither Party may assign its rights or obligations under this Agreement without the prior written consent of the other Party.",
    "**10.6 Successors And Assigns.** Subject to Section 10.5, this Agreement shall be binding upon and inure to the benefit of the Parties and their respective heirs, executors, administrators, successors, and permitted assigns.",
    "**10.7 Counterparts And Electronic Signatures.** This Agreement may be executed in one or more counterparts, each of which shall be deemed an original, and all of which together shall constitute one and the same instrument. Signatures delivered by electronic means (including PDF or DocuSign) shall have the same force and effect as original signatures.",
    "**10.8 Headings.** Section headings are for convenience only and shall not affect the interpretation of this Agreement.", "");
  L.push("## Signatures", "IN WITNESS WHEREOF, the Parties have executed this Agreement as of the Effective Date.",
    "|#35 Party | Signer",
    "| Borrower | Real Rentals LLC",
    "| Lender | " + lender + (signer ? ", signed by " + s(signer) + (title ? ", " + s(title) : "") : ""),
    "", "%%SIGNATURES%%", "", "%%PAGE%%");
  L.push("## Exhibit A: Wire Instructions",
    "Lender shall transmit the Principal amount of " + principal + " to the Company by wire transfer using the following instructions:",
    "|#35 Item | Details",
    "| Payable To | Real Rentals LLC",
    "| Address | " + RR_ADDRESS,
    WIRE_PLACEHOLDER_ROW,
    "| Amount | " + principal + " USD",
    "| Memo | " + lender + " - Loan",
    "Please email confirmation of the wire transmission (with confirmation number) to the Company promptly after sending.", "", "%%PAGE%%");
  L.push("## Exhibit B: Payment Schedule", "|#30 Payment | Due Date, Amount And Remaining Balance");
  if (t) {
    for (const r of t.rows) L.push("| Payment " + r.n + " | " + ownerDateLabel(r.date) + ", " + usd2(r.amount) + ", remaining " + usd2(r.remaining));
    L.push("| Total | " + total);
    L.push("", "Total interest on this loan: " + interest + ". All payments due by the " + dueDay + " day of each month listed.");
  } else {
    L.push("| Schedule | Each payment, its due date and the remaining balance are listed here once the terms are filled in.");
  }
  return L.join("\n");
}
