import { useQuery } from "@tanstack/react-query";
import type * as React from "react";
import { getMyVehicleClaims } from "@/lib/vehicle-claims.functions";
import { ClaimsList } from "./ClaimsList";
import { DemoEmptyError } from "@/lib/driver-view-as";

/** Owner portal > Service: read only claims on the owner's own cars. Never names a third party.
 * Before the vehicle_claims table exists this shows the same empty state as no claims. */
export function OwnerClaimsSection({ fetchClaims, previewData, renderPhoto, disabled = false }: {
  fetchClaims: (args: { data: { previewPartnerId?: string } }) => ReturnType<typeof getMyVehicleClaims>;
  previewData?: { previewPartnerId?: string };
  renderPhoto: (vehicleId: string, name: string) => React.ReactNode;
  disabled?: boolean;
}) {
  const q = useQuery({ queryKey: ["partner", "claims"], queryFn: () => fetchClaims({ data: { ...(previewData ?? {}) } }), enabled: !disabled, retry: false });
  const byId = new Map((q.data?.vehicles ?? []).map((v) => [v.id, v]));
  return (
    <section data-testid="partner-claims">
      <h2 className="text-sm font-semibold tracking-wider text-muted-foreground mb-3">Claims</h2>
      {!disabled && q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p>
          : q.isError && !(q.error instanceof DemoEmptyError) ? <p className="text-sm text-real-red">Could not load claims.</p>
        : <ClaimsList claims={q.data?.available ? q.data.claims : []} vehicleById={byId} renderPhoto={renderPhoto} />}
    </section>
  );
}
