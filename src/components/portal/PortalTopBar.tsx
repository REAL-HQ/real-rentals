import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Bell, Inbox, LogOut, Menu, Plus, Search, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useFeedSeen } from "@/components/portal/use-feed-seen";
import {
  badgeLabel,
  countUnseen,
  initialsOf,
  isUnseen,
  portalDate,
  searchPortalItems,
  type PortalFeedItem,
  type PortalSearchItem,
} from "@/lib/portal-topbar";

export type TopBarAction = { id: string; label: string; icon: LucideIcon; onSelect: () => void };
export type TopBarMenuItem = { id: string; label: string; icon: LucideIcon; onSelect: () => void };

type Props = {
  portal: "partner" | "driver";
  /** Who the lists belong to (partner or user id), so "new" counts never cross people. */
  userKey: string;
  onMenu: () => void;
  searchPlaceholder: string;
  searchLabel: string;
  searchItems: readonly PortalSearchItem[];
  onSearchSelect: (item: PortalSearchItem) => void;
  /** Red primary button. One action goes straight there, more open a small white menu. */
  primary?: { label: string; icon?: LucideIcon; actions: TopBarAction[] } | null;
  /** Inbox icon with a count. Omit when the portal has no messages. */
  inbox?: { items: readonly PortalFeedItem[]; onOpen: () => void } | null;
  notifications: { items: readonly PortalFeedItem[]; onSelect: (item: PortalFeedItem) => void; onViewAll?: (() => void) | null };
  profile: { name: string; email: string; badge?: string | null; items: TopBarMenuItem[]; onSignOut: () => void; signOutLabel?: string };
  /** False under the staff View As bar, which already sticks to the top. */
  sticky?: boolean;
};

const ICON_BTN =
  "relative w-10 h-10 rounded-full border border-[#EDEDF0] bg-white grid place-items-center text-[#55555E] hover:text-[#111114] hover:border-[#D6D6DB] transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[#D03020]/20";

/**
 * The portal top bar. Same look as the back office bar: a white bar with a
 * rounded search field, a red Add button, Inbox, Notifications and an avatar
 * menu. Search is limited to the signed-in person's own items.
 */
