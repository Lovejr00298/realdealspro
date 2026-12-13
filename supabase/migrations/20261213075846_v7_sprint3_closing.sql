-- Add explicit coverage and owner-vetting metadata without rewriting existing cases or directory entries.
alter table public.partner_directory
 add column if not exists state text,
 add column if not exists firm_name text,
 add column if not exists counties_served text[] not null default '{}',
 add column if not exists flat_fee_review_accepted boolean not null default false,
 add column if not exists vetted boolean not null default false;
