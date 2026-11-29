-- Restores the production-applied conference Broadcast migration to source control.
-- This migration is already applied in production as version 20261129054249.

CREATE OR REPLACE FUNCTION private.broadcast_conference_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_session_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_session_id := OLD.session_id;
  ELSE
    target_session_id := NEW.session_id;
  END IF;

  IF target_session_id IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM realtime.broadcast_changes(
    'conference-realtime:' || target_session_id::text,
    TG_OP,
    TG_OP,
    TG_TABLE_NAME,
    TG_TABLE_SCHEMA,
    NEW,
    OLD
  );

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS session_messages_broadcast_changes ON public.session_messages;
CREATE TRIGGER session_messages_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.session_messages
FOR EACH ROW EXECUTE FUNCTION private.broadcast_conference_row_change();

DROP TRIGGER IF EXISTS session_documents_broadcast_changes ON public.session_documents;
CREATE TRIGGER session_documents_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.session_documents
FOR EACH ROW EXECUTE FUNCTION private.broadcast_conference_row_change();

DROP TRIGGER IF EXISTS session_reader_state_broadcast_changes ON public.session_reader_state;
CREATE TRIGGER session_reader_state_broadcast_changes
AFTER INSERT OR UPDATE OR DELETE ON public.session_reader_state
FOR EACH ROW EXECUTE FUNCTION private.broadcast_conference_row_change();
