-- DRY RUN: identical to migrations/20261202120000_moduieum_survey.sql but ends with ROLLBACK.
-- If this runs without errors, nothing was created. Then run the real migration.

-- Survey / user-report tables for the admin review flow.
-- Field-survey / user-report data for ModuIeum. Pilot: Yonsei Business School building (경영관).
--
-- Separation rules
--   1. Nothing here writes to or references the OSM-derived moduieum_walk_* tables by foreign key.
--      Those tables use OSM ids (positive bigint) and the importer promises "re-run adds 0 rows".
--      Survey rows get their own identity ids. An optional osm_node_id column is a plain anchor, not a FK.
--   2. Survey data is not OSM data. Each row carries its own source_type and evidence_level, mirroring
--      the app's EvidenceSource (accessibility-evidence.ts), so it is never mixed into ODbL attribution.
--   3. Only 'verified' rows are readable by anon. unverified/rejected rows and photos are service_role only.
--   4. Reuses moduieum_verification_statuses (unverified / verified / rejected) for the approval workflow.
--
-- Run supabase/drafts/survey_dry_run.sql first: it executes the same statements and rolls everything back.

BEGIN;

-- A surveyed place (one building, or one through-route group).
CREATE TABLE public.moduieum_survey_sites (
    site_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    building_id bigint REFERENCES public.moduieum_buildings,   -- optional link to the OSM building row
    description text,
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_by text,
    reviewed_at timestamptz,
    CHECK (verification_status <> 'verified' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);

-- Points inside or at the edge of a site: entrances, corridor joints, doors, elevator cars/landings.
CREATE TABLE public.moduieum_survey_nodes (
    node_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    site_id bigint NOT NULL REFERENCES public.moduieum_survey_sites ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('entrance','junction','door','elevator_landing','stairs_end','ramp_end')),
    name text,
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    -- OSM semantics: '-1', '0', '1', '1;2'. The OSM data uses `layer`, the routing code reads `level`;
    -- this column is the single survey source of truth for floor.
    level text NOT NULL,
    osm_node_id bigint CHECK (osm_node_id > 0),                 -- outdoor anchor, NOT a foreign key
    opening_hours text,                                         -- OSM syntax, e.g. 'Mo-Fr 07:00-22:00'
    access_policy text NOT NULL DEFAULT 'unknown'
        CHECK (access_policy IN ('public','customers','permit_required','staff_only','closed','unknown')),
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_by text,
    reviewed_at timestamptz,
    UNIQUE (site_id, node_id),                                  -- target of the composite FKs below
    CHECK (verification_status <> 'verified' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);

-- Walkable segments. Both endpoints must belong to the same site (composite FK).
CREATE TABLE public.moduieum_survey_edges (
    edge_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    site_id bigint NOT NULL REFERENCES public.moduieum_survey_sites ON DELETE CASCADE,
    from_node_id bigint NOT NULL,
    to_node_id bigint NOT NULL,
    kind text NOT NULL CHECK (kind IN ('corridor','door','elevator','ramp','steps','connector')),
    distance_m double precision NOT NULL CHECK (distance_m > 0 AND distance_m < 'Infinity'::float8),
    -- Measured/recorded attributes. NULL means unknown, never "fine".
    wheelchair_passable boolean,
    width_m numeric CHECK (width_m > 0),
    threshold_height_m numeric CHECK (threshold_height_m >= 0),
    slope_percent numeric,
    step_count integer CHECK (step_count >= 0),
    surface text,
    geometry jsonb,                                             -- optional [[lon,lat],...] for drawing
    one_way boolean NOT NULL DEFAULT false,                     -- true: from -> to only
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_by text,
    reviewed_at timestamptz,
    FOREIGN KEY (site_id, from_node_id) REFERENCES public.moduieum_survey_nodes (site_id, node_id),
    FOREIGN KEY (site_id, to_node_id) REFERENCES public.moduieum_survey_nodes (site_id, node_id),
    CHECK (from_node_id <> to_node_id),
    CHECK (verification_status <> 'verified' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX moduieum_survey_edges_from_idx ON public.moduieum_survey_edges (from_node_id);
CREATE INDEX moduieum_survey_edges_to_idx ON public.moduieum_survey_edges (to_node_id);

-- Elevator details; one row per elevator edge.
CREATE TABLE public.moduieum_survey_elevators (
    edge_id bigint PRIMARY KEY REFERENCES public.moduieum_survey_edges ON DELETE CASCADE,
    levels_served text[] NOT NULL CHECK (cardinality(levels_served) >= 2),
    car_width_m numeric CHECK (car_width_m > 0),
    car_depth_m numeric CHECK (car_depth_m > 0),
    door_width_m numeric CHECK (door_width_m > 0),
    operational_status text NOT NULL DEFAULT 'unknown'
        CHECK (operational_status IN ('operational','out_of_service','restricted_hours','unknown')),
    operating_hours text,
    braille_buttons boolean,
    voice_announcement boolean,
    requires_permit boolean
);

-- Every claim is an observation: who saw what, when, how sure. Edge/node columns above are the
-- current approved summary; observations are the audit trail that justifies them.
CREATE TABLE public.moduieum_survey_observations (
    observation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    site_id bigint NOT NULL REFERENCES public.moduieum_survey_sites ON DELETE CASCADE,
    target_type text NOT NULL CHECK (target_type IN ('site','node','edge')),
    target_id bigint NOT NULL,
    attribute text NOT NULL,                                    -- e.g. 'kerb','width','elevator_operation','opening_hours'
    value text NOT NULL,
    unit text,
    observed_at timestamptz NOT NULL,
    observed_by text NOT NULL,                                  -- MVP: developer label, not a user account
    source_type text NOT NULL CHECK (source_type IN ('field','user_report')),
    evidence_level text NOT NULL CHECK (evidence_level IN ('measured','recorded','estimated','inferred')),
    method text NOT NULL,                                       -- e.g. 'tape_measure','visual','photo'
    note text,
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_by text,
    reviewed_at timestamptz,
    -- a user report can never be labelled as an on-site measurement
    CHECK (source_type <> 'user_report' OR evidence_level IN ('recorded','estimated','inferred')),
    CHECK (verification_status <> 'verified' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX moduieum_survey_observations_target_idx
    ON public.moduieum_survey_observations (target_type, target_id);

-- Photos: private. Only metadata is stored here; files live in a private Storage bucket.
CREATE TABLE public.moduieum_survey_photos (
    photo_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    observation_id bigint NOT NULL REFERENCES public.moduieum_survey_observations ON DELETE CASCADE,
    storage_path text NOT NULL,
    taken_at timestamptz,
    location_stripped boolean NOT NULL DEFAULT false,           -- EXIF GPS removed before upload
    faces_or_plates_checked boolean NOT NULL DEFAULT false,     -- reviewer confirmed nothing identifying
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Review log (append-only audit of approve/reject decisions).
CREATE TABLE public.moduieum_survey_reviews (
    review_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    target_table text NOT NULL CHECK (target_table IN ('sites','nodes','edges','observations')),
    target_id bigint NOT NULL,
    decision text NOT NULL CHECK (decision IN ('verified','rejected','revoked')),
    reviewer text NOT NULL,
    reason text,
    decided_at timestamptz NOT NULL DEFAULT now()
);

DO $permissions$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'moduieum_survey_sites','moduieum_survey_nodes','moduieum_survey_edges','moduieum_survey_elevators',
        'moduieum_survey_observations','moduieum_survey_photos','moduieum_survey_reviews'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', table_name);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO service_role', table_name);
    END LOOP;
END
$permissions$;

-- Public read: approved rows only. Photos and the review log stay service_role only.
GRANT SELECT ON public.moduieum_survey_sites, public.moduieum_survey_nodes, public.moduieum_survey_edges,
    public.moduieum_survey_elevators, public.moduieum_survey_observations TO anon, authenticated;

CREATE POLICY survey_read_verified ON public.moduieum_survey_sites
    FOR SELECT TO anon, authenticated USING (verification_status = 'verified');
CREATE POLICY survey_read_verified ON public.moduieum_survey_nodes
    FOR SELECT TO anon, authenticated USING (verification_status = 'verified');
CREATE POLICY survey_read_verified ON public.moduieum_survey_edges
    FOR SELECT TO anon, authenticated USING (verification_status = 'verified');
CREATE POLICY survey_read_verified ON public.moduieum_survey_observations
    FOR SELECT TO anon, authenticated USING (verification_status = 'verified');
CREATE POLICY survey_read_verified_elevator ON public.moduieum_survey_elevators
    FOR SELECT TO anon, authenticated USING (EXISTS (
        SELECT 1 FROM public.moduieum_survey_edges e
        WHERE e.edge_id = moduieum_survey_elevators.edge_id AND e.verification_status = 'verified'));

REVOKE ALL ON SEQUENCE
    public.moduieum_survey_sites_site_id_seq, public.moduieum_survey_nodes_node_id_seq,
    public.moduieum_survey_edges_edge_id_seq, public.moduieum_survey_observations_observation_id_seq,
    public.moduieum_survey_photos_photo_id_seq, public.moduieum_survey_reviews_review_id_seq
    FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE
    public.moduieum_survey_sites_site_id_seq, public.moduieum_survey_nodes_node_id_seq,
    public.moduieum_survey_edges_edge_id_seq, public.moduieum_survey_observations_observation_id_seq,
    public.moduieum_survey_photos_photo_id_seq, public.moduieum_survey_reviews_review_id_seq
    TO service_role;

ROLLBACK;
