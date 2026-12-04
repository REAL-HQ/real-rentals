import { useState } from "react";
import { PartnersPanel } from "@/components/admin/PartnersPanel";
import { NumberField, Row } from "@/components/admin/VehicleProfileFields";
import { SectionCard } from "@/components/admin/ui";
import type { Partner } from "@/components/admin/types";
import type { StaffSubmission } from "@/lib/partner-admin.functions";

/**
 * Dev-only screens for the owner fee and the per-vehicle override.
 * Opened from /admin?fixture=1&shot=add|owner|vehicle|list. No network.
 */
const DEMO_PARTNER = {
  id: "00000000-0000-4000-8000-0000000000aa",
  name: "Demo Owner",
  email: "demo.owner@example.com",
  phone: "",
  partner_type: "vehicle_owner",
  status: "active",
  capital_committed: 0,
  vehicles_contributed: 2,
  monthly_payment: 0,
  notes: "",
  revenue_split_pct: 50,
  user_id: null,
  business_name: "Demo Fleet",
  created_at: "2026-11-01T15:00:00Z",
  updated_at: "2026-11-01T15:00:00Z",
  documents: [],
} as unknown as Partner;

const DEMO_SUBMISSION: StaffSubmission = {
  id: "00000000-0000-4000-8000-0000000000bb",
  createdAt: "2026-11-20T15:00:00Z",
  status: "under_review",
  fullName: "Demo Owner",
  email: "demo.owner@example.com",
  phone: "",
  businessName: "Demo Fleet",
  address: "100 Sample Ave, Sample City, NJ",
  vin: "1DEMO00000P000001",
  year: 2022,
  make: "Toyota",
  model: "Camry",
  trim: "SE",
  color: "Silver",
  plate: "DEMO01",
  mileage: 42000,
  titleStatus: null,
  lienStatus: null,
  registrationState: "NJ",
  currentlyInsured: true,
  condition: "Good",
  message: null,
  smsConsent: false,
  photos: [],
  hasRegistration: false,
  hasIdDocument: false,
  partnerId: DEMO_PARTNER.id,
  listedVehicleId: null,
};

export function PartnerFeeFixture({ shot }: { shot: "add" | "owner" | "vehicle" | "list" }) {
  if (shot === "vehicle") return <VehicleFeeShot />;
  return (
    <div className="min-h-screen bg-[#F7F7F8] p-6" data-testid="partner-fee-fixture">
      <PartnersPanel
        preview={{
          partners: shot === "add" ? [] : [DEMO_PARTNER],
          showAdd: shot === "add",
          submissions: shot === "list" ? { submissions: [DEMO_SUBMISSION], schema: "v2", listingOpen: true } : undefined,
        }}
      />
    </div>
  );
}

function VehicleFeeShot() {
  const [fee, setFee] = useState<number | null>(40);
  return (
    <div className="min-h-screen bg-[#F7F7F8] p-6" data-testid="partner-fee-fixture">
      <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="Rates">
          <Row label="Weekly" value="$375.00" />
          <Row label="Monthly" value="$1,400.00" />
          <Row label="Deposit" value="$500.00" />
          <Row label="Fee Override" value={fee == null ? "Account Default" : `${fee}%`} />
        </SectionCard>
        <SectionCard title="Vehicle Details">
          <NumberField
            label="Fee Override (%)"
            value={fee}
            onChange={setFee}
            suffix="%"
            hint="Blank uses this owner's account fee. A number here wins for this car."
            testId="vehicle-fee-override"
          />
        </SectionCard>
      </div>
    </div>
  );
}
