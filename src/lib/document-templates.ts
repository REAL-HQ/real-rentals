// The admin Documents section's template list (Dolmar t957u). Client-safe.
// Owner Agreement is filled and sent here. The rental agreement, the swap
// addendum and uploaded PDFs keep their existing send paths (they need a
// renter, rental and readiness checks), so their cards say where to send.
export type DocumentTemplate = {
  id: string;
  label: string;
  description: string;
  sendHere: boolean;
  sendFrom?: string;
};

export const DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = [
  { id: "owner_agreement", label: "Owner Agreement", description: "Vehicle management agreement for a vehicle owner. Set the fee and terms per deal.", sendHere: true },
  { id: "rental_agreement", label: "Rental Agreement", description: "The renter's rental agreement, filled from their application and car.", sendHere: false, sendFrom: "Send from the renter's profile, Agreements card." },
  { id: "swap_addendum", label: "Swap Addendum", description: "Vehicle swap addendum for an active rental.", sendHere: false, sendFrom: "Send from the rental's Swap Vehicle action." },
  { id: "uploaded_pdf", label: "Uploaded PDF", description: "Any PDF, such as an insurer form, signed by the renter.", sendHere: false, sendFrom: "Send from the renter's profile, Send PDF For Signature." },
];
