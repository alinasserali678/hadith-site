-- =============================================================================
--  التوسعة: «الأعلى قراءة اليوم» + عدّادات الختمات
--  شغّل هذا الملف مرة واحدة في Supabase ← SQL Editor ← Run
--  آمن للتشغيل أكثر من مرة.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) لوحة المتصدرين: إضافة فترة «اليوم» (بتوقيت القاهرة) إلى نفس العرض
-- -----------------------------------------------------------------------------
create or replace view public.leaderboard as
with today as (
  select public.site_today() as d
),
scored as (
  select
    l.user_id,
    l.log_date,
    (l.hadiths_read * 10
      + l.quran_pages * 10
      + case when l.morning_adhkar then 15 else 0 end
      + case when l.evening_adhkar then 15 else 0 end)::int as points,
    l.hadiths_read,
    l.quran_pages,
    (case when l.morning_adhkar then 1 else 0 end) as morning_day,
    (case when l.evening_adhkar then 1 else 0 end) as evening_day
  from public.daily_logs l
),
periods as (
  select 'day'::text as period, s.*
  from scored s, today t
  where s.log_date = t.d

  union all
  select 'week'::text as period, s.*
  from scored s, today t
  where s.log_date >= public.week_start(t.d) and s.log_date <= t.d

  union all
  select 'month'::text as period, s.*
  from scored s, today t
  where s.log_date >= date_trunc('month', t.d)::date and s.log_date <= t.d

  union all
  select 'year'::text as period, s.*
  from scored s, today t
  where s.log_date >= date_trunc('year', t.d)::date and s.log_date <= t.d
),
totals as (
  select
    p.period,
    p.user_id,
    sum(p.points)::int         as points,
    sum(p.hadiths_read)::int   as hadiths,
    sum(p.quran_pages)::int    as pages,
    sum(p.morning_day)::int    as morning_days,
    sum(p.evening_day)::int    as evening_days,
    count(*)::int              as active_days
  from periods p
  group by p.period, p.user_id
)
select
  t.period,
  t.user_id,
  pr.display_name,
  t.points,
  t.hadiths,
  t.pages,
  t.morning_days,
  t.evening_days,
  t.active_days,
  rank() over (partition by t.period order by t.points desc) as "rank"
from totals t
join public.profiles pr on pr.id = t.user_id
where t.points > 0;

grant select on public.leaderboard to authenticated;
revoke all on public.leaderboard from anon;

-- -----------------------------------------------------------------------------
-- 2) تقدّم الختمات: صفحة واحدة لكل صف لكل مستخدم
--    pages = صفحات الختمة الحالية، وعند اكتمال ٦٠٤ صفحات تُزاد khatmas وتُصفَّر.
-- -----------------------------------------------------------------------------
create table if not exists public.reading_progress (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  pages       int[] not null default '{}',
  khatmas     int   not null default 0 check (khatmas between 0 and 100000),
  wird_days   int   not null default 0 check (wird_days between 0 and 100000),
  adhkar_days int   not null default 0 check (adhkar_days between 0 and 100000),
  last_wird   date,
  last_adhkar date,
  updated_at  timestamptz not null default now()
);

alter table public.reading_progress enable row level security;

drop policy if exists progress_read_own on public.reading_progress;
create policy progress_read_own on public.reading_progress
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists progress_insert_own on public.reading_progress;
create policy progress_insert_own on public.reading_progress
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists progress_update_own on public.reading_progress;
create policy progress_update_own on public.reading_progress
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.reading_progress to authenticated;

-- تمّ.
