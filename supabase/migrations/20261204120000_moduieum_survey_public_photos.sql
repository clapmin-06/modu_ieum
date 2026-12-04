-- Public read of survey photos. Safe to run more than once.
-- A photo is public only when ALL hold: a reviewer confirmed it shows no faces or licence plates,
-- its location metadata was removed, and the site, node or edge it belongs to is approved.
-- The bucket stays private: visitors can only get short-lived signed links for such photos.
BEGIN;

GRANT SELECT ON public.moduieum_survey_photos TO anon, authenticated;

DROP POLICY IF EXISTS survey_read_published_photo ON public.moduieum_survey_photos;
CREATE POLICY survey_read_published_photo ON public.moduieum_survey_photos
    FOR SELECT TO anon, authenticated USING (
        faces_or_plates_checked AND location_stripped AND (
            EXISTS (SELECT 1 FROM public.moduieum_survey_sites s
                    WHERE s.site_id = moduieum_survey_photos.site_id AND s.verification_status = 'verified')
         OR EXISTS (SELECT 1 FROM public.moduieum_survey_nodes n
                    WHERE n.node_id = moduieum_survey_photos.node_id AND n.verification_status = 'verified')
         OR EXISTS (SELECT 1 FROM public.moduieum_survey_edges e
                    WHERE e.edge_id = moduieum_survey_photos.edge_id AND e.verification_status = 'verified')));

-- The subquery is itself filtered by the policy above, so only published photos match.
DROP POLICY IF EXISTS moduieum_survey_photos_published ON storage.objects;
CREATE POLICY moduieum_survey_photos_published ON storage.objects
    FOR SELECT TO anon, authenticated USING (
        bucket_id = 'survey-photos' AND EXISTS (
            SELECT 1 FROM public.moduieum_survey_photos p WHERE p.storage_path = storage.objects.name));

COMMIT;
