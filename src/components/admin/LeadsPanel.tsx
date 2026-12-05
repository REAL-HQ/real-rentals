import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MoreVertical } from "lucide-react";
import { AdminTableScroll } from "./AdminTableScroll";
import { EmptyState } from "./ui";
import { fmtDate } from "@/lib/date-format";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";

type Lead = {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  message?: string | null;
  created_at?: string | null;
  capital_range?: string | null;
  vehicles_interested?: number | null;
};

export function LeadsPanel({ table, label }: { table: "contact_leads" | "investor_leads"; label: string }) {
  const [rows, setRows] = useState<Lead[]>([]);

  useEffect(() => {
    supabase.from(table).select("*").order("created_at", { ascending: false })
      .then(({ data }) => setRows((data as Lead[]) || []));
  }, [table]);

  const sorted = useTableSort(rows, {
    name: { kind: "text", get: (c) => c.name },
    email: { kind: "text", get: (c) => c.email },
    phone: { kind: "text", get: (c) => c.phone },
    details: { kind: "text", get: (c) => [c.capital_range, c.vehicles_interested != null ? String(c.vehicles_interested) : ""].filter(Boolean).join(" ") },
    message: { kind: "text", get: (c) => c.message },
    created: { kind: "date", get: (c) => c.created_at },
  });

  async function remove(id: string) {
    if (!confirm(`Delete this ${label.toLowerCase()}?`)) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) return toast.error(error.message);
    setRows((r) => r.filter((x) => x.id !== id));
    toast.success("Deleted");
  }

  return (
    <AdminTableScroll className="rounded-lg border border-border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-soft text-[11px] tracking-wider text-muted-foreground">
            <tr>
              <SortableColumnHeader label="Name" className="text-left font-medium px-4 py-2.5 border-b border-border" {...sorted.header("name")} />
              <SortableColumnHeader label="Email" className="text-left font-medium px-4 py-2.5 border-b border-border" {...sorted.header("email")} />
              <SortableColumnHeader label="Phone" className="text-left font-medium px-4 py-2.5 border-b border-border" {...sorted.header("phone")} />
              <SortableColumnHeader label="Details" className="text-left font-medium px-4 py-2.5 border-b border-border" {...sorted.header("details")} />
              <SortableColumnHeader label="Message" className="text-left font-medium px-4 py-2.5 border-b border-border" {...sorted.header("message")} />
              <SortableColumnHeader label="Created" className="text-left font-medium px-4 py-2.5 border-b border-border" {...sorted.header("created")} />
              <th className="px-2 py-2.5 border-b border-border w-10"></th>
            </tr>
          </thead>
          <tbody>
            {sorted.rows.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0 hover:bg-soft/60 transition-colors align-top">
                <td className="px-4 py-2.5 font-medium whitespace-nowrap">{c.name}</td>
                <td className="px-4 py-2.5 whitespace-nowrap"><a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a></td>
                <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{c.phone ? <a href={`tel:${c.phone}`} className="hover:underline">{c.phone}</a> : "—"}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground text-xs">
                  {c.capital_range && <div>{c.capital_range}</div>}
                  {c.vehicles_interested != null && <div>{c.vehicles_interested} vehicles</div>}
                  {!c.capital_range && c.vehicles_interested == null && "—"}
                </td>
                <td className="px-4 py-2.5 text-xs max-w-xs">
                  <div className="line-clamp-2 whitespace-pre-wrap">{c.message || "—"}</div>
                </td>
                <td className="px-4 py-2.5 text-[11px] text-muted-foreground whitespace-nowrap">{c.created_at && fmtDate(c.created_at)}</td>
                <td className="px-2 py-2.5 text-right">
                  <DropdownMenu>
                    <DropdownMenuTrigger className="h-7 w-7 inline-flex items-center justify-center rounded hover:bg-soft text-muted-foreground">
                      <MoreVertical className="w-4 h-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem className="text-real-red focus:text-real-red" onClick={() => remove(c.id)}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="p-4">
                  <EmptyState
                    title={`No ${label} Yet`}
                    hint="New submissions from the site will appear here automatically."
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
    </AdminTableScroll>
  );
}