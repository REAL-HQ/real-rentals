/**
 * Shared chat-style inbox (Dec 2, 2026). One set of parts for every inbox on
 * the site: the Owner Portal Inbox and the staff Messages overlay. Three
 * panes on wide screens (conversation list, thread, context panel); on a
 * phone the panes stack and show one at a time (list, then thread, then
 * info). The parts only draw; each inbox owns its own data and permissions.
 *
 * Copy rules: Title Case 1-2 word labels, dates like "Dec 24, 2026", no
 * native selects (filters use the shared white AppSelect).
 */
import { Children, Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowLeft, Check, CheckCheck, Copy, CornerUpLeft, FileText, Image as ImageIcon, Info, Link2, Loader2, MessageSquare,
  Search, Send, Smile, SquarePen, Users, X,
} from "lucide-react";
import { AppSelect } from "@/components/ui/app-select";
import { fmtDate } from "@/lib/date-format";

// ------------------------------------------------------------------ helpers

const AV = ["#E5484D", "#0EA5E9", "#F59E0B", "#3B82F6", "#8B5CF6", "#10B981", "#EC4899", "#F97316"];
export function avatarColor(key: string) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AV[h % AV.length];
}

export function initialsOf(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? "").join("") || "?";
}

export function ChatAvatar({ name, id, size = 40, ring = false }: { name: string; id: string; size?: number; ring?: boolean }) {
  return (
    <div
      aria-hidden="true"
      style={{ width: size, height: size, background: avatarColor(id), fontSize: Math.round(size * 0.4) }}
      className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${ring ? "ring-2 ring-white" : ""}`}
    >
      {name.trim()[0]?.toUpperCase() ?? "?"}
    </div>
  );
}

/** Short age for a list row: 5m, 3h, 2d, then the date. */
export function chatAge(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const m = Math.max(0, (now - t) / 6e4);
  if (m < 60) return `${Math.max(1, Math.round(m))}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  if (m < 1440 * 7) return `${Math.round(m / 1440)}d`;
  return fmtDate(new Date(t));
}

/** Divider label: Today, Yesterday, else "Dec 24, 2026". */
export function chatDayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const y = new Date(now.getTime() - 864e5);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return fmtDate(d);
}

export function chatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/gi;
/** Every link shared in a thread, newest first, without repeats. */
export function linksIn(messages: readonly { body: string; at: string }[]): { url: string; at: string }[] {
  const seen = new Set<string>();
  const out: { url: string; at: string }[] = [];
  for (const m of [...messages].reverse()) {
    for (const url of m.body.match(URL_RE) ?? []) {
      const clean = url.replace(/[.,;:!?]+$/, "");
      if (seen.has(clean)) continue;
      seen.add(clean);
      out.push({ url: clean, at: m.at });
    }
  }
  return out;
}

/** Groups messages under one divider per day, oldest first. */
export function groupByDay<T extends { at: string }>(messages: readonly T[], now: Date = new Date()): { day: string; items: T[] }[] {
  const groups: { day: string; items: T[] }[] = [];
  for (const m of messages) {
    const day = chatDayLabel(m.at, now);
    const g = groups[groups.length - 1];
    if (g && g.day === day) g.items.push(m);
    else groups.push({ day, items: [m] });
  }
  return groups;
}

/** Quote a message into the composer for a reply. */
export function quoteForReply(body: string, author: string): string {
  const first = body.trim().split("\n").slice(0, 3).join("\n> ");
  return `> ${author}: ${first}\n\n`;
}

// ------------------------------------------------------------------ layout

export type MobilePane = "list" | "thread" | "info";

/**
 * The three-pane frame. On a phone only the active pane shows. The context
 * pane is optional and only shows on wide screens when `sideOpen`.
 */
export function ChatInboxShell({ mobile, list, thread, side, sideOpen = true, className = "", testId }: {
  mobile: MobilePane;
  list: ReactNode;
  thread: ReactNode;
  side?: ReactNode;
  sideOpen?: boolean;
  className?: string;
  testId?: string;
}) {
  const withSide = Boolean(side) && sideOpen;
  return (
    <div
      data-testid={testId}
      data-pane={mobile}
      className={`grid min-h-0 grid-cols-1 bg-white ${withSide ? "md:grid-cols-[300px_1fr] xl:grid-cols-[320px_1fr_300px]" : "md:grid-cols-[300px_1fr] xl:grid-cols-[320px_1fr]"} ${className}`}
    >
      <aside className={`${mobile === "list" ? "flex" : "hidden"} min-h-0 flex-col border-r border-[#EDEDF0] bg-white md:flex`}>{list}</aside>
      <section className={`${mobile === "thread" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col bg-white md:flex`}>{thread}</section>
      {side ? (
        <aside className={`${mobile === "info" ? "flex" : "hidden"} md:hidden ${sideOpen ? "xl:flex" : ""} min-h-0 flex-col overflow-y-auto border-l border-[#EDEDF0] bg-white`}>
          {side}
        </aside>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ list pane

const ICON_BTN = "grid h-9 w-9 place-items-center rounded-lg text-[#55555E] hover:bg-[#F4F4F6] disabled:text-[#C4C4CB] disabled:hover:bg-transparent";

export type FilterOption = { value: string; label: string };

/** One quiet white dropdown for the list filters. */
export function ChatFilterSelect({ value, options, onChange, label }: { value: string; options: readonly FilterOption[]; onChange: (v: string) => void; label: string }) {
  return (
    <AppSelect
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      style={{ colorScheme: "light" }}
      className="h-9 rounded-lg border border-[#E4E4E8] bg-white px-3 text-[13px] text-[#33333A] focus:outline-none"
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </AppSelect>
  );
}

/** "Messages" header: title, search, mark all read, compose, then the filter dropdowns. */
export function ChatListHeader({ title = "Messages", searchOpen, onToggleSearch, query, onQuery, onMarkAllRead, markAllDisabled, onCompose, composeLabel = "New Message", filters }: {
  title?: string;
  searchOpen: boolean;
  onToggleSearch: () => void;
  query: string;
  onQuery: (v: string) => void;
  onMarkAllRead?: (() => void) | null;
  markAllDisabled?: boolean;
  onCompose?: (() => void) | null;
  composeLabel?: string;
  filters?: ReactNode;
}) {
  return (
    <div className="border-b border-[#EDEDF0] px-4 pb-3 pt-4 md:px-3">
      <div className="flex items-center gap-1">
        <h2 className="mr-auto text-[17px] font-semibold text-[#111114]">{title}</h2>
        <button type="button" aria-label="Search Conversations" title="Search" onClick={onToggleSearch} className={ICON_BTN}>
          <Search className="h-[18px] w-[18px]" />
        </button>
        {onMarkAllRead && (
          <button type="button" aria-label="Mark All As Read" title="Mark All Read" disabled={markAllDisabled} onClick={onMarkAllRead} className={ICON_BTN}>
            <CheckCheck className="h-[18px] w-[18px]" />
          </button>
        )}
        {onCompose && (
          <button type="button" aria-label={composeLabel} title={composeLabel} onClick={onCompose} className={ICON_BTN}>
            <SquarePen className="h-[18px] w-[18px]" />
          </button>
        )}
      </div>
      {searchOpen && (
        <div className="relative mt-3">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9A9AA3]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onQuery(""); onToggleSearch(); } }}
            placeholder="Search conversations"
            aria-label="Search Conversations Text"
            className="h-10 w-full rounded-lg border border-[#E4E4E8] bg-white pl-9 pr-3 text-[13px] focus:border-[#C4C4CB] focus:outline-none"
          />
        </div>
      )}
      {filters ? (
        <div className="mt-3 grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(1, Children.toArray(filters).length)}, minmax(0, 1fr))` }}>{filters}</div>
      ) : null}
    </div>
  );
}

