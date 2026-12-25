-- Sumar1tan analytics. Already applied to the Sumar1tan Supabase project; kept here for reference. Safe to run again.
-- Dashboard access uses the project's existing admin list (public.sumar_admins).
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
alter table public.analytics_events add column if not exists detail text not null default '' check (length(detail) <= 120);
create index if not exists analytics_events_time on public.analytics_events (created_at);
create index if not exists analytics_events_visitor on public.analytics_events (visitor_id);

alter table public.analytics_events enable row level security;
revoke all on public.analytics_events from anon, authenticated;

-- Visitors can add events (not choose the timestamp), and can read nothing.
grant insert (visitor_id, session_id, event, page, referrer, detail, device) on public.analytics_events to anon, authenticated;
drop policy if exists analytics_insert on public.analytics_events;
create policy analytics_insert on public.analytics_events for insert to anon, authenticated with check (true);

-- The volunteer app shares this database, so junk traffic must not be able to fill it up.
create or replace function public.analytics_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from (select 1 from public.analytics_events where created_at > now() - interval '1 minute' limit 600) m) >= 600
  or (select count(*) from (select 1 from public.analytics_events where created_at > now() - interval '1 day' limit 20000) d) >= 20000
  then return null; end if;
  return new;
end $$;
revoke all on function public.analytics_limit() from public, anon, authenticated;
drop trigger if exists analytics_limit on public.analytics_events;
create trigger analytics_limit before insert on public.analytics_events for each row execute function public.analytics_limit();

-- Headline numbers for one time window.
create or replace function public.analytics_kpis(a timestamptz, b timestamptz)
returns json language sql stable set search_path = '' as $$
  with e as (select * from public.analytics_events where created_at >= a and created_at < b),
  s as (
    select session_id, max(created_at) - min(created_at) as dur,
           count(*) filter (where event = 'page_view') as pv,
           bool_or(event in ('share','app_click','org_application')) as acted
    from e group by session_id)
  select json_build_object(
    'visitors', (select count(distinct visitor_id) from e),
    'visits', (select count(*) from s),
    'views', (select count(*) from e where event = 'page_view'),
    'shares', (select count(*) from e where event = 'share'),
    'app_clicks', (select count(*) from e where event = 'app_click'),
    'applications', (select count(*) from e where event = 'org_application'),
    'avg_seconds', (select coalesce(round(avg(extract(epoch from least(dur, interval '2 hours')))), 0) from s),
    'one_page_pct', (select coalesce(round(100.0 * count(*) filter (where pv <= 1 and not acted) / nullif(count(*), 0)), 0) from s),
    'came_back', (select count(*) from (
        select h.visitor_id from public.analytics_events h
        where h.created_at < b and h.visitor_id in (select visitor_id from e)
        group by h.visitor_id having count(distinct h.session_id) > 1) r)
  );
$$;
revoke all on function public.analytics_kpis(timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.analytics_summary(days int default 30)
returns json language plpgsql security definer set search_path = '' as $$
declare
  tz constant text := 'America/Chicago';
  n int := least(greatest(coalesce(days, 30), 1), 365);
  today date := (now() at time zone tz)::date;
  unit text := case when n = 1 then 'hour' else 'day' end;
  start_at timestamptz := ((today - (n - 1))::timestamp) at time zone tz;
  prev_at timestamptz := ((today - (2 * n - 1))::timestamp) at time zone tz;
  first_at timestamptz;
  result json;
begin
  if not public.sumar_is_admin() then
    raise exception 'NOT_ADMIN';
  end if;

  select min(created_at) into first_at from public.analytics_events;

  with e as (select * from public.analytics_events where created_at >= start_at),
  s as (
    select session_id,
           (array_agg(referrer order by created_at, id))[1] as src,
           (array_agg(device order by created_at, id))[1] as dev,
           min(created_at) as began,
           bool_or(event = 'page_view' and page = 'opportunities') as saw_opps,
           bool_or(event = 'app_click') as clicked
    from e group by session_id),
  buckets as (
    select g as t from generate_series(
      (today - (2 * n - 1))::timestamp,
      case when n = 1 then date_trunc('hour', now() at time zone tz) else today::timestamp end,
      case when n = 1 then interval '1 hour' else interval '1 day' end) g),
  x as (
    select date_trunc(unit, created_at at time zone tz) as t,
           count(distinct visitor_id) as visitors, count(distinct session_id) as visits,
           count(*) filter (where event = 'page_view') as views,
           count(*) filter (where event = 'share') as shares,
           count(*) filter (where event = 'app_click') as app_clicks,
           count(*) filter (where event = 'org_application') as applications
    from public.analytics_events where created_at >= prev_at group by 1)
  select json_build_object(
    'now', public.analytics_kpis(start_at, now() + interval '1 minute'),
    -- Same amount of elapsed time as the current window, so a half-finished today compares fairly.
    'before', case when first_at <= prev_at + interval '1 day'
                   then public.analytics_kpis(prev_at, prev_at + (now() - start_at)) end,
    'first_event', first_at,
    'active_now', (select count(distinct visitor_id) from public.analytics_events where created_at > now() - interval '5 minutes'),
    'series', (select json_agg(json_build_object('t', to_char(b.t, 'YYYY-MM-DD"T"HH24:MI'),
        'visitors', coalesce(x.visitors, 0), 'visits', coalesce(x.visits, 0), 'views', coalesce(x.views, 0),
        'shares', coalesce(x.shares, 0), 'app_clicks', coalesce(x.app_clicks, 0),
        'applications', coalesce(x.applications, 0)) order by b.t)
      from buckets b left join x on x.t = b.t),
    'funnel', (select json_build_array(count(*), count(*) filter (where saw_opps),
        count(*) filter (where saw_opps and clicked)) from s),
    'pages', (select coalesce(json_agg(row_to_json(q)), '[]') from (
        select page as name, count(*) as value from e where event = 'page_view' group by 1 order by 2 desc, 1 limit 6) q),
    'sources', (select coalesce(json_agg(row_to_json(q)), '[]') from (
        select coalesce(nullif(src, ''), 'Direct or unknown') as name, count(*) as value from s group by 1 order by 2 desc, 1 limit 6) q),
    'opportunities', (select coalesce(json_agg(row_to_json(q)), '[]') from (
        select detail as name, count(*) as value from e where event = 'app_click' and detail <> '' group by 1 order by 2 desc, 1 limit 6) q),
    'devices', (select coalesce(json_agg(row_to_json(q)), '[]') from (
        select dev as name, count(*) as value from s group by 1 order by 2 desc, 1) q),
    'hours', (select json_agg(coalesce(c.n_visits, 0) order by h) from generate_series(0, 23) h
        left join (select extract(hour from began at time zone tz)::int as hr, count(*) as n_visits from s group by 1) c on c.hr = h),
    'recent', (select coalesce(json_agg(row_to_json(q)), '[]') from (
        select created_at as t, event, page, detail, referrer, device from public.analytics_events
        where event <> 'heartbeat' order by id desc limit 8) q)
  ) into result;
  return result;
end $$;
revoke all on function public.analytics_summary(int) from public, anon;
grant execute on function public.analytics_summary(int) to authenticated;
notify pgrst, 'reload schema';
