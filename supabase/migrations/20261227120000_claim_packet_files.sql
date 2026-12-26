-- Claim Packet Checklist attachments uploaded straight from the browser into a private bucket.
-- Object paths are <auth user id>/<county-case folder>/<item>--<timestamp>-<random>-<filename>,
-- so folder segment 1 scopes every object to the authenticated owner.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('claim-packet-files', 'claim-packet-files', false, 10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif', 'application/pdf',
          'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'text/plain', 'text/csv', 'application/zip'])
on conflict (id) do nothing;

create policy claim_packet_owner_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'claim-packet-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy claim_packet_owner_read on storage.objects for select to authenticated
    using (bucket_id = 'claim-packet-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy claim_packet_owner_update on storage.objects for update to authenticated
    using (bucket_id = 'claim-packet-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy claim_packet_owner_delete on storage.objects for delete to authenticated
    using (bucket_id = 'claim-packet-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