export function PortalTopBar({ portal, userKey, onMenu, searchPlaceholder, searchLabel, searchItems, onSearchSelect, primary, inbox, notifications, profile, sticky = true }: Props) {
  const [alertsSeen, markAlertsSeen] = useFeedSeen(portal, "alerts", userKey);
  const [inboxSeen, markInboxSeen] = useFeedSeen(portal, "inbox", userKey);
  const alertCount = countUnseen(notifications.items, alertsSeen);
  const inboxCount = inbox ? countUnseen(inbox.items, inboxSeen) : 0;
  const initials = initialsOf(profile.name, profile.email);

  return (
    <header
      data-testid="portal-top-bar"
      className={`${sticky ? "sticky top-0" : ""} z-20 bg-white border-b border-[#EDEDF0] px-3 md:px-8 py-3 flex flex-wrap md:flex-nowrap items-center gap-x-2 gap-y-2 md:gap-3 min-w-0`}
    >
      <button
        type="button"
        aria-label="Open Navigation"
        onClick={onMenu}
        className="md:hidden w-11 h-11 -ml-1 grid place-items-center rounded-lg text-[#111114] hover:bg-[#F4F4F6] shrink-0"
      >
        <Menu className="w-5 h-5" strokeWidth={1.75} />
      </button>
      <div className="order-last md:order-none basis-full md:basis-auto md:flex-1 min-w-0">
        <PortalSearch placeholder={searchPlaceholder} label={searchLabel} items={searchItems} onSelect={onSearchSelect} />
      </div>
      <div className="ml-auto md:ml-0 flex items-center gap-1.5 md:gap-2 shrink-0">
        {primary && primary.actions.length > 0 && (primary.actions.length === 1 ? (
          <button
            type="button"
            aria-label={primary.actions[0].label}
            onClick={primary.actions[0].onSelect}
            data-testid="portal-top-add"
            className="h-10 md:h-9 px-3 rounded-full bg-[#D03020] text-white text-[13px] font-semibold flex items-center gap-1.5 hover:bg-[#B5281A] transition-colors focus:outline-none focus:ring-2 focus:ring-[#D03020]/30"
          >
            {(() => { const PIcon = primary.icon ?? Plus; return <PIcon className="w-4 h-4" strokeWidth={2.25} />; })()}
            <span className="hidden sm:inline">{primary.label}</span>
          </button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={primary.label}
              data-testid="portal-top-add"
              className="h-10 md:h-9 px-3 rounded-full bg-[#D03020] text-white text-[13px] font-semibold flex items-center gap-1.5 hover:bg-[#B5281A] transition-colors focus:outline-none focus:ring-2 focus:ring-[#D03020]/30"
            >
              <Plus className="w-4 h-4" strokeWidth={2.25} />
              <span className="hidden sm:inline">{primary.label}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 min-w-[11rem]">
              {primary.actions.map((a) => {
                const Icon = a.icon;
                return (
                  <DropdownMenuItem key={a.id} onSelect={a.onSelect} className="gap-2.5 py-2">
                    <Icon className="w-4 h-4 text-[#55555E]" strokeWidth={1.75} />
                    {a.label}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ))}
        {inbox && (
          <button
            type="button"
            aria-label={`Inbox${inboxCount > 0 ? ` (${inboxCount} new)` : ""}`}
            data-testid="portal-top-inbox"
            onClick={() => { markInboxSeen(); inbox.onOpen(); }}
            className={ICON_BTN}
          >
            <Inbox className="w-[18px] h-[18px]" strokeWidth={1.75} />
            {inboxCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#111114] text-white text-[10px] font-semibold grid place-items-center">{badgeLabel(inboxCount)}</span>
            )}
          </button>
        )}
        <DropdownMenu onOpenChange={(open) => { if (open) markAlertsSeen(); }}>
          <DropdownMenuTrigger aria-label={`Notifications${alertCount > 0 ? ` (${alertCount} new)` : ""}`} data-testid="portal-top-bell" className={ICON_BTN}>
            <Bell className="w-[18px] h-[18px]" strokeWidth={1.75} />
            {alertCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#D03020] text-white text-[10px] font-semibold grid place-items-center">{badgeLabel(alertCount)}</span>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] p-0">
            <div className="px-3 py-2 border-b border-[#EDEDF0] flex items-center justify-between">
              <div className="text-sm font-semibold text-[#111114]">Notifications</div>
              {notifications.onViewAll && (
                <button type="button" onClick={notifications.onViewAll} className="text-[11px] text-[#D03020] hover:underline">View All</button>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {notifications.items.length === 0 && (
                <div className="px-3 py-8 text-center text-xs text-[#9A9AA3]">No Recent Activity</div>
              )}
              {notifications.items.slice(0, 12).map((n) => (
                <DropdownMenuItem
                  key={n.id}
                  onSelect={() => notifications.onSelect(n)}
                  className="block px-3 py-2.5 rounded-none border-b border-[#F4F4F6] last:border-0"
                >
                  <div className="flex items-center gap-2">
                    {(n.action || isUnseen(n, alertsSeen)) && <span className="w-1.5 h-1.5 rounded-full bg-[#D03020] shrink-0" />}
                    <div className="text-[13px] font-medium text-[#111114] truncate flex-1">{n.title}</div>
                  </div>
                  <div className="text-[11px] text-[#55555E] mt-0.5 truncate">
                    {[n.body, n.at ? portalDate(n.at) : ""].filter(Boolean).join(" · ")}
                  </div>
                </DropdownMenuItem>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Account" data-testid="portal-top-avatar" className="w-10 h-10 rounded-full hover:bg-[#F4F4F6] grid place-items-center focus:outline-none focus:ring-2 focus:ring-[#D03020]/20">
            <div className="w-8 h-8 rounded-full bg-[#D03020]/15 text-[#D03020] grid place-items-center text-[11px] font-bold">{initials}</div>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[300px] max-w-[calc(100vw-1.5rem)] p-3 rounded-2xl bg-white text-[#111114] border border-[#D6D6DB] shadow-xl">
            <div className="flex items-center gap-3 px-1 pt-1 pb-3">
              <div className="w-12 h-12 rounded-full bg-[#D03020]/15 text-[#D03020] grid place-items-center text-[15px] font-bold shrink-0">{initials}</div>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-[#111114] truncate">{profile.name}</div>
                <div className="text-[13px] text-[#55555E] truncate">{profile.email}</div>
                {profile.badge && (
                  <div className="mt-1 inline-flex text-[10px] font-semibold tracking-wider px-1.5 py-0.5 rounded bg-[#F4F4F6] text-[#55555E]">{profile.badge}</div>
                )}
              </div>
            </div>
            <DropdownMenuSeparator />
            {profile.items.map((item) => {
              const Icon = item.icon;
              return (
                <DropdownMenuItem key={item.id} onSelect={item.onSelect} className="gap-2.5 py-2">
                  <Icon className="w-4 h-4 text-[#55555E]" strokeWidth={1.75} />
                  {item.label}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={profile.onSignOut} className="gap-2.5 py-2 text-[#D03020] focus:text-[#D03020]">
              <LogOut className="w-4 h-4" strokeWidth={1.75} />
              {profile.signOutLabel ?? "Sign Out"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

function PortalSearch({ placeholder, label, items, onSelect }: { placeholder: string; label: string; items: readonly PortalSearchItem[]; onSelect: (item: PortalSearchItem) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = searchPortalItems(items, query);
  const show = open && query.trim().length > 0;

  useEffect(() => {
    if (!show) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [show]);

  const pick = (item: PortalSearchItem) => { onSelect(item); setQuery(""); setOpen(false); };
  const groups: Array<{ group: string; rows: PortalSearchItem[] }> = [];
  for (const r of results) {
    const g = groups.find((x) => x.group === r.group);
    if (g) g.rows.push(r); else groups.push({ group: r.group, rows: [r] });
  }

  return (
    <div ref={box} className="relative w-full md:w-[340px] max-w-full min-w-0" onKeyDown={(e) => { if (e.key === "Escape") { setOpen(false); input.current?.focus(); } }}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-[#9A9AA3]" strokeWidth={1.75} />
      <input
        ref={input}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === "Enter" && results[0]) { e.preventDefault(); pick(results[0]); } }}
        className="w-full rounded-full border border-[#EDEDF0] bg-white py-2 pl-10 pr-9 text-[13px] text-[#111114] outline-none placeholder:text-[#9A9AA3] focus:border-[#D03020]/40 focus:ring-2 focus:ring-[#D03020]/20 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {!!query && (
        <button type="button" aria-label="Clear Search" onClick={() => { setQuery(""); setOpen(false); input.current?.focus(); }} className="absolute right-1.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full grid place-items-center text-[#9A9AA3] hover:bg-[#F4F4F6]">
          <X className="w-4 h-4" />
        </button>
      )}
      {show && (
        <div aria-label="Search Results" className="absolute left-0 top-full z-50 mt-2 max-h-[min(24rem,65vh)] w-full md:w-[24rem] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-[#D6D6DB] bg-white text-[#111114] shadow-lg">
          {groups.length === 0 ? (
            <div role="status" className="p-4 text-sm text-[#55555E]">No Matches Found</div>
          ) : groups.map((g) => (
            <section key={g.group} aria-label={g.group}>
              <div className="border-b border-[#EDEDF0] bg-[#FAFAFB] px-3 py-1.5 text-[11px] font-semibold text-[#55555E]">{g.group}</div>
              {g.rows.map((r) => (
                <button key={r.id} type="button" data-search-result onClick={() => pick(r)} className="block w-full text-left border-b border-[#F4F4F6] px-3 py-2.5 last:border-0 hover:bg-[#FAFAFB] focus:bg-[#FAFAFB] outline-none">
                  <div className="text-[13px] font-medium truncate">{r.label}</div>
                  {!!r.detail && <div className="text-xs text-[#55555E] truncate">{r.detail}</div>}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

