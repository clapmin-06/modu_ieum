-- Wheelchair passability on survey nodes (entrances, doors, landings...). NULL = unknown, never "fine".
-- Safe to run more than once. Existing table grants and RLS policies cover the new column.
ALTER TABLE public.moduieum_survey_nodes ADD COLUMN IF NOT EXISTS wheelchair_passable boolean;
