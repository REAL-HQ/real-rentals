/**
 * Stripe subscription items take a product id inside price_data (price_data.product).
 * product_data is only for Checkout and one-off invoice items, and Stripe rejects it
 * on a subscription ("Received unknown parameter: items[0][price_data][product_data]").
 * This returns a fixed product, created on first use and reused after.
 */
type ProductsApi = {
  products: {
    retrieve: (id: string) => Promise<any>;
    create: (body: any) => Promise<any>;
    update: (id: string, body: any) => Promise<any>;
  };
};

export async function ensureWeeklyProduct(stripe: ProductsApi, id: string, name: string, kind: string): Promise<string> {
  try {
    const p = await stripe.products.retrieve(id);
    if (p && p.active === false) await stripe.products.update(id, { active: true });
    return id;
  } catch (e: any) {
    if (e?.code !== "resource_missing" && e?.statusCode !== 404) throw e;
  }
  try {
    await stripe.products.create({ id, name, metadata: { kind } });
  } catch {
    // A parallel request made it first.
    await stripe.products.retrieve(id);
  }
  return id;
}
