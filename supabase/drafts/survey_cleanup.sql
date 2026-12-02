-- CLEANUP: removes only the new moduieum_survey_* tables (and their policies/sequences with them).
-- Use it if a failed run left a partial set of tables. Existing moduieum_* map tables are not touched.
-- Safe to run when none of the tables exist.
DROP TABLE IF EXISTS
    public.moduieum_survey_reviews,
    public.moduieum_survey_photos,
    public.moduieum_survey_observations,
    public.moduieum_survey_elevators,
    public.moduieum_survey_edges,
    public.moduieum_survey_nodes,
    public.moduieum_survey_sites
CASCADE;
