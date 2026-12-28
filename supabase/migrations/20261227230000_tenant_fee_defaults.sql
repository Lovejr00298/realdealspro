-- Per-subscriber company fee defaults for contract pre-fill (synced across devices).
alter table public.tenants add column if not exists fee_defaults jsonb;
