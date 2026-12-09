export const sendSms = async () => ({ ok: false, skipped: true, reason: "capture_only" });
export const toE164 = (raw) => (raw ? String(raw) : null);
export const renderTemplate = (t) => String(t ?? "");