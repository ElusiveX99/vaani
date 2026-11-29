-- Site-wide private Broadcast delivery for session lifecycle, invitations,
-- and profile changes. Applied in production as 20261129073934.

begin;

create or replace function private.broadcast_session_lifecycle_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_session_id uuid;
  event_payload jsonb;
  member_user_id uuid;
begin
  if tg_op = 'DELETE' then
    target_session_id := old.id;
    event_payload := jsonb_build_object(
      'schema', 'public',
      'table', 'sessions',
      'operation', tg_op,
      'record', '{}'::jsonb,
      'old_record', to_jsonb(old)
    );
  else
    target_session_id := new.id;
    event_payload := jsonb_build_object(
      'schema', 'public',
      'table', 'sessions',
      'operation', tg_op,
      'record', to_jsonb(new),
      'old_record', to_jsonb(old)
    );
  end if;

  perform realtime.send(
    event_payload,
    tg_op,
    'conference-realtime:' || target_session_id::text,
    true
  );

  perform realtime.send(
    event_payload,
    tg_op,
    'session-page-updates-' || target_session_id::text,
    true
  );

  for member_user_id in
    select sm.user_id
    from public.session_members sm
    where sm.session_id = target_session_id
      and sm.status = 'accepted'
  loop
    perform realtime.send(
      event_payload,
      tg_op,
      'user-gathering-updates-' || member_user_id::text,
      true
    );
  end loop;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists sessions_broadcast_lifecycle_update on public.sessions;
create trigger sessions_broadcast_lifecycle_update
after update on public.sessions
for each row
execute function private.broadcast_session_lifecycle_change();

drop trigger if exists sessions_broadcast_lifecycle_delete on public.sessions;
create trigger sessions_broadcast_lifecycle_delete
before delete on public.sessions
for each row
execute function private.broadcast_session_lifecycle_change();


create or replace function private.broadcast_session_invite_link_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_session_id uuid;
  event_payload jsonb;
begin
  if tg_op = 'DELETE' then
    target_session_id := old.session_id;
  else
    target_session_id := new.session_id;
  end if;

  event_payload := jsonb_build_object(
    'schema', 'public',
    'table', 'session_invite_links',
    'operation', tg_op,
    'record', case when tg_op = 'DELETE'
      then '{}'::jsonb
      else jsonb_build_object('session_id', target_session_id)
    end,
    'old_record', case when tg_op = 'INSERT'
      then '{}'::jsonb
      else jsonb_build_object('session_id', target_session_id)
    end
  );

  perform realtime.send(
    event_payload,
    tg_op,
    'session-page-updates-' || target_session_id::text,
    true
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists session_invite_links_broadcast_changes on public.session_invite_links;
create trigger session_invite_links_broadcast_changes
after insert or update or delete on public.session_invite_links
for each row
execute function private.broadcast_session_invite_link_change();


create or replace function private.broadcast_profile_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_session_id uuid;
  event_payload jsonb;
begin
  perform realtime.send(
    jsonb_build_object(
      'schema', 'public',
      'table', 'profiles',
      'operation', 'UPDATE',
      'record', jsonb_build_object('user_id', new.id),
      'old_record', '{}'::jsonb
    ),
    'UPDATE',
    'user-gathering-updates-' || new.id::text,
    true
  );

  for target_session_id in
    select sm.session_id
    from public.session_members sm
    where sm.user_id = new.id
      and sm.status = 'accepted'
  loop
    event_payload := jsonb_build_object(
      'schema', 'public',
      'table', 'profiles',
      'operation', 'UPDATE',
      'record', jsonb_build_object(
        'session_id', target_session_id,
        'user_id', new.id
      ),
      'old_record', '{}'::jsonb
    );

    perform realtime.send(
      event_payload,
      'UPDATE',
      'conference-realtime:' || target_session_id::text,
      true
    );

    perform realtime.send(
      event_payload,
      'UPDATE',
      'session-page-updates-' || target_session_id::text,
      true
    );
  end loop;

  return new;
end;
$$;

drop trigger if exists profiles_broadcast_changes on public.profiles;
create trigger profiles_broadcast_changes
after update of display_name, avatar_url, avatar_path on public.profiles
for each row
execute function private.broadcast_profile_change();

commit;
