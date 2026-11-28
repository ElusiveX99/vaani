create index if not exists darshan_library_created_by_idx
  on public.darshan_library(created_by)
  where created_by is not null;

create index if not exists session_darshan_state_darshan_id_idx
  on public.session_darshan_state(darshan_id)
  where darshan_id is not null;

create index if not exists session_darshan_state_entered_by_idx
  on public.session_darshan_state(entered_by)
  where entered_by is not null;