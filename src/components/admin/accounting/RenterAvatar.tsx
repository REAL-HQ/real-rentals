/**
 * Renter identity: profile photo when one exists, else initials. There is no
 * renter profile photo column today (license_photo_url is an ID document and
 * is never used as an avatar), so photoUrl is optional and usually empty.
 */
export function RenterAvatar({ name, photoUrl, size = "sm" }: { name: string | null | undefined; photoUrl?: string | null; size?: "sm" | "md" }) {
  const label = (name ?? "").trim() || "Renter";
  const initials = label.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "R";
  const box = size === "md" ? "h-9 w-9 text-[13px]" : "h-7 w-7 text-[11px]";
  return photoUrl ? (
    <img src={photoUrl} alt="" className={`${box} shrink-0 rounded-full border border-[#EDEDF0] object-cover`} loading="lazy" />
  ) : (
    <span aria-hidden className={`${box} inline-flex shrink-0 items-center justify-center rounded-full bg-[#F0F0F2] font-semibold text-[#55555E]`}>{initials}</span>
  );
}

export function RenterCell({ name, photoUrl }: { name: string | null | undefined; photoUrl?: string | null }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2" data-testid="renter-cell">
      <RenterAvatar name={name} photoUrl={photoUrl} />
      <span className="truncate font-medium">{name?.trim() || "No Renter"}</span>
    </span>
  );
}
