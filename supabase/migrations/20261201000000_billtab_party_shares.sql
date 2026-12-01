alter table public.trip_expenses
  add column party_shares jsonb;

alter table public.trip_expenses
  add constraint trip_expenses_party_shares_object
  check (party_shares is null or jsonb_typeof(party_shares) = 'object');

comment on column public.trip_expenses.party_shares is
  'Optional relative shares keyed by selected party name. NULL retains equal splitting.';
