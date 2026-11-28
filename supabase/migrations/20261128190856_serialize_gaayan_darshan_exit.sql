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
  if v_user_id is null then raise exception 'Unauthorized'; end if;
  if not private.is_accepted_member(p_session_id) then
    raise exception 'Not an accepted session member';
  end if;

  perform 1 from public.sessions where id = p_session_id for update;
  if not found then raise exception 'Session not found'; end if;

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

revoke execute on function public.exit_session_darshan(uuid) from public, anon;
grant execute on function public.exit_session_darshan(uuid) to authenticated;