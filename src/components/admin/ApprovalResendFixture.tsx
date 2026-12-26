import { useState } from "react";
import { Mail, MoreVertical } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/admin/modal";
import { fmtActivityStamp } from "@/lib/date-format";
import { approvalResendSummary } from "@/lib/approval-resend";

const EMAIL = "briana.palmer@example.com";
const WHO = "ada@example.com";
const AT = "2026-12-26T18:10:00Z";

/** Desktop fixture for Resend Approval screenshots. No network, no send. */
export function ApprovalResendFixture({ shot = "menu" }: { shot?: "menu" | "confirm" | "activity" }) {
  const [menuOpen, setMenuOpen] = useState(shot === "menu");
  const [confirmOpen, setConfirmOpen] = useState(shot === "confirm");
  const summary = approvalResendSummary(EMAIL, WHO);

  return (
    <div className="min-h-screen bg-[#F7F7F8] p-8" data-testid="approval-resend-fixture">
      <div className="rounded-xl border border-[#EDEDF0] bg-white p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[18px] font-semibold text-[#111114]">Briana Palmer</div>
            <div className="mt-1 text-[12px] text-[#55555E]">{EMAIL}</div>
            <div className="mt-1 text-[12px] text-[#55555E]">Approved</div>
          </div>
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              aria-label="More Actions"
              data-testid="fixture-more-actions"
              className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[#55555E] hover:text-[#111114] hover:bg-[#F4F4F6]"
            >
              <MoreVertical className="w-4 h-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem data-testid="resend-approval-menu" onClick={() => { setMenuOpen(false); setConfirmOpen(true); }}>
                <Mail className="w-4 h-4 mr-2" /> Resend Approval
              </DropdownMenuItem>
              <DropdownMenuItem>
                <Mail className="w-4 h-4 mr-2" /> Messages
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[#EDEDF0] bg-white p-5" data-testid="fixture-activity">
        <div className="text-[13px] font-semibold text-[#111114] mb-3">Recent Activity</div>
        <ol className="space-y-2.5">
          <li className="grid grid-cols-[minmax(0,172px)_minmax(0,1fr)] gap-3 text-[12px]" data-testid="driver-activity-row">
            <span className="text-[#9A9AA3] tabular-nums whitespace-nowrap">{fmtActivityStamp(AT)}</span>
            <span className="min-w-0 text-[#111114]">{summary}</span>
          </li>
          <li className="grid grid-cols-[minmax(0,172px)_minmax(0,1fr)] gap-3 text-[12px]">
            <span className="text-[#9A9AA3] tabular-nums whitespace-nowrap">{fmtActivityStamp("2026-12-26T16:00:00Z")}</span>
            <span className="min-w-0 text-[#111114]">Approved</span>
          </li>
        </ol>
      </div>

      {confirmOpen ? (
        <ConfirmDialog
          title="Resend Approval"
          confirmLabel="Resend Approval"
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => setConfirmOpen(false)}
        >
          <p className="text-sm text-[#111114]" data-testid="resend-approval-email">{EMAIL}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
