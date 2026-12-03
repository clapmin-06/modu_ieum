-- Survey dates, memos and photos attached directly to sites, nodes and edges.
-- Safe to run more than once (idempotent), including after an earlier partial version of this file.
--
--   * observed_at on nodes/edges: when the facts were checked on site (user entered). With the automatic
--     created_at (request time) and reviewed_at (approval time) it shows how old a record is. NULL = unknown.
--   * note: free-text memo on nodes and edges (sites already have description).
--   * photos hang off exactly ONE of: site, node, edge (or a legacy observation).
--   * a PRIVATE Storage bucket. No Storage policies are created on purpose: anon/authenticated get no
--     access; only the service key (admin tools) can read/write. Reviewers see photos through
--     short-lived signed URLs.
BEGIN;

ALTER TABLE public.moduieum_survey_nodes ADD COLUMN IF NOT EXISTS observed_at timestamptz;
ALTER TABLE public.moduieum_survey_edges ADD COLUMN IF NOT EXISTS observed_at timestamptz;

ALTER TABLE public.moduieum_survey_nodes ADD COLUMN IF NOT EXISTS note text CHECK (char_length(note) <= 500);
ALTER TABLE public.moduieum_survey_edges ADD COLUMN IF NOT EXISTS note text CHECK (char_length(note) <= 500);

ALTER TABLE public.moduieum_survey_photos
    ADD COLUMN IF NOT EXISTS byte_size integer CHECK (byte_size > 0),
    ADD COLUMN IF NOT EXISTS sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    ADD COLUMN IF NOT EXISTS site_id bigint REFERENCES public.moduieum_survey_sites ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS node_id bigint REFERENCES public.moduieum_survey_nodes ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS edge_id bigint REFERENCES public.moduieum_survey_edges ON DELETE CASCADE;
ALTER TABLE public.moduieum_survey_photos ALTER COLUMN observation_id DROP NOT NULL;

ALTER TABLE public.moduieum_survey_photos DROP CONSTRAINT IF EXISTS moduieum_survey_photos_one_target;
ALTER TABLE public.moduieum_survey_photos ADD CONSTRAINT moduieum_survey_photos_one_target
    CHECK (num_nonnulls(observation_id, site_id, node_id, edge_id) = 1);

-- The same picture cannot be attached twice to the same target.
DROP INDEX IF EXISTS public.moduieum_survey_photos_dedupe_idx;
CREATE UNIQUE INDEX IF NOT EXISTS moduieum_survey_photos_dedupe_idx ON public.moduieum_survey_photos
    (sha256, COALESCE(observation_id, 0), COALESCE(site_id, 0), COALESCE(node_id, 0), COALESCE(edge_id, 0));
CREATE INDEX IF NOT EXISTS moduieum_survey_photos_site_idx ON public.moduieum_survey_photos (site_id);
CREATE INDEX IF NOT EXISTS moduieum_survey_photos_node_idx ON public.moduieum_survey_photos (node_id);
CREATE INDEX IF NOT EXISTS moduieum_survey_photos_edge_idx ON public.moduieum_survey_photos (edge_id);

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('survey-photos', 'survey-photos', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;

COMMIT;
