create policy "reconcile files add" on storage.objects for insert to authenticated with check (true);
create policy "reconcile files read" on storage.objects for select to authenticated using (true);
create policy "reconcile files remove" on storage.objects for delete to authenticated using (true);
create policy milk_camera_view on storage.objects for select to authenticated using (true);
create policy "fleet photos read" on storage.objects for select to authenticated using (true);
