import { useCallback, useState } from "react";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ActiveRentalsPanel } from "./ActiveRentalsPanel";
import { BookingDetails } from "./BookingDetails";
import { BookingsPanel } from "./BookingsPanel";
import { ReservationsPanel } from "./ReservationsPanel";
import {
  BOOKINGS_VIEWS,
  BOOKING_FROM_LIST_STATE_KEY,
  bookingRecordHost,
  bookingsTabSearch,
  bookingsViewForPhase,
  isTabNeutralRecordLink,
  parseBookingsView,
  type BookingsView,
} from "@/lib/bookings-workspace";
import type { BookingPhase } from "@/lib/bookings-list";
import { UnderlineTabs, underlineTabClass } from "./ui";

export { BOOKINGS_VIEWS, parseBookingsView } from "@/lib/bookings-workspace";

/**
 * One Bookings page under Rentals: Reserved, Active, Completed, and Cancelled.
 * Default tab is Active. Old ?view=past links open Completed. A record opened
 * from a Reserved or Active row shows over that tab and closes back to it.
 */
type ListState = { q?: string; phase?: string; sort?: string; page?: string; vehicle?: string };
type EndedCounts = { completed: number; cancelled: number; swap: number };

export function BookingsWorkspace({
  openId = null,
  canViewBoard = false,
  canViewConversion = false,
  canManageReservations = false,
  isOwner = false,
  view,
  detail,
  listState = {},
}: {
  openId?: string | null;
  canViewBoard?: boolean;
  canViewConversion?: boolean;
  /** Manager+ — create / cancel / record deposit. */
  canManageReservations?: boolean;
  /** Owner tier, for Activate Rental's Owner preset; grants nothing by itself. */
  isOwner?: boolean;
  view?: string;
  /** "open" when a Reserved or Active row opened the record over its own tab. */
  detail?: string;
  listState?: ListState;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const openedFromList = useRouterState({
    select: (s) => (s.location.state as unknown as Record<string, unknown> | undefined)?.[BOOKING_FROM_LIST_STATE_KEY] === true,
  });
  const parsed = parseBookingsView(view, { canViewBoard, openId });
  const phaseHint = String(listState.phase ?? "").toLowerCase();
  // Old Past chip links (?view=past&phase=cancelled or phase=swap) open Cancelled.
  const effective: BookingsView =
    parsed === "completed" && (phaseHint === "cancelled" || phaseHint === "canceled" || phaseHint === "swap")
      ? "cancelled"
      : parsed;
  const [endedCounts, setEndedCounts] = useState<EndedCounts | null>(null);
  const recordHost = bookingRecordHost({ view: effective, openId, detail });

  // A record opened over Reserved or Active closes back to that tab. A row
  // click pushed one history entry, so step back over it; otherwise (a pasted
  // link or a new tab) replace the URL so Back does not reopen the record.
  const closeOverlay = useCallback(() => {
    if (openedFromList && typeof window !== "undefined" && window.history.length > 1) {
      router.history.back();
      return;
    }
    void navigate({ to: "/admin", resetScroll: false, search: bookingsTabSearch(effective) as never, replace: true });
  }, [openedFromList, router, navigate, effective]);

  // A tab-neutral link (?view=past&id=, which other pages send) opens over
  // Completed, but closes to the tab the booking belongs on: Active for an
  // active rental. An explicit Completed or Cancelled view closes as before.
  const closeToBookingTab = useCallback(
    (phase?: BookingPhase) =>
      void navigate({
        to: "/admin",
        resetScroll: false,
        search: bookingsTabSearch(bookingsViewForPhase(phase, { canViewBoard })) as never,
        replace: true,
      }),
    [navigate, canViewBoard],
  );

  const setView = (next: BookingsView) => {
    const filters = { ...listState };
    delete filters.phase;
    void navigate({
      to: "/admin", resetScroll: false,
      search: {
        tab: "bookings",
        view: next === "active" ? undefined : next,
        ...(next === "completed" || next === "cancelled" ? filters : {}),
      } as never,
      replace: true,
    });
  };

  const tabCount = (id: BookingsView): number | null => {
    if (!endedCounts) return null;
    if (id === "completed") return endedCounts.completed;
    if (id === "cancelled") return endedCounts.cancelled + endedCounts.swap;
    return null;
  };

  return (
    <div className="space-y-6" data-testid="bookings-workspace">
      <UnderlineTabs label="Booking Status" className="admin-sticky-bar">
        {BOOKINGS_VIEWS.map((item) => {
          if (item.id === "active" && !canViewBoard) return null;
          if (item.id === "reserved" && !canManageReservations && !canViewBoard) return null;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              aria-pressed={effective === item.id}
              className={underlineTabClass(effective === item.id)}
            >
              {item.label}
              {tabCount(item.id) != null && (
                <span className="ml-1.5 font-medium tabular-nums text-[#9A9AA3]">{tabCount(item.id)}</span>
              )}
            </button>
          );
        })}
      </UnderlineTabs>

      {effective === "reserved" ? (
        <ReservationsPanel canManage={canManageReservations} isOwner={isOwner} focusRentalId={recordHost === "overlay" ? null : openId} />
      ) : effective === "active" ? (
        <ActiveRentalsPanel />
      ) : (
        <BookingsPanel
          openId={openId}
          onCloseRecord={openId && isTabNeutralRecordLink(view) ? closeToBookingTab : undefined}
          canViewConversion={canViewConversion}
          canManage={canManageReservations}
          listState={listState}
          scope={effective}
          onCounts={setEndedCounts}
        />
      )}

      {recordHost === "overlay" && openId ? (
        <BookingDetails
          rentalId={openId}
          onClose={closeOverlay}
          onOpenDriver={(applicationId) =>
            void navigate({ to: "/admin", search: { tab: "drivers", id: applicationId } as never })
          }
          onOpenVehicle={(vehicleId) => void navigate({ to: "/admin", search: { tab: "vehicles", id: vehicleId } as never })}
          // `msg` is global, so the Messages overlay opens over the record and closing it returns here.
          onOpenMessages={(applicationId) =>
            void navigate({
              to: "/admin",
              search: { tab: "bookings", view: effective, id: openId, detail: "open", msg: applicationId } as never,
            })
          }
          onOpenTab={(tab) => void navigate({ to: "/admin", search: { tab } as never })}
        />
      ) : null}
    </div>
  );
}
