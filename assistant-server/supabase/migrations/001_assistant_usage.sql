-- عدّاد استخدام المساعد الذكي لكل تثبيت وفي اليوم (بدون حفظ أي سؤال أو جواب).
create table if not exists public.assistant_usage (
  install text not null,
  day date not null default (now() at time zone 'utc')::date,
  count integer not null default 0,
  primary key (install, day)
);
alter table public.assistant_usage enable row level security;
-- لا سياسات: لا أحد يقرأ أو يكتب الجدول إلا دالة الخادم بمفتاح الخدمة.

create or replace function public.assistant_take(p_install text, p_limit integer, p_global integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'utc')::date;
  used integer;
  total integer;
begin
  select coalesce(sum(count), 0) into total from assistant_usage where day = today;
  if total >= p_global then return -1; end if;
  insert into assistant_usage (install, day, count) values (p_install, today, 1)
  on conflict (install, day) do update set count = assistant_usage.count + 1
  returning count into used;
  if used > p_limit then
    update assistant_usage set count = count - 1 where install = p_install and day = today;
    return -1;
  end if;
  return p_limit - used;
end;
$$;
revoke all on function public.assistant_take(text, integer, integer) from public, anon, authenticated;
grant execute on function public.assistant_take(text, integer, integer) to service_role;
