// Dollars as the Overview cards write them: whole amounts stay whole ($600), any cents show ($605.73),
// so a card reads the same as Payments Overdue Now.
export function usdCents(n: number | undefined | null): string {
  if (n == null) return "—";
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
}
