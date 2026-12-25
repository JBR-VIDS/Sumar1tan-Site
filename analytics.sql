-- Sumar1tan analytics, v3. Already applied to the Sumar1tan Supabase project; kept here for reference. Safe to run again.
-- Dashboard access uses the project's existing admin list (public.sumar_admins).
-- Stores a random browser ID and a country code. Never stores IP addresses, names, emails or search text.

-- ---------- tables ----------
create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visitor_id text not null check (length(visitor_id) <= 64),
  session_id text not null check (length(session_id) <= 64),
  event text not null,
  page text not null check (length(page) <= 40),
  referrer text not null default '' check (length(referrer) <= 120),
  device text
);
alter table public.analytics_events add column if not exists detail text not null default '' check (length(detail) <= 120);
alter table public.analytics_events add column if not exists view_key text;
alter table public.analytics_events add column if not exists engaged_ms int not null default 0;
alter table public.analytics_events add column if not exists scroll smallint not null default 0;
alter table public.analytics_events alter column device drop not null;
alter table public.analytics_events drop constraint if exists analytics_events_event_check;
alter table public.analytics_events add constraint analytics_events_event_check check (event in
  ('page_view','heartbeat','share','app_click','org_application','shift_published','click','rage','outbound','filter','search','error'));
create index if not exists analytics_events_time on public.analytics_events (created_at);
create index if not exists analytics_events_session on public.analytics_events (session_id, id);
drop index if exists public.analytics_events_visitor;

create table if not exists public.analytics_visits (
  id text primary key check (length(id) <= 64),
  visitor_id text not null check (length(visitor_id) <= 64),
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  is_new boolean not null default true,
  excluded boolean not null default false,
  site text not null default '', channel text not null default '', source text not null default '',
  medium text not null default '', campaign text not null default '', referrer text not null default '',
  landing text not null default '', exit_page text not null default '',
  device text not null default '', browser text not null default '', os text not null default '',
  screen text not null default '', lang text not null default '', tz text not null default '', country text not null default '',
  views int not null default 0, goals int not null default 0, events int not null default 0, engaged_ms int not null default 0,
  lcp int, fcp int, inp int, cls int, ttfb int, load_ms int
);
create index if not exists analytics_visits_start on public.analytics_visits (started_at);
create index if not exists analytics_visits_last on public.analytics_visits (last_at);
create index if not exists analytics_visits_visitor on public.analytics_visits (visitor_id, started_at);

-- Nobody touches the tables directly: visitors go through analytics_track, admins through the report functions.
alter table public.analytics_events enable row level security;
alter table public.analytics_visits enable row level security;
revoke all on public.analytics_events, public.analytics_visits from public, anon, authenticated;
drop policy if exists analytics_insert on public.analytics_events;

-- Carry over visits recorded by earlier versions.
insert into public.analytics_visits (id, visitor_id, started_at, last_at, source, channel, landing, exit_page, device, views, goals, events, engaged_ms)
select session_id, min(visitor_id), min(created_at), max(created_at),
       (array_agg(referrer order by id))[1],
       case (array_agg(referrer order by id))[1] when '' then 'Direct or unknown' when 'Shared link' then 'Shared link' else 'Other sites' end,
       (array_agg(page order by id))[1], (array_agg(page order by id desc))[1],
       case when min(device) = 'Mobile' then 'Phone' else 'Computer' end,
       count(*) filter (where event = 'page_view'),
       count(*) filter (where event in ('share','app_click','org_application')), count(*),
       least(extract(epoch from max(created_at) - min(created_at)) * 1000, 3600000)::int
from public.analytics_events group by session_id
on conflict (id) do nothing;

-- ---------- collecting ----------
-- One measurement as whole milliseconds, or null when it wasn't sent (least() alone would turn "missing" into the cap).
create or replace function public.analytics_ms(vit jsonb, k text) returns int language sql immutable set search_path = '' as $$
  select case when vit->>k is not null then least(greatest((vit->>k)::numeric, 0), 120000)::int end;
$$;
revoke all on function public.analytics_ms(jsonb, text) from public, anon, authenticated;

