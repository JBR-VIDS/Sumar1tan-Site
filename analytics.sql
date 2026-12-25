-- Run once in Supabase > SQL Editor.
create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visitor_id text not null check (length(visitor_id) <= 64),
  session_id text not null check (length(session_id) <= 64),
  event text not null check (event in ('page_view','heartbeat','share','app_click','org_application')),
  page text not null check (length(page) <= 40),
  referrer text not null default '' check (length(referrer) <= 120),
  device text not null check (device in ('Mobile','Desktop'))
);
create index if not exists analytics_events_time on public.analytics_events (created_at);

create table if not exists public.analytics_admins (email text primary key);

alter table public.analytics_events enable row level security;
alter table public.analytics_admins enable row level security;
revoke all on public.analytics_events, public.analytics_admins from anon, authenticated;

-- Visitors can add events (not choose the timestamp), and can read nothing.
grant insert (visitor_id, session_id, event, page, referrer, device) on public.analytics_events to anon, authenticated;
drop policy if exists analytics_insert on public.analytics_events;
create policy analytics_insert on public.analytics_events for insert to anon, authenticated with check (true);

create or replace function public.analytics_summary(days int default 30)
returns json language plpgsql security definer set search_path = '' as $$
declare
  tz constant text := 'America/Chicago';
  today date := (now() at time zone tz)::date;
  n int := least(greatest(days, 1), 365);
  start_at timestamptz := ((today - (n - 1))::timestamp) at time zone tz;
  result json;
begin
  if not exists (
    select 1 from public.analytics_admins a join auth.users u on lower(u.email) = lower(a.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null
  ) then
    raise exception 'This account is not an analytics admin';
  end if;

  with e as (select * from public.analytics_events where created_at >= start_at)
  select json_build_object(
    'active_now', (select count(distinct visitor_id) from public.analytics_events where created_at > now() - interval '5 minutes'),
    'visitors', (select count(distinct visitor_id) from e),
    'visits', (select count(distinct session_id) from e),
    'views', (select count(*) from e where event = 'page_view'),
    'shares', (select count(*) from e where event = 'share'),
    'app_clicks', (select count(*) from e where event = 'app_click'),
    'applications', (select count(*) from e where event = 'org_application'),
    'daily', (select json_agg(row_to_json(d) order by d.day) from (
        select g::date as day,
               count(distinct e.visitor_id) as visitors,
               count(e.id) filter (where e.event = 'page_view') as views
        from generate_series(today - (n - 1), today, interval '1 day') g
        left join e on (e.created_at at time zone tz)::date = g::date
        group by g) d),
    'pages', (select coalesce(json_agg(row_to_json(t)), '[]') from (
        select page as name, count(*) as value from e where event = 'page_view' group by 1 order by 2 desc limit 8) t),
    'sources', (select coalesce(json_agg(row_to_json(t)), '[]') from (
        select coalesce(nullif(referrer, ''), 'Direct / unknown') as name, count(distinct session_id) as value
        from e group by 1 order by 2 desc limit 8) t),
    'devices', (select coalesce(json_agg(row_to_json(t)), '[]') from (
        select device as name, count(distinct visitor_id) as value from e group by 1 order by 2 desc) t)
  ) into result;
  return result;
end $$;
revoke all on function public.analytics_summary(int) from public, anon;
grant execute on function public.analytics_summary(int) to authenticated;

-- LAST STEP: put your email here and run this line.
-- insert into public.analytics_admins (email) values ('you@example.com');
