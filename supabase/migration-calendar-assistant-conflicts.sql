create table if not exists public.calendar_links (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  refresh_token text not null,
  google_email text,
  connected_at timestamptz not null default now()
);
create table if not exists public.calendar_events (
  user_id uuid not null references public.profiles(id) on delete cascade,
  block_key text not null,
  event_id text not null,
  hash text not null,
  exam_date date not null,
  primary key (user_id, block_key)
);
create table if not exists public.conflict_alerts (
  signature text primary key,
  created_at timestamptz not null default now()
);
create table if not exists public.assistant_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  question text,
  answer text,
  helpful boolean not null,
  sources jsonb,
  created_at timestamptz not null default now()
);
alter table public.calendar_links enable row level security;
alter table public.calendar_events enable row level security;
alter table public.conflict_alerts enable row level security;
alter table public.assistant_feedback enable row level security;
notify pgrst, 'reload schema';
