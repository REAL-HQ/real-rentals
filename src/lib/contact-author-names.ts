import {
  FLEET_CONTACT_ACTOR_ID,
  staffNameFromMetadata,
  type ContactNameRecord,
} from "@/lib/contact-status";

type ScheduleReader = {
  from: (table: string) => {
    select: (columns: string) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  };
};

type AccountReader = {
  auth?: {
    admin?: {
      getUserById?: (id: string) => Promise<{
        data?: { user?: { email?: string | null; user_metadata?: Record<string, unknown> | null } | null } | null;
      }>;
    };
  };
};

/**
 * Staff names for actors a staff member is already allowed to see.
 *
 * The team schedule is read with the caller's own session when one is
 * available (staff may already select it). The account name is read by user
 * id — full name, else first and last — because that record is not a table
 * the browser can join. Callers run requireStaff first. This adds no policy
 * and no grant.
 */
export async function loadContactAuthorNames(
  accounts: AccountReader,
  schedules: ScheduleReader | null | undefined,
  userIds: readonly (string | null | undefined)[],
): Promise<ContactNameRecord[]> {
  const names: ContactNameRecord[] = [];
  if (schedules) {
    try {
      const res = await schedules.from("staff_schedules").select("staff_key,display_name");
      if (!res.error && Array.isArray(res.data)) {
        for (const row of res.data as { staff_key?: unknown; display_name?: unknown }[]) {
          const name = String(row.display_name ?? "").trim();
          if (!name) continue;
          names.push({ staffKey: String(row.staff_key ?? "").trim(), name });
        }
      }
    } catch {
      // A database without the schedule table still shows the account name.
    }
  }
  const ids = [
    ...new Set(
      userIds
        .map((id) => String(id ?? "").trim())
        .filter((id) => id && id.toLowerCase() !== FLEET_CONTACT_ACTOR_ID),
    ),
  ].slice(0, 40);
  await Promise.all(
    ids.map(async (id) => {
      try {
        const user = (await accounts.auth?.admin?.getUserById?.(id))?.data?.user;
        const name = staffNameFromMetadata(user?.user_metadata ?? null);
        if (!name) return;
        names.push({ userId: id, email: user?.email ?? null, name });
      } catch {
        // One missing account leaves the others, and the mailbox fallback, intact.
      }
    }),
  );
  return names;
}
