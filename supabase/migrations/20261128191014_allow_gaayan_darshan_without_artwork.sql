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
  if v_user_id is null then raise exception 'Unauthorized'; end if;
  if not private.is_accepted_member(p_session_id) then
    raise exception 'Not an accepted session member';
  end if;

  perform 1 from public.sessions where id = p_session_id for update;
  if not found then raise exception 'Session not found'; end if;

  if not private.is_accepted_member(p_session_id) then
    raise exception 'Not an accepted session member';
  end if;

  select * into v_state
    from public.session_darshan_state
   where session_id = p_session_id
   for update;

  if found and v_state.is_active then return v_state; end if;

  select count(*) into v_count
    from public.darshan_library where enabled = true;

  if v_count = 0 then
    -- Keep the shared Darshan transition usable before the artwork library is populated.
    v_next_index := -1;
    v_darshan_id := null;
  else
    v_next_index := coalesce(v_state.rotation_index, -1) + 1;
    if v_next_index >= v_count then v_next_index := 0; end if;

    select id into v_darshan_id
      from public.darshan_library
     where enabled = true
     order by sort_order asc, created_at asc, id asc
     offset v_next_index limit 1;
  end if;

  insert into public.session_darshan_state (
    session_id, is_active, darshan_id, rotation_index,
    entered_by, entered_at, updated_at
  ) values (
    p_session_id, true, v_darshan_id, v_next_index,
    v_user_id, now(), now()
  )
  on conflict (session_id) do update set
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

revoke execute on function public.enter_session_darshan(uuid) from public, anon;
grant execute on function public.enter_session_darshan(uuid) to authenticated;