begin;

create table if not exists public.darshan_library (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  image_url text,
  alt_text text not null default 'Shree Hit Harivansh Mahaprabhu',
  enabled boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.session_darshan_state (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  is_active boolean not null default false,
  darshan_id uuid references public.darshan_library(id) on delete set null,
  rotation_index integer not null default -1,
  entered_by uuid references auth.users(id) on delete set null,
  entered_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists darshan_library_enabled_order_idx
  on public.darshan_library(enabled, sort_order, created_at);

alter table public.darshan_library enable row level security;
alter table public.session_darshan_state enable row level security;

drop policy if exists "Accepted members can view Darshan library" on public.darshan_library;
create policy "Accepted members can view Darshan library"
  on public.darshan_library
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.sessions s
      where private.is_accepted_member(s.id)
    )
  );

drop policy if exists "Session managers can manage Darshan library" on public.darshan_library;
create policy "Session managers can manage Darshan library"
  on public.darshan_library
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.session_members sm
      where sm.user_id = (select auth.uid())
        and sm.status = 'accepted'
        and sm.role in ('organizer', 'in_charge', 'admin')
    )
  )
  with check (
    exists (
      select 1
      from public.session_members sm
      where sm.user_id = (select auth.uid())
        and sm.status = 'accepted'
        and sm.role in ('organizer', 'in_charge', 'admin')
    )
  );

drop policy if exists "Accepted members can view session Darshan state" on public.session_darshan_state;
create policy "Accepted members can view session Darshan state"
  on public.session_darshan_state
  for select
  to authenticated
  using (
    private.is_accepted_member(session_id)
  );

create or replace function public.enter_session_darshan(p_session_id uuid)
returns public.session_darshan_state
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_state public.session_darshan_state;
  v_count integer;
  v_next_index integer;
  v_darshan_id uuid;
begin
  if v_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not private.is_accepted_member(p_session_id) then
    raise exception 'Not an accepted session member';
  end if;

  select *
    into v_state
    from public.session_darshan_state
   where session_id = p_session_id
   for update;

  if found and v_state.is_active then
    return v_state;
  end if;

  select count(*)
    into v_count
    from public.darshan_library
   where enabled = true;

  if v_count = 0 then
    raise exception 'No enabled Darshan is available';
  end if;

  v_next_index := coalesce(v_state.rotation_index, -1) + 1;
  if v_next_index >= v_count then
    v_next_index := 0;
  end if;

  select id
    into v_darshan_id
    from public.darshan_library
   where enabled = true
   order by sort_order asc, created_at asc, id asc
   offset v_next_index
   limit 1;

  insert into public.session_darshan_state (
    session_id,
    is_active,
    darshan_id,
    rotation_index,
    entered_by,
    entered_at,
    updated_at
  )
  values (
    p_session_id,
    true,
    v_darshan_id,
    v_next_index,
    v_user_id,
    now(),
    now()
  )
  on conflict (session_id)
  do update set
    is_active = true,
    darshan_id = excluded.darshan_id,
    rotation_index = excluded.rotation_index,
    entered_by = excluded.entered_by,
    entered_at = excluded.entered_at,
    updated_at = now()
  returning * into v_state;

  return v_state;
end;
$$;

create or replace function public.exit_session_darshan(p_session_id uuid)
returns public.session_darshan_state
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_state public.session_darshan_state;
begin
  if v_user_id is null then
    raise exception 'Unauthorized';
  end if;

  if not private.is_accepted_member(p_session_id) then
    raise exception 'Not an accepted session member';
  end if;

  update public.session_darshan_state
     set is_active = false,
         updated_at = now()
   where session_id = p_session_id
  returning * into v_state;

  return v_state;
end;
$$;

revoke execute on function public.enter_session_darshan(uuid) from public, anon;
grant execute on function public.enter_session_darshan(uuid) to authenticated;

revoke execute on function public.exit_session_darshan(uuid) from public, anon;
grant execute on function public.exit_session_darshan(uuid) to authenticated;

alter publication supabase_realtime add table public.session_darshan_state;

commit;