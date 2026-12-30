import { DEFAULT_WAITLIST_TEXT_TEMPLATES, WAITLIST_TEXT_TEMPLATES_KEY, mergeWaitlistTextTemplates, type WaitlistTextTemplates } from "@/lib/waitlist-texts";

/** Saved waitlist texts, or the defaults when nothing is saved or the read fails. */
export async function loadWaitlistTextTemplates(admin: any): Promise<WaitlistTextTemplates> {
  try {
    const { data, error } = await admin.from("app_settings").select("value").eq("key", WAITLIST_TEXT_TEMPLATES_KEY).maybeSingle();
    if (error || !data) return { ...DEFAULT_WAITLIST_TEXT_TEMPLATES };
    return mergeWaitlistTextTemplates(data.value);
  } catch {
    return { ...DEFAULT_WAITLIST_TEXT_TEMPLATES };
  }
}
