# FLEET: Resend The Approval Email

`POST https://drivereal.com/api/public/fleet/applicant-approval-resend`

Headers: `Authorization: Bearer <FLEET_API_KEY>`, `Content-Type: application/json`

```json
{ "lead_id": "<application id>" }
```

Sends the same Approval Confirmation email staff send on first approval
(`sendApprovalConfirmationEmail`: same subject, template and workflow). The
original send has no link or token. Each resend uses a new idempotency key so
the first send's key does not swallow it. The message goes to the email
currently on file.

- The application must be Approved. Any other status is `409`, `reason: "not_approved"`.
- No email on file is `409`, `reason: "no_email"`.
- Unknown `lead_id` is `404`.
- At most 3 resends per applicant per hour (staff and FLEET together). Over that is `429`, `reason: "rate_limited"`.
- A person handed off to staff gets nothing: `423`, `reason: "staff_handling"`.
- Reply `200`: `{ ok, lead_id, email, approval_email }`.
- Every successful resend writes one `audit_log` row, action `application.approval_resent`, by `FLEET (automated)`, with the address in the summary. The driver profile Recent Activity lists that row.
