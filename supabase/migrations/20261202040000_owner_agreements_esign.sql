-- Owner agreements as eSign documents (Dolmar t956u).
--
-- An owner agreement is an ordinary public.agreements row with source 'owner',
-- signed through the one eSign engine (src/lib/esign.server.ts: esign_claim,
-- esign_void, PDF + SHA-256 archive). It is tied to the owner record
-- (public.partners) instead of a driver application. The filled terms
-- (management fee, GPS amounts, repair threshold, minimum term, notice,
-- payout day, Schedule A vehicles) are frozen in merge_data and
-- metadata.owner_agreement at send; the body and its SHA-256 never change.
--
-- NOT APPLIED. Until this runs, the Owner Agreement Send button refuses with
-- a clear message (agreements_source_chk rejects 'owner') and nothing else
-- changes: rental agreements do not read or write partner_id.

alter table public.agreements drop constraint if exists agreements_source_chk;
alter table public.agreements
  add constraint agreements_source_chk check (source = any (array['rental'::text, 'standalone'::text, 'owner'::text]));

alter table public.agreements
  add column if not exists partner_id uuid references public.partners(id) on delete restrict;

-- partner_id may be null on an owner agreement: Documents can send one to a
-- potential owner who has no owner record yet (Dolmar t957u). The payout
-- split is set on signing only when an owner record is linked.
alter table public.agreements drop constraint if exists agreements_owner_partner_chk;

create index if not exists agreements_partner_id_idx
  on public.agreements (partner_id, created_at desc)
  where partner_id is not null;

comment on column public.agreements.partner_id is
  'Owner (public.partners) an owner agreement (source = owner) is for. Null for rental and standalone documents, and for an owner agreement sent to someone with no owner record yet.';
