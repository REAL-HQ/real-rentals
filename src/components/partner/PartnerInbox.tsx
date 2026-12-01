import { useEffect, useState } from "react";
import { Mail, MessageSquare } from "lucide-react";
import { EmptyNote, FeedRow, OverviewSection } from "@/components/portal/OverviewCards";
import { useFeedSeen } from "@/components/portal/use-feed-seen";
import { messagePreview, type PartnerInbox as PartnerInboxData } from "@/lib/partner-inbox";
import type { PartnerPortalTab } from "@/lib/partner-portal-nav";
import { isUnseen, portalDate, type PortalFeedItem } from "@/lib/portal-topbar";

/**
 * Owner portal Inbox: a read-only list of what Real Rentals sent the owner,
 * and the owner's alerts. Opening it marks the messages as seen on this
 * browser. Nothing is written to the server.
 */
export function PartnerInboxPage({ userKey, inbox, loading, failed, alerts, onGo }: {
  userKey: string;
  inbox: PartnerInboxData | undefined;
  loading: boolean;
  failed: boolean;
  alerts: readonly PortalFeedItem[];
  onGo: (tab: PartnerPortalTab) => void;
}) {
  const [seenAt, markSeen] = useFeedSeen("partner", "inbox", userKey);
  const [openId, setOpenId] = useState<string | null>(null);
  // The "new" dots use the time the page was opened, so they stay visible while reading.
  const [openedWith] = useState(seenAt);
  useEffect(() => { markSeen(); }, [markSeen]);
  const messages = inbox?.messages ?? [];
  const noMessages = !loading && messages.length === 0;
  const unavailable = failed || inbox?.unavailable;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4" data-testid="partner-inbox">
      <div className="lg:col-span-2 min-w-0">
        <OverviewSection title="Messages" testId="partner-inbox-messages">
          {loading ? (
            <EmptyNote>Loading...</EmptyNote>
          ) : unavailable ? (
            <EmptyNote>Messages Are Not Available Right Now</EmptyNote>
          ) : noMessages ? (
            <EmptyNote>
              <Mail className="mx-auto mb-2 h-5 w-5" strokeWidth={1.5} />
              <div>No Messages Yet</div>
              <div className="mt-1">Notes from Real Rentals show here.</div>
            </EmptyNote>
          ) : (
            messages.map((m) => {
              const open = openId === m.id;
              const Icon = m.channel === "sms" ? MessageSquare : Mail;
              const isNew = m.from === "Real Rentals" && Date.parse(m.at) > openedWith;
              return (
                <div key={m.id} className="border-b border-[#F4F4F6] last:border-0">
                  <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : m.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#FAFAFB] sm:px-5">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#55555E]" strokeWidth={1.75} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {isNew && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D03020]" />}
                        <div className="truncate text-[13px] font-medium text-[#111114]">{messagePreview(m)}</div>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[#55555E]">{m.from} · {portalDate(m.at)}</div>
                    </div>
                  </button>
                  {open && <div className="whitespace-pre-wrap break-words px-4 pb-4 pl-11 text-[13px] text-[#111114] sm:px-5 sm:pl-12">{m.body}</div>}
                </div>
              );
            })
          )}
        </OverviewSection>
      </div>
      <div className="min-w-0">
        <OverviewSection title="Alerts" testId="partner-inbox-alerts">
          {alerts.length === 0 ? (
            <EmptyNote>No Recent Activity</EmptyNote>
          ) : (
            alerts.slice(0, 12).map((a) => (
              <FeedRow
                key={a.id}
                title={a.title}
                detail={[a.body, a.at ? portalDate(a.at) : ""].filter(Boolean).join(" · ")}
                dot={a.action || isUnseen(a, openedWith)}
                onClick={a.tab && a.tab !== "inbox" ? () => onGo(a.tab as PartnerPortalTab) : undefined}
              />
            ))
          )}
        </OverviewSection>
      </div>
    </div>
  );
}
