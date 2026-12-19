/**
 * One renter = one Stripe customer. Checkout Sessions always pass the saved
 * stripe_customer_id. Payment Links cannot take a customer id (Stripe API);
 * they stamp the saved id in metadata and the webhook attaches the new card
 * to that customer instead of keeping a duplicate.
 */

export function boundCustomerId(id: unknown): string | null {
  const s = typeof id === "string" ? id.trim() : "";
  return /^cus_[A-Za-z0-9]+$/.test(s) ? s : null;
}

/** Checkout Session params bound to the renter's existing customer. */
export function withBoundCustomer<T extends Record<string, unknown>>(params: T, customerId: string | null | undefined): T {
  const id = boundCustomerId(customerId);
  if (!id) return params;
  const next: Record<string, unknown> = { ...params, customer: id };
  delete next.customer_email;
  delete next.customer_creation;
  return next as T;
}

/** Prefer the renter's saved customer when Checkout or a Payment Link created another. */
export function customerToKeep(existing: string | null | undefined, incoming: string | null | undefined): string | null {
  return boundCustomerId(existing) ?? boundCustomerId(incoming);
}
