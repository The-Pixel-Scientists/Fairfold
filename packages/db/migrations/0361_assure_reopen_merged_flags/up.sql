-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0361: undoing a merge reopens the duplicate flags the merge
-- closed. A merge closes every open flag naming the loser with the reason
-- 'merged' (0125), and the merge record now keeps which flags it closed. A
-- flag closed that way, and only that way, may go back to open, with no
-- reason, member or time, when the merge is undone; any other dismissal is
-- still made once and kept. The server records who reopened it as the
-- flag's updated_by and writes the audit event.

CREATE OR REPLACE FUNCTION assure.check_duplicate_flag()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.dismissed_at := CASE WHEN NEW.dismissed_by IS NOT NULL THEN pg_catalog.now() END;
    RETURN NEW;
  END IF;
  IF (NEW.party_id, NEW.other_party_id, NEW.signal, NEW.created_by)
     IS DISTINCT FROM (OLD.party_id, OLD.other_party_id, OLD.signal, OLD.created_by) THEN
    RAISE EXCEPTION 'A duplicate flag keeps its parties, signal and author.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  -- An undone merge reopens the flags it closed.
  IF OLD.dismiss_reason = 'merged' AND NEW.dismiss_reason IS NULL AND NEW.dismissed_by IS NULL THEN
    NEW.dismissed_at := NULL;
    RETURN NEW;
  END IF;
  IF OLD.dismissed_by IS NOT NULL
     AND (NEW.dismiss_reason, NEW.dismissed_by, NEW.updated_by)
         IS DISTINCT FROM (OLD.dismiss_reason, OLD.dismissed_by, OLD.updated_by) THEN
    RAISE EXCEPTION 'A duplicate flag is dismissed once.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.dismissed_at := CASE
    WHEN NEW.dismissed_by IS NULL THEN NULL
    WHEN OLD.dismissed_by IS NULL THEN pg_catalog.now()
    ELSE OLD.dismissed_at
  END;
  RETURN NEW;
END
$function$;
