import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StatusPill } from "@/components/admin/ui";
import { BlacklistedBadge } from "@/components/admin/BlacklistCard";
import { ContactNotePanel, CONTACT_NOTE_POPOVER_CLASS } from "@/components/admin/ContactNoteHistory";
import { DANGER_BADGE } from "@/lib/badge-tone";
import { ACTIVATE_FROM_LIST, driverListStatusMenu } from "@/lib/driver-list-activation";
import type { DriverStatusDisplay } from "@/lib/driver-status-display";
import type { ContactStatusState } from "@/lib/contact-status";
import type { StaffTier } from "@/lib/roles";

/**
 * Drivers list Status cell: the same two-column popup as Contact Status.
 * Left: application statuses, with the existing Active / Closed / Approved
 * guards unchanged. Right: the shared note history, so Rosa and FLEET see
 * the same notes from either column.
 */
export function ApplicationStatusCell({
  applicationId,
  row,
  status,
  display,
  held,
  holdPosition,
  hasOpenRental,
  isActiveRenter,
  tier,
  onChoose,
  onContactSaved,
}: {
  applicationId: string;
  row: unknown;
  status: string | null;
  display: DriverStatusDisplay;
  held: boolean;
  holdPosition?: number;
  hasOpenRental: boolean;
  isActiveRenter: boolean;
  tier: StaffTier;
  onChoose: (value: string) => void;
  onContactSaved?: (state: ContactStatusState) => void;
}) {
  const [open, setOpen] = useState(false);
  const menu = driverListStatusMenu(status, tier, hasOpenRental);

  function choose(value: string, disabled: boolean) {
    if (disabled) return;
    setOpen(false);
    onChoose(value);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label="Application Status" className="inline-flex items-center hover:opacity-80">
        {display.blacklisted ? (
          <span data-blacklisted-pill className="inline-flex items-center gap-1">
            <BlacklistedBadge title={display.title} />
            <ChevronDown className="h-3 w-3 shrink-0" />
          </span>
        ) : isActiveRenter ? (
          // Active always wins: a leftover waitlist hold never hides a renter
          // who has an active rental (Kameron, Dec 17 2026: showed Waitlist #8).
          <StatusPill status="active" caret />
        ) : held ? (
          <span
            title={`Underlying stage: ${status ?? "—"}${holdPosition ? ` · Waitlist #${holdPosition}` : ""}`}
            className="inline-flex items-center gap-1 rounded-full bg-[rgba(142,142,147,0.14)] px-2 py-0.5 text-[11px] font-medium text-[#636366]"
          >
            {holdPosition ? `Waitlist #${holdPosition}` : "Waitlist"}
            <ChevronDown className="h-3 w-3 shrink-0" />
          </span>
        ) : status ? (
          status === "active" && !hasOpenRental ? (
            <span
              title="Marked Active, but no active rental exists. Status unchanged pending review."
              className="inline-flex items-center gap-1 rounded-full bg-[rgba(255,204,51,0.20)] px-2 py-0.5 text-[11px] font-medium text-[#946800]"
            >
              Marked Active, No Rental
              <ChevronDown className="h-3 w-3 shrink-0" />
            </span>
          ) : display.needsStaff ? (
            <span
              data-fleet-needs-staff-pill
              title={display.title ?? undefined}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-[11px] font-medium ${DANGER_BADGE}`}
            >
              {display.label}
              <ChevronDown className="h-3 w-3 shrink-0" />
            </span>
          ) : (
            <StatusPill status={status} caret />
          )
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F4F6] px-2 py-0.5 text-[11px] font-medium text-[#9A9AA3]">
            Select status <ChevronDown className="w-3 h-3" />
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={16} className={CONTACT_NOTE_POPOVER_CLASS}>
        <div className="flex flex-col sm:flex-row" data-application-status-list>
          <div className="py-1 sm:w-[15rem] sm:shrink-0" role="listbox" aria-label="Application Status" data-application-status-options>
            <div className="px-3 py-1.5 text-[10px] font-medium tracking-wider text-muted-foreground">Status</div>
            {menu.map((s) => (
              <button
                key={s.value}
                type="button"
                role="option"
                aria-selected={s.value === status || (s.value === ACTIVATE_FROM_LIST && status === "active")}
                aria-disabled={s.disabled || undefined}
                disabled={s.disabled}
                onClick={() => choose(s.value, s.disabled)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>{s.label}</span>
                {(s.value === status || (s.value === ACTIVATE_FROM_LIST && status === "active")) && (
                  <Check className="h-3.5 w-3.5 text-muted-foreground" />
                )}
              </button>
            ))}
          </div>
          <ContactNotePanel applicationId={applicationId} row={row} open={open} onSaved={onContactSaved} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
