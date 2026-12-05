/** The Owner Portal moved from /partner to /owner (Dec 2026). Old links and subpaths get a permanent redirect. */
export function ownerPortalRedirect(url: URL): string | null {
  if (url.pathname !== "/partner" && !url.pathname.startsWith("/partner/")) return null;
  return `/owner${url.pathname.slice("/partner".length)}${url.search}${url.hash}`;
}