create or replace function public.analytics_track(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  h jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  vid text := p->>'v';
  sid text := p->>'s';
  env jsonb := coalesce(p->'env', '{}');
  vit jsonb := coalesce(p->'vit', '{}');
  vk text := left(p->>'k', 40);
  src text := left(coalesce(env->>'src', ''), 60);
  med text := lower(left(coalesce(env->>'med', ''), 40));
  cam text := left(coalesce(env->>'cam', ''), 60);
  cc text := upper(coalesce(h->>'cf-ipcountry', ''));
  visit public.analytics_visits;
  ev jsonb;
  kind text;
  goal boolean;
begin
  if octet_length(p::text) > 8000 or vid is null or sid is null
     or vid !~ '^[a-z0-9]{8,40}$' or sid !~ '^[a-z0-9]{8,40}$' then return; end if;
  if coalesce(h->>'user-agent', '') ~* '(bot|crawl|spider|slurp|headless|lighthouse|preview|curl|python|wget)' then return; end if;
  -- The volunteer app shares this database, so junk traffic must not be able to fill it up.
  if (select count(*) from (select 1 from public.analytics_events where created_at > now() - interval '1 minute' limit 600) m) >= 600
  or (select count(*) from (select 1 from public.analytics_events where created_at > now() - interval '1 day' limit 20000) d) >= 20000
  then return; end if;

  select * into visit from public.analytics_visits where id = sid;
  if not found then
    if p->'env' is null or p->'ev'->0->>'e' is distinct from 'page_view' or (select count(*) from (select 1 from public.analytics_visits
        where started_at > now() - interval '1 day' limit 5000) d) >= 5000 then return; end if;
    insert into public.analytics_visits (id, visitor_id, is_new, excluded, site, channel, source, medium, campaign, referrer,
        landing, exit_page, device, browser, os, screen, lang, tz, country)
    values (sid, vid,
      not exists (select 1 from public.analytics_visits o where o.visitor_id = vid),
      exists (select 1 from public.analytics_visits o where o.visitor_id = vid and o.excluded),
      left(coalesce(env->>'site', ''), 80),
      case
        when med in ('cpc','ppc','paid','ads') then 'Paid ads'
        when src = 'Shared link' then 'Shared link'
        when med = 'email' or src in ('Gmail','Outlook') then 'Email'
        when med in ('qr','print','flyer','poster') then 'Flyers and QR codes'
        when med = 'social' or src in ('Instagram','Facebook','TikTok','Snapchat','YouTube','Reddit','LinkedIn','X','Discord','WhatsApp','Threads','Pinterest') then 'Social'
        when src in ('Google','Bing','DuckDuckGo','Yahoo','Ecosia','Brave Search') then 'Search'
        when src in ('ChatGPT','Claude','Perplexity','Gemini','Copilot') then 'AI assistants'
        when cam <> '' then 'Campaigns'
        when src <> '' then 'Other sites'
        else 'Direct or unknown' end,
      src, med, cam, left(coalesce(env->>'ref', ''), 80),
      left(coalesce(p->'ev'->0->>'p', ''), 40), left(coalesce(p->'ev'->0->>'p', ''), 40),
      left(coalesce(env->>'dev', ''), 20), left(coalesce(env->>'br', ''), 30), left(coalesce(env->>'os', ''), 30),
      left(coalesce(env->>'scr', ''), 30), left(coalesce(env->>'lang', ''), 12), left(coalesce(env->>'tz', ''), 40),
      case when cc ~ '^[A-Z]{2}$' and cc <> 'XX' then cc else '' end)
    on conflict (id) do nothing;
    select * into visit from public.analytics_visits where id = sid;
  end if;
  if visit.visitor_id is distinct from vid or visit.events >= 1000 or visit.started_at < now() - interval '1 day' then return; end if;

  for ev in select value from jsonb_array_elements(case when jsonb_typeof(p->'ev') = 'array' then p->'ev' else '[]' end) limit 10 loop
    kind := ev->>'e';
    if kind not in ('page_view','share','app_click','org_application','shift_published','click','rage','outbound','filter','search','error') then continue; end if;
    goal := kind in ('share','app_click','org_application','shift_published');
    insert into public.analytics_events (visitor_id, session_id, event, page, detail, view_key)
    values (vid, sid, kind, left(coalesce(ev->>'p', ''), 40), left(coalesce(ev->>'d', ''), 120), case when kind = 'page_view' then vk end);
    update public.analytics_visits set events = events + 1, last_at = now(), goals = goals + goal::int,
      views = views + (kind = 'page_view')::int,
      exit_page = case when kind = 'page_view' then left(coalesce(ev->>'p', ''), 40) else exit_page end
    where id = sid;
  end loop;

  -- Time and scroll depth for the page being viewed. Only ever goes up.
  if vk is not null and p ? 'eng' then
    update public.analytics_events set
      engaged_ms = greatest(engaged_ms, least(greatest((p->>'eng')::numeric, 0), 3600000)::int),
      scroll = greatest(scroll, least(greatest(coalesce((p->>'scr')::numeric, 0), 0), 100)::smallint)
    where session_id = sid and view_key = vk and event = 'page_view';
    update public.analytics_visits set last_at = now(), engaged_ms = (select least(coalesce(sum(e.engaged_ms), 0), 86400000)::int
      from public.analytics_events e where e.session_id = sid and e.event = 'page_view') where id = sid;
  end if;

  if vit <> '{}' then
    update public.analytics_visits set
      lcp = coalesce(lcp, public.analytics_ms(vit, 'lcp')), fcp = coalesce(fcp, public.analytics_ms(vit, 'fcp')),
      ttfb = coalesce(ttfb, public.analytics_ms(vit, 'ttfb')), load_ms = coalesce(load_ms, public.analytics_ms(vit, 'load')),
      inp = greatest(inp, public.analytics_ms(vit, 'inp')), cls = greatest(cls, public.analytics_ms(vit, 'cls'))
    where id = sid;
  end if;
exception when invalid_text_representation or numeric_value_out_of_range then return;
end $$;
revoke all on function public.analytics_track(jsonb) from public;
grant execute on function public.analytics_track(jsonb) to anon, authenticated;

-- ---------- reporting ----------
create or replace function public.analytics_report(p_from date, p_to date, p_unit text default 'day', p_filters jsonb default '{}')
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  zone constant text := 'America/Chicago';
  f jsonb := coalesce(p_filters, '{}');
  d1 date := greatest(p_from, p_to - 400);
  ndays int := p_to - d1 + 1;
  secs int := case p_unit when 'hour' then 3600 when 'week' then 604800 else 86400 end;
  c0 timestamptz := d1::timestamp at time zone zone;
  c1 timestamptz := (p_to + 1)::timestamp at time zone zone;
  p0 timestamptz := (d1 - ndays)::timestamp at time zone zone;
  -- Compare equal stretches of time, so a half-finished today isn't judged against a full day.
  p1 timestamptz := p0 + (greatest(least(now(), c1), c0) - c0);
  slots int;
  first_at timestamptz;
  result json;
begin
  if not public.sumar_is_admin() then raise exception 'NOT_ADMIN'; end if;
  if ndays < 1 then raise exception 'BAD_RANGE'; end if;
  slots := least(ceil(ndays * 86400.0 / secs)::int, 800);
  select min(started_at) into first_at from public.analytics_visits where not excluded;

  with v as materialized (
    select x.*, case when x.started_at >= c0 then 1 when x.started_at < p1 then 0 else -1 end as w,
           (x.engaged_ms >= 10000 or x.views >= 2 or x.goals > 0) as stayed,
           x.started_at at time zone zone as lt
    from public.analytics_visits x
    where x.started_at >= p0 and x.started_at < c1 and not x.excluded
      and (f->>'channel' is null or x.channel = f->>'channel') and (f->>'source' is null or x.source = f->>'source')
      and (f->>'campaign' is null or x.campaign = f->>'campaign') and (f->>'referrer' is null or x.referrer = f->>'referrer')
      and (f->>'landing' is null or x.landing = f->>'landing') and (f->>'exit' is null or x.exit_page = f->>'exit')
      and (f->>'device' is null or x.device = f->>'device') and (f->>'browser' is null or x.browser = f->>'browser')
      and (f->>'os' is null or x.os = f->>'os') and (f->>'screen' is null or x.screen = f->>'screen')
      and (f->>'lang' is null or x.lang = f->>'lang') and (f->>'tz' is null or x.tz = f->>'tz')
      and (f->>'country' is null or x.country = f->>'country') and (f->>'site' is null or x.site = f->>'site')
      and (f->>'type' is null or x.is_new = (f->>'type' = 'New'))
      and (f->>'page' is null or exists (select 1 from public.analytics_events e where e.session_id = x.id and e.event = 'page_view' and e.page = f->>'page'))
      and (f->>'goal' is null or exists (select 1 from public.analytics_events e where e.session_id = x.id and e.event = f->>'goal'))),
  ev as materialized (
    select e.id, e.created_at, e.session_id, e.visitor_id, e.event, e.page, e.detail, e.engaged_ms, e.scroll, v.w, v.started_at
    from public.analytics_events e join v on v.id = e.session_id where v.w >= 0 and e.event <> 'heartbeat'),
  k as (
    select w, json_build_object('visitors', count(distinct visitor_id), 'new', count(distinct visitor_id) filter (where is_new),
      'visits', count(*), 'views', coalesce(sum(views), 0), 'stayed', count(*) filter (where stayed),
      'engaged_ms', coalesce(sum(engaged_ms::bigint), 0), 'converted', count(*) filter (where goals > 0), 'goals', coalesce(sum(goals), 0)) as j
    from v where w >= 0 group by w),
  b as (
    select (w = 1) as cur, floor(extract(epoch from lt - case when w = 1 then d1 else d1 - ndays end::timestamp) / secs)::int as i,
           count(distinct visitor_id) as visitors, count(*) as visits, sum(views) as views, count(*) filter (where stayed) as stayed,
           sum(engaged_ms::bigint) as engaged_ms, count(*) filter (where goals > 0) as converted,
           count(distinct visitor_id) filter (where is_new) as fresh
    from v group by 1, 2),
  dim as (
    select d.dim, d.name, count(*) filter (where w = 1) as visits, count(*) filter (where w = 0) as prev,
           count(distinct visitor_id) filter (where w = 1) as visitors, count(*) filter (where w = 1 and not stayed) as bounced,
           coalesce(sum(engaged_ms::bigint) filter (where w = 1), 0) as engaged_ms, coalesce(sum(views) filter (where w = 1), 0) as views,
           count(*) filter (where w = 1 and goals > 0) as converted,
           row_number() over (partition by d.dim order by count(*) filter (where w = 1) desc, count(*) filter (where w = 0) desc, d.name) as rn
    from v cross join lateral (values ('channel', channel), ('source', case when source = '' then 'Direct or unknown' else source end),
      ('campaign', campaign), ('referrer', referrer), ('landing', landing), ('exit', exit_page), ('device', device), ('browser', browser), ('os', os),
      ('screen', screen), ('lang', lang), ('tz', tz), ('country', country), ('site', site),
      ('type', case when is_new then 'New' else 'Returning' end)) d(dim, name)
    where w >= 0 and d.name <> '' group by d.dim, d.name),
  pg as (
    select page, count(*) filter (where w = 1) as views, count(*) filter (where w = 0) as prev,
           count(distinct visitor_id) filter (where w = 1) as visitors,
           coalesce(avg(engaged_ms) filter (where w = 1), 0)::int as avg_ms,
           coalesce(avg(scroll) filter (where w = 1 and scroll > 0), 0)::int as scroll
    from ev where event = 'page_view' group by page),
  steps as (
    select session_id, page, lag(page) over (partition by session_id order by id) as came_from, row_number() over (partition by session_id order by id) as i
    from ev where event = 'page_view' and w = 1),
  det as (
    select event, detail, count(*) filter (where w = 1) as n, count(*) filter (where w = 0) as prev, count(distinct session_id) filter (where w = 1) as visits,
           max(created_at) as last_at, min(page) as page,
           row_number() over (partition by event order by count(*) filter (where w = 1) desc, detail) as rn
    from ev where event <> 'page_view' and detail <> '' group by event, detail),
  freq as (select visitor_id, count(*) as c from v where w = 1 group by visitor_id),
  met as (
    select m.name, m.val, v.device from v cross join lateral (values ('lcp', lcp, 1), ('inp', inp, 2), ('cls', cls, 3), ('fcp', fcp, 4), ('ttfb', ttfb, 5), ('load', load_ms, 6)) m(name, val, o)
    where w = 1 and m.val is not null)
  select json_build_object(
    'from', d1, 'to', p_to, 'unit', p_unit, 'slots', slots, 'slot_secs', secs,
    'filled', least(slots, greatest(1, floor(extract(epoch from (now() at time zone zone) - d1::timestamp) / secs)::int + 1)),
    'first_visit', first_at, 'has_prev', coalesce(first_at <= p0 + interval '1 day', false),
    'hidden', (select count(*) from public.analytics_visits where excluded and started_at >= c0 and started_at < c1),
    'now', (select j from k where w = 1), 'before', (select j from k where w = 0),
    'series', (select json_agg(json_build_object('t', to_char(d1::timestamp + make_interval(secs => g.i::float8 * secs), 'YYYY-MM-DD"T"HH24:MI'),
        'pt', to_char((d1 - ndays)::timestamp + make_interval(secs => g.i::float8 * secs), 'YYYY-MM-DD"T"HH24:MI'),
        'c', json_build_array(coalesce(c.visitors, 0), coalesce(c.visits, 0), coalesce(c.views, 0), coalesce(c.stayed, 0), coalesce(c.engaged_ms, 0), coalesce(c.converted, 0), coalesce(c.fresh, 0)),
        'p', json_build_array(coalesce(q.visitors, 0), coalesce(q.visits, 0), coalesce(q.views, 0), coalesce(q.stayed, 0), coalesce(q.engaged_ms, 0), coalesce(q.converted, 0), coalesce(q.fresh, 0))) order by g.i)
      from generate_series(0, slots - 1) g(i) left join b c on c.cur and c.i = g.i left join b q on not q.cur and q.i = g.i),
    'dims', (select coalesce(json_object_agg(dim, rows), '{}') from (select dim, json_agg(json_build_object('name', name, 'visits', visits, 'prev', prev,
        'visitors', visitors, 'bounced', bounced, 'engaged_ms', engaged_ms, 'views', views, 'converted', converted) order by rn) as rows
      from dim where rn <= 25 group by dim) q),
    'pages', (select coalesce(json_agg(json_build_object('name', page, 'views', views, 'prev', prev, 'visitors', visitors, 'avg_ms', avg_ms, 'scroll', scroll,
        'entrances', (select count(*) from v where w = 1 and landing = pg.page), 'exits', (select count(*) from v where w = 1 and exit_page = pg.page)) order by views desc, page), '[]')
      from (select * from pg order by views desc limit 25) pg),
    'moves', (select coalesce(json_agg(json_build_object('from', came_from, 'to', page, 'n', c) order by c desc), '[]') from (
        select came_from, page, count(*) as c from steps where came_from is not null and came_from <> page group by 1, 2 order by 3 desc limit 10) q),
    'paths', (select coalesce(json_agg(json_build_object('path', path, 'n', c) order by c desc), '[]') from (
        select path, count(*) as c from (select session_id, json_agg(page order by i)::text as path from steps where i <= 4 group by session_id) z group by path order by 2 desc limit 8) q),
    'details', (select coalesce(json_object_agg(event, rows), '{}') from (select event, json_agg(json_build_object('name', detail, 'n', n, 'prev', prev, 'visits', visits, 'last', last_at, 'page', page) order by rn) as rows
        from det where rn <= 15 and n > 0 group by event) q),
    'goals', (select json_agg(json_build_object('name', g.name, 'n', coalesce(q.n, 0), 'visits', coalesce(q.visits, 0), 'prev', coalesce(q.prev, 0)) order by g.o)
        from (values ('app_click', 1), ('share', 2), ('org_application', 3), ('shift_published', 4)) g(name, o)
        left join (select event, count(*) filter (where w = 1) as n, count(distinct session_id) filter (where w = 1) as visits, count(*) filter (where w = 0) as prev from ev group by event) q on q.event = g.name),
    'funnel', (select json_build_array((select count(*) from v where w = 1), count(*) filter (where o), count(*) filter (where o and c)) from (
        select session_id, bool_or(event = 'page_view' and page = 'opportunities') as o, bool_or(event = 'app_click') as c from ev where w = 1 group by session_id) q),
    'heat', (select coalesce(json_agg(json_build_array(d, h, c)), '[]') from (select extract(dow from lt)::int as d, extract(hour from lt)::int as h, count(*) as c from v where w = 1 group by 1, 2) q),
    'frequency', (select json_build_array(count(*) filter (where c = 1), count(*) filter (where c = 2), count(*) filter (where c between 3 and 5), count(*) filter (where c > 5)) from freq),
    'depth', (select json_build_array(count(*) filter (where views <= 1), count(*) filter (where views = 2), count(*) filter (where views between 3 and 5), count(*) filter (where views > 5)) from v where w = 1),
    'length', (select json_build_array(count(*) filter (where engaged_ms < 10000), count(*) filter (where engaged_ms >= 10000 and engaged_ms < 60000),
        count(*) filter (where engaged_ms >= 60000 and engaged_ms < 180000), count(*) filter (where engaged_ms >= 180000)) from v where w = 1),
    'speed', (select coalesce(json_object_agg(name, j), '{}') from (select name, json_build_object('p75', percentile_cont(0.75) within group (order by val), 'n', count(*),
        'good', count(*) filter (where val <= lo), 'poor', count(*) filter (where val > hi),
        'phone', percentile_cont(0.75) within group (order by val) filter (where device = 'Phone'),
        'computer', percentile_cont(0.75) within group (order by val) filter (where device = 'Computer')) as j
      from met join (values ('lcp', 2500, 4000), ('inp', 200, 500), ('cls', 100, 250), ('fcp', 1800, 3000), ('ttfb', 800, 1800), ('load', 3000, 6000)) lim(ln, lo, hi) on ln = name group by name) q),
    'log', (select coalesce(json_agg(j), '[]') from (select json_build_object('visitor', v.visitor_id, 'at', v.started_at, 'new', v.is_new, 'source', v.source, 'campaign', v.campaign,
        'country', v.country, 'tz', v.tz, 'device', v.device, 'browser', v.browser, 'os', v.os, 'views', v.views, 'goals', v.goals, 'engaged_ms', v.engaged_ms, 'site', v.site,
        'steps', (select coalesce(json_agg(json_build_array(extract(epoch from s.created_at - v.started_at)::int, s.event, s.page, s.detail, s.engaged_ms) order by s.id), '[]')
          from (select * from ev where ev.session_id = v.id order by id limit 40) s)) as j
      from v where w = 1 order by v.started_at desc limit 40) q)
  ) into result;
  return result;
end $$;

-- Who keeps coming back. Covers everyone, not the selected dates.
create or replace function public.analytics_retention() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  zone constant text := 'America/Chicago';
  today date := (now() at time zone zone)::date;
  result json;
begin
  if not public.sumar_is_admin() then raise exception 'NOT_ADMIN'; end if;
  with a as materialized (select distinct visitor_id, (started_at at time zone zone)::date as d from public.analytics_visits where not excluded),
  f as (select visitor_id, min(d) as d0 from a group by visitor_id),
  c as (select date_trunc('week', f.d0)::date as wk, (date_trunc('week', a.d)::date - date_trunc('week', f.d0)::date) / 7 as k, count(distinct a.visitor_id) as n
        from a join f using (visitor_id) where f.d0 >= date_trunc('week', today)::date - 49 group by 1, 2)
  select json_build_object(
    'dau', (select count(distinct visitor_id) from a where d = today),
    'wau', (select count(distinct visitor_id) from a where d > today - 7),
    'mau', (select count(distinct visitor_id) from a where d > today - 30),
    'all', (select count(*) from f),
    'returned', (select count(*) from (select visitor_id from a group by 1 having count(*) > 1) r),
    'active', (select json_agg(json_build_array(g::date, (select count(distinct visitor_id) from a where d = g::date),
        (select count(distinct visitor_id) from a where d > g::date - 7 and d <= g::date), (select count(distinct visitor_id) from a where d > g::date - 30 and d <= g::date)) order by g)
      from generate_series(today - 59, today, interval '1 day') g),
    'cohorts', (select coalesce(json_agg(json_build_object('week', wk, 'cells', cells) order by wk desc), '[]') from (
        select w.wk, (select json_agg(coalesce(c.n, 0) order by g.k) from generate_series(0, (date_trunc('week', today)::date - w.wk) / 7) g(k) left join c on c.wk = w.wk and c.k = g.k) as cells
        from (select distinct wk from c) w) q)
  ) into result;
  return result;
end $$;

-- What is happening right now.
create or replace function public.analytics_live() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  zone constant text := 'America/Chicago';
  day0 timestamptz := (now() at time zone zone)::date::timestamp at time zone zone;
  result json;
begin
  if not public.sumar_is_admin() then raise exception 'NOT_ADMIN'; end if;
  with r as materialized (select * from public.analytics_visits where last_at > now() - interval '30 minutes' and not excluded),
  a as (select * from r where last_at > now() - interval '5 minutes')
  select json_build_object(
    'active', (select count(distinct visitor_id) from a),
    'minutes', (select json_agg((select count(distinct visitor_id) from r where started_at < now() - make_interval(mins => m) and last_at >= now() - make_interval(mins => m + 1)) order by m desc) from generate_series(0, 29) m),
    'today', (select json_build_object('visitors', count(distinct visitor_id), 'visits', count(*), 'views', coalesce(sum(views), 0), 'goals', coalesce(sum(goals), 0)) from public.analytics_visits where started_at >= day0 and not excluded),
    'dims', (select coalesce(json_object_agg(dim, rows), '{}') from (select dim, json_agg(json_build_object('name', name, 'visits', c) order by c desc, name) as rows from (
        select d.dim, d.name, count(*) as c from a cross join lateral (values ('page', exit_page), ('source', case when source = '' then 'Direct or unknown' else source end), ('country', country), ('device', device)) d(dim, name)
        where d.name <> '' group by 1, 2) q group by dim) z),
    'feed', (select coalesce(json_agg(j), '[]') from (select json_build_object('at', e.created_at, 'e', e.event, 'p', e.page, 'd', e.detail, 'source', v.source, 'device', v.device, 'country', v.country, 'new', v.is_new) as j
        from public.analytics_events e join public.analytics_visits v on v.id = e.session_id
        where not v.excluded and e.event <> 'heartbeat' order by e.created_at desc, e.id desc limit 20) q)
  ) into result;
  return result;
end $$;

-- Totals from the volunteer app itself. Counts only, leaving out demo data and example.com test accounts.
create or replace function public.analytics_app() returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  zone constant text := 'America/Chicago';
  wk date := date_trunc('week', (now() at time zone zone))::date;
  result json;
begin
  if not public.sumar_is_admin() then raise exception 'NOT_ADMIN'; end if;
  if to_regclass('public.docs') is null or to_regclass('public.sumar_audit') is null then return null; end if;
  with u as (select created_at, last_sign_in_at from auth.users where coalesce(email, '') not like '%@example.com')
  select json_build_object(
    'accounts', (select count(*) from u), 'new30', (select count(*) from u where created_at > now() - interval '30 days'),
    'active7', (select count(*) from u where last_sign_in_at > now() - interval '7 days'),
    'active30', (select count(*) from u where last_sign_in_at > now() - interval '30 days'),
    'signups', (select json_agg(json_build_array(g::date, (select count(*) from u where date_trunc('week', created_at at time zone zone)::date = g::date)) order by g)
      from generate_series(wk - 77, wk, interval '7 days') g),
    'listings', (select count(*) from public.docs where parent = 'listings'),
    'nonprofits', (select count(*) from public.docs where parent = 'orgs' and coalesce(data->>'isDemo', 'false') <> 'true'),
    'shifts', (select count(*) from public.docs where parent = 'opps' and data->>'status' = 'published' and coalesce(data->>'isDemo', 'false') <> 'true'),
    'hours', (select coalesce(sum(hours), 0) from public.sumar_audit where decision = 'approved'),
    'categories', (select coalesce(json_agg(json_build_object('name', name, 'visits', c) order by c desc, name), '[]') from (
      select coalesce(nullif(data->>'category', ''), 'Other') as name, count(*) as c from public.docs where parent = 'listings' group by 1) q)
  ) into result;
  return result;
end $$;

-- Leave a browser (yours, a tester's) out of the numbers, or put it back. Deletes nothing.
create or replace function public.analytics_exclude(p_visitor text, p_on boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.sumar_is_admin() then raise exception 'NOT_ADMIN'; end if;
  update public.analytics_visits set excluded = p_on where visitor_id = p_visitor and excluded <> p_on;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.analytics_report(date, date, text, jsonb), public.analytics_retention(), public.analytics_live(),
  public.analytics_app(), public.analytics_exclude(text, boolean) from public, anon;
grant execute on function public.analytics_report(date, date, text, jsonb), public.analytics_retention(), public.analytics_live(),
  public.analytics_app(), public.analytics_exclude(text, boolean) to authenticated;

-- Replaced by the functions above.
drop trigger if exists analytics_limit on public.analytics_events;
drop function if exists public.analytics_limit();
drop function if exists public.analytics_summary(int);
drop function if exists public.analytics_kpis(timestamptz, timestamptz);
notify pgrst, 'reload schema';
