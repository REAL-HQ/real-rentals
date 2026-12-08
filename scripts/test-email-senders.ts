// No-op email senders for tests that run the real payments webhook.
// Nothing here sends: each sender only records its call and answers "ok".
import "./test-email-safety.mjs";
import type { WebhookDeps } from "../src/routes/api/public/payments/webhook";

export type EmailCall = { sender: string; args: any };
/** Every email a wrapped webhook call would have sent, in order. Clear with `emailCalls.length = 0`. */
export const emailCalls: EmailCall[] = [];

const spy = (sender: string) => async (args: any) => {
  emailCalls.push({ sender, args });
  return { ok: true, id: "test-noop" };
};

/** A sender for every email path of the webhook: renter templates, team alert, raw staff emails and nested modules. */
export function noEmailDeps(): Required<Pick<WebhookDeps, "sendEmail" | "sendPaymentReceiptEmail" | "sendPaymentFailedEmail" | "sendCardExpiringEmail" | "sendRentReminderEmail" | "sendTeamAlert" | "alert">> {
  return {
    sendEmail: spy("sendEmail"),
    sendPaymentReceiptEmail: spy("sendPaymentReceiptEmail"),
    sendPaymentFailedEmail: spy("sendPaymentFailedEmail"),
    sendCardExpiringEmail: spy("sendCardExpiringEmail"),
    sendRentReminderEmail: spy("sendRentReminderEmail"),
    sendTeamAlert: spy("sendTeamAlert"),
    alert: spy("alert"),
  };
}

type Post = (event: any, admin: any, env?: any, deps?: WebhookDeps) => Promise<Response>;
/** Wrap postVerifiedPaymentWebhook so every call carries the no-op senders; a test's own deps still win. */
export function withNoEmail<T extends Post>(post: T): T {
  return ((event: any, admin: any, env: any = "live", deps: WebhookDeps = {}) =>
    post(event, admin, env, { ...noEmailDeps(), ...deps })) as T;
}
