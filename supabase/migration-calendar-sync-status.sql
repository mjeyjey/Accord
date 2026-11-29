alter table public.calendar_links
  add column if not exists last_sync_at timestamptz,
  add column if not exists last_sync_error text;

alter table public.calendar_links enable row level security;
alter table public.calendar_events enable row level security;

revoke all on table public.calendar_links from anon, authenticated;
revoke all on table public.calendar_events from anon, authenticated;

notify pgrst, 'reload schema';
