import { AppSelect } from "@/components/ui/app-select";
import { Field } from "./VehicleProfileFields";
import { BODY_TYPES, bodyTypeLabel } from "@/lib/vehicle-defaults";

// Display labels come from the shared map; stored values stay lowercase.
export const VEHICLE_BODY_TYPE_OPTIONS = BODY_TYPES.map((b) => [b, bodyTypeLabel(b)] as const);

export function VehicleBodyTypeSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Body Type">
      <AppSelect
        aria-label="Body Type"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full min-w-0 bg-white text-[13px]"
      >
        <option value="">—</option>
        {VEHICLE_BODY_TYPE_OPTIONS.map(([stored, label]) => (
          <option key={stored} value={stored}>{label}</option>
        ))}
      </AppSelect>
    </Field>
  );
}
