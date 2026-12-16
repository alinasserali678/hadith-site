-- =============================================================================
--  مِحراب الحديث — مخطط قاعدة البيانات (Supabase / PostgreSQL)
--
--  طريقة التشغيل:
--    افتح لوحة مشروعك في Supabase ← SQL Editor ← New query
--    الصق هذا الملف كاملًا ← Run
--    يجب أن تظهر رسالة: Success. No rows returned
--
--  يمكن تشغيل الملف أكثر من مرة بأمان (لن يُنشئ جداول مكررة).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) الملفات الشخصية: اسم يظهر في لوحة المتصدرين فقط
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 40),
  created_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated
  using (true);                     -- الأسماء عامة لأنها تظهر في المتصدرين

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
  for insert to authenticated
  with check (auth.uid() = id);

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- إنشاء الملف الشخصي تلقائيًا عند أول تسجيل دخول بالبريد
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(
      coalesce(
        nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
        nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
        'مستخدم'
      ),
      40
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- إن كان هناك مستخدمون أُنشئوا قبل تشغيل هذا الملف، أنشئ لهم ملفات شخصية
insert into public.profiles (id, display_name)
select u.id,
       left(coalesce(
         nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
         nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
         'مستخدم'
       ), 40)
from auth.users u
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 2) السجل اليومي: صف واحد لكل مستخدم في كل يوم
-- -----------------------------------------------------------------------------
create table if not exists public.daily_logs (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  log_date       date not null,
  hadiths_read   int  not null default 0 check (hadiths_read between 0 and 500),
  quran_pages    int  not null default 0 check (quran_pages between 0 and 200),
  morning_adhkar boolean not null default false,
  evening_adhkar boolean not null default false,
  updated_at     timestamptz not null default now(),
  primary key (user_id, log_date)
);

create index if not exists daily_logs_date_idx on public.daily_logs (log_date);

alter table public.daily_logs enable row level security;

-- كل مستخدم يرى سطره ويعدّله فقط. لا أحد يقرأ تفاصيل أيام الآخرين.
drop policy if exists logs_read_own on public.daily_logs;
create policy logs_read_own on public.daily_logs
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists logs_insert_own on public.daily_logs;
create policy logs_insert_own on public.daily_logs
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists logs_update_own on public.daily_logs;
create policy logs_update_own on public.daily_logs
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists logs_delete_own on public.daily_logs;
create policy logs_delete_own on public.daily_logs
  for delete to authenticated
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 3) دوال التواريخ
--    التوقيت المستخدم لحساب «اليوم» و«الأسبوع» هو توقيت القاهرة.
--    لتغييره: بدّل Africa/Cairo أدناه، ثم شغّل هذا الملف مرة أخرى.
-- -----------------------------------------------------------------------------
create or replace function public.site_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'Africa/Cairo')::date;
$$;

-- بداية الأسبوع يوم السبت (السبت = 0 … الجمعة = 6)
create or replace function public.week_start(d date)
returns date
language sql
immutable
as $$
  select (date_trunc('week', (d + 2)::timestamp))::date - 2;
$$;

-- -----------------------------------------------------------------------------
-- 4) لوحة المتصدرين
--    هذا الجدول المنظور (view) يجمع نقاط كل مستخدم لكل فترة، ويعرض
--    المجاميع فقط: النقاط وعدد الأحاديث والصفحات والأذكار. لا يكشف
--    تفاصيل الأيام الفردية لأي مستخدم آخر.
--
--    تعريف النقاط: كل حديث = 10، كل صفحة قرآن = 10،
--                  أذكار الصباح (يوم) = 15، أذكار المساء (يوم) = 15.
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

-- -----------------------------------------------------------------------------
-- 4ب) تقدّم الختمات: صفحات الختمة الحالية وعدّادات الأيام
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

-- -----------------------------------------------------------------------------
-- 5) الصلاحيات
--    القراءة والكتابة للزوار المسجّلين فقط، ولوحة المتصدرين للقراءة فقط.
-- -----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select, insert, update          on public.profiles   to authenticated;
grant select, insert, update, delete  on public.daily_logs to authenticated;
grant select                          on public.leaderboard to authenticated;

revoke all on public.leaderboard from anon;

-- تمّ. الموقع الآن جاهز لاستقبال الحسابات.