export type ChatLabelTone = "amber" | "red" | "green" | "blue" | "neutral";
const TONE: Record<ChatLabelTone, string> = {
  amber: "bg-[rgba(255,204,51,0.20)] text-[#946800]",
  red: "bg-[rgba(255,59,48,0.10)] text-[#D70015]",
  green: "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  blue: "bg-[rgba(0,122,255,0.12)] text-[#0062CC]",
  neutral: "bg-[#F4F4F6] text-[#55555E]",
};

export function ChatLabel({ label, tone = "neutral" }: { label: string; tone?: ChatLabelTone }) {
  return <span className={`inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11px] font-medium ${TONE[tone]}`}>{label}</span>;
}

/** One conversation row: avatar, name, age, unread dot, preview, label. */
export function ChatConversationRow({ id, name, at, preview, unread, active, label, meta, badge, onClick, avatar }: {
  id: string;
  name: string;
  at: string;
  preview: string;
  unread: boolean;
  active: boolean;
  label?: { text: string; tone?: ChatLabelTone } | null;
  /** Small line under the preview, for example the channel. */
  meta?: ReactNode;
  /** Shown beside the name, for example a DNC badge. */
  badge?: ReactNode;
  avatar?: ReactNode;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "true" : undefined}
        data-testid="chat-row"
        className={`flex w-full gap-3 border-b border-[#EDEDF0] px-4 py-3.5 text-left ${active ? "bg-[#F6F6F8]" : "hover:bg-[#FAFAFB]"}`}
      >
        {avatar ?? <ChatAvatar name={name} id={id} />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`truncate text-[14px] text-[#111114] ${unread ? "font-semibold" : "font-medium"}`}>{name}</span>
            {badge}
            <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[#9A9AA3]">{at ? chatAge(at) : ""}</span>
            {unread && <span aria-label="Unread" className="h-2 w-2 shrink-0 rounded-full bg-[#F59E0B]" />}
          </div>
          <p className={`mt-0.5 line-clamp-2 break-words text-[13px] leading-snug ${unread ? "text-[#33333A]" : "text-[#77777F]"}`}>{preview}</p>
          {(label || meta) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-[#9A9AA3]">
              {label && <ChatLabel label={label.text} tone={label.tone} />}
              {meta}
            </div>
          )}
        </div>
      </button>
    </li>
  );
}

export function ChatListEmpty({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="p-8 text-center text-[#9A9AA3]">
      <MessageSquare className="mx-auto mb-2 h-6 w-6 opacity-40" />
      <p className="text-[13px] font-medium text-[#55555E]">{title}</p>
      {detail && <p className="mt-1 text-[12px]">{detail}</p>}
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ thread pane

export type ChatPerson = { id: string; name: string; role?: string };

/** Thread header: back (phone), stacked avatars, names, count, actions, info toggle. */
export function ChatThreadHeader({ people, title, subtitle, badge, actions, onBack, onInfo, infoOpen }: {
  people: readonly ChatPerson[];
  title: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  onBack: () => void;
  onInfo?: (() => void) | null;
  infoOpen?: boolean;
}) {
  const shown = people.slice(0, 3);
  return (
    <header className="flex h-[72px] shrink-0 items-center gap-3 border-b border-[#EDEDF0] bg-white px-4">
      <button type="button" aria-label="Back To Conversations" onClick={onBack} className="-ml-2 grid h-11 w-11 place-items-center rounded-lg md:hidden">
        <ArrowLeft className="h-5 w-5" />
      </button>
      <div className="flex shrink-0 -space-x-2">
        {shown.map((p) => <ChatAvatar key={p.id} name={p.name} id={p.id} size={34} ring />)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[16px] font-semibold text-[#111114]">{title}</span>
          {badge}
        </div>
        <div className="truncate text-[12px] text-[#77777F]">
          {subtitle ?? `${people.length} ${people.length === 1 ? "Member" : "Members"}`}
        </div>
      </div>
      <div className="flex items-center gap-1">
        {actions}
        {onInfo && (
          <button
            type="button"
            aria-label="Conversation Info"
            aria-pressed={infoOpen}
            title="Conversation Info"
            onClick={onInfo}
            className="grid h-10 w-10 place-items-center rounded-lg border border-[#E4E4E8] text-[#55555E] hover:bg-[#F4F4F6]"
          >
            <Info className="h-5 w-5" />
          </button>
        )}
      </div>
    </header>
  );
}

/** A full-width note under the thread header, for example View Only. */
export function ChatBanner({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "amber" }) {
  return (
    <div role="status" className={`shrink-0 border-b px-4 py-2 text-[12px] ${tone === "amber" ? "border-[#F6E7CC] bg-[#FFF8EC] text-[#7A4B00]" : "border-[#EDEDF0] bg-[#FAFAFB] text-[#55555E]"}`}>
      {children}
    </div>
  );
}

export type ChatMessage = {
  id: string;
  body: string;
  subject?: string | null;
  at: string;
  /** True for the viewer's side: drawn on the right, tinted. */
  mine: boolean;
  author: string;
  /** For example Email, Text, In App. */
  channelLabel?: string | null;
  channelIcon?: ReactNode;
  /** Delivery line under an own message, for example Sent. */
  status?: { text: string; bad?: boolean } | null;
  error?: string | null;
};

/** Date dividers and bubbles. Hover (or focus) a bubble for Reply and Copy. */
export function ChatThreadMessages({ messages, empty, onReply, endRef }: {
  messages: readonly ChatMessage[];
  empty?: ReactNode;
  onReply?: ((m: ChatMessage) => void) | null;
  endRef?: RefObject<HTMLDivElement | null>;
}) {
  const groups = useMemo(() => groupByDay(messages), [messages]);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6" data-testid="chat-thread">
      {groups.length === 0 ? (
        <div className="grid h-full place-items-center px-6 text-center text-[13px] text-[#9A9AA3]">{empty ?? "No messages yet."}</div>
      ) : (
        groups.map((g) => (
          <Fragment key={g.day}>
            <div className="my-4 flex items-center gap-4 text-[12px] font-medium text-[#55555E]">
              <span className="h-px flex-1 bg-[#EDEDF0]" />{g.day}<span className="h-px flex-1 bg-[#EDEDF0]" />
            </div>
            <div className="space-y-2">
              {g.items.map((m) => (
                <div key={m.id} className={`group flex ${m.mine ? "justify-end" : "justify-start"}`} data-dir={m.mine ? "mine" : "theirs"}>
                  <div className={`relative max-w-[85%] rounded-2xl border px-4 py-2.5 text-[14px] leading-relaxed text-[#111114] md:max-w-[70%] ${m.mine ? "rounded-br-md border-[#F6E7CC] bg-[#FFF8EC]" : "rounded-bl-md border-[#EDEDF0] bg-[#F6F6F8]"}`}>
                    <div className="mb-1 flex items-center gap-1.5 text-[12px]">
                      <span className="font-semibold text-[#33333A]">{m.author}</span>
                      <span className="text-[#77777F]">{chatTime(m.at)}</span>
                      {m.channelLabel && <span className="inline-flex items-center gap-1 text-[#9A9AA3]">· {m.channelIcon}{m.channelLabel}</span>}
                    </div>
                    {m.subject && <div className="mb-0.5 text-[13px] font-semibold">{m.subject}</div>}
                    <div className="whitespace-pre-wrap break-words">{m.body}</div>
                    {m.status && <div className={`mt-1 text-[11px] ${m.status.bad ? "text-[#D03020]" : "text-[#9A9AA3]"}`}>{m.status.text}</div>}
                    {m.error && <div className="mt-0.5 text-[11px] text-[#D03020]">{m.error}</div>}
                    <div className={`absolute -top-3 ${m.mine ? "left-2" : "right-2"} hidden items-center gap-0.5 rounded-lg border border-[#E4E4E8] bg-white p-0.5 shadow-sm group-focus-within:flex group-hover:flex`}>
                      {onReply && (
                        <button type="button" aria-label="Reply To This Message" title="Reply" onClick={() => onReply(m)} className="grid h-7 w-7 place-items-center rounded-md text-[#55555E] hover:bg-[#F4F4F6]">
                          <CornerUpLeft className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Copy This Message"
                        title={copied === m.id ? "Copied" : "Copy"}
                        onClick={() => { void navigator.clipboard?.writeText(m.body).then(() => setCopied(m.id)).catch(() => {}); }}
                        className="grid h-7 w-7 place-items-center rounded-md text-[#55555E] hover:bg-[#F4F4F6]"
                      >
                        {copied === m.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Fragment>
        ))
      )}
      <div ref={endRef} />
    </div>
  );
}

const EMOJI = ["👍", "🙏", "😊", "😂", "🎉", "✅", "👀", "🚗", "🔑", "📅", "💯", "❤️"];

/**
 * The reply box: optional top field (for example an email subject), the text
 * area, a tool row (emoji plus any channel buttons) and Send. Cmd or Ctrl
 * plus Enter sends.
 */
export function ChatComposer({ value, onChange, onSend, sending, disabled, sendDisabled, placeholder = "Write a message", top, tools, below, textareaRef, maxLength = 4000, sendLabel = "Send", accent = "amber" }: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  disabled?: boolean;
  sendDisabled?: boolean;
  placeholder?: string;
  top?: ReactNode;
  tools?: ReactNode;
  below?: ReactNode;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  maxLength?: number;
  sendLabel?: string;
  accent?: "amber" | "dark";
}) {
  const [emojiOpen, setEmojiOpen] = useState(false);
  const localRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? localRef;
  const addEmoji = (e: string) => {
    const el = ref.current;
    if (el && typeof el.selectionStart === "number") {
      const s = el.selectionStart, end = el.selectionEnd ?? s;
      onChange(value.slice(0, s) + e + value.slice(end));
      requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + e.length, s + e.length); });
    } else onChange(value + e);
    setEmojiOpen(false);
  };
  const blocked = disabled || sending || sendDisabled || !value.trim();
  return (
    <footer className="shrink-0 border-t border-[#EDEDF0] bg-white p-3 pb-[max(12px,env(safe-area-inset-bottom))] md:p-4" data-testid="chat-composer">
      <div className={`rounded-xl border border-[#E4E4E8] bg-white focus-within:border-[#C4C4CB] ${disabled ? "opacity-60" : ""}`}>
        {top}
        <textarea
          ref={ref}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={2}
          maxLength={maxLength}
          disabled={disabled}
          placeholder={placeholder}
          aria-label="Message"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !blocked) { e.preventDefault(); onSend(); } }}
          className="max-h-48 min-h-[56px] w-full resize-none bg-transparent px-4 py-3 text-[14px] focus:outline-none"
        />
        <div className="relative flex flex-wrap items-center gap-1 px-3 pb-3">
          <button type="button" aria-label="Add Emoji" title="Emoji" disabled={disabled} onClick={() => setEmojiOpen((v) => !v)} className={ICON_BTN}>
            <Smile className="h-[18px] w-[18px]" />
          </button>
          {emojiOpen && (
            <div role="menu" aria-label="Emoji" className="absolute bottom-12 left-2 z-10 grid grid-cols-6 gap-1 rounded-xl border border-[#E4E4E8] bg-white p-2 shadow-lg">
              {EMOJI.map((e) => (
                <button key={e} type="button" role="menuitem" onClick={() => addEmoji(e)} className="grid h-9 w-9 place-items-center rounded-lg text-[18px] hover:bg-[#F4F4F6]">{e}</button>
              ))}
              <button type="button" aria-label="Close Emoji" onClick={() => setEmojiOpen(false)} className="col-span-6 mt-1 inline-flex h-7 items-center justify-center gap-1 rounded-md text-[12px] text-[#55555E] hover:bg-[#F4F4F6]"><X className="h-3 w-3" /> Close</button>
            </div>
          )}
          {tools}
          <button
            type="button"
            onClick={onSend}
            disabled={blocked}
            className={`ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[13px] font-semibold text-white disabled:opacity-40 ${accent === "dark" ? "bg-[#111114] hover:bg-[#2A2A30]" : "bg-[#F59E0B] hover:bg-[#E08E06]"}`}
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {sendLabel}
          </button>
        </div>
      </div>
      {below}
    </footer>
  );
}

// ------------------------------------------------------------------ context pane

export type ContextTab = { id: string; label: string; content: ReactNode };

/**
 * The right column. Extra tabs (for example Details) come first, then the
 * shared Members, Media, Files and Links tabs built from the thread.
 */
export function ChatContextPanel({ extraTabs = [], people, messages, onBack, emptyMedia = "No Media Yet", emptyFiles = "No Files Yet" }: {
  extraTabs?: readonly ContextTab[];
  people: readonly ChatPerson[];
  messages: readonly { body: string; at: string }[];
  onBack: () => void;
  emptyMedia?: string;
  emptyFiles?: string;
}) {
  const links = useMemo(() => linksIn(messages), [messages]);
  const tabs: ContextTab[] = [
    ...extraTabs,
    {
      id: "members",
      label: "Members",
      content: (
        <ul className="divide-y divide-[#F4F4F6]" data-testid="chat-members">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <ChatAvatar name={p.name} id={p.id} size={32} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[#111114]">{p.name}</div>
                {p.role && <div className="text-[11px] text-[#9A9AA3]">{p.role}</div>}
              </div>
            </li>
          ))}
        </ul>
      ),
    },
    { id: "media", label: "Media", content: <PanelEmpty icon={<ImageIcon className="h-5 w-5" />} text={emptyMedia} /> },
    { id: "files", label: "Files", content: <PanelEmpty icon={<FileText className="h-5 w-5" />} text={emptyFiles} /> },
    {
      id: "links",
      label: "Links",
      content: links.length === 0 ? (
        <PanelEmpty icon={<Link2 className="h-5 w-5" />} text="No Links Yet" />
      ) : (
        <ul className="divide-y divide-[#F4F4F6]">
          {links.map((l) => (
            <li key={l.url} className="px-4 py-3">
              <a href={l.url} target="_blank" rel="noreferrer noopener" className="block truncate text-[13px] font-medium text-[#2459C4] hover:underline">{l.url.replace(/^https?:\/\//, "")}</a>
              <div className="text-[11px] text-[#9A9AA3]">{fmtDate(l.at)}</div>
            </li>
          ))}
        </ul>
      ),
    },
  ];
  const [tab, setTab] = useState(tabs[0].id);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="chat-context">
      <div className="flex h-14 items-center gap-2 border-b border-[#EDEDF0] px-4 md:hidden">
        <button type="button" aria-label="Back To Conversation" onClick={onBack} className="-ml-2 grid h-11 w-11 place-items-center rounded-lg"><ArrowLeft className="h-5 w-5" /></button>
        <div className="text-[14px] font-semibold">Info</div>
      </div>
      <div role="tablist" aria-label="Conversation Info" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[#EDEDF0] px-3 py-2.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={current.id === t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex h-8 shrink-0 items-center rounded-lg px-2.5 text-[13px] ${current.id === t.id ? "bg-[#F4F4F6] font-semibold text-[#111114]" : "text-[#55555E] hover:bg-[#F4F4F6]"}`}
          >
            {t.id === "members" && <Users className="mr-1 h-3.5 w-3.5" />}{t.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{current.content}</div>
    </div>
  );
}

function PanelEmpty({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="px-6 py-10 text-center text-[12px] text-[#9A9AA3]">
      <div className="mx-auto mb-2 grid h-10 w-10 place-items-center rounded-full bg-[#F4F4F6] text-[#77777F]">{icon}</div>
      {text}
    </div>
  );
}

export function ChatPickPrompt({ children }: { children: ReactNode }) {
  return <div className="grid flex-1 place-items-center px-6 text-center text-[13px] text-[#9A9AA3]">{children}</div>;
}
