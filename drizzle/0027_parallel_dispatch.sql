ALTER TABLE `ieum_job` ADD `auto_started` integer;--> statement-breakpoint
UPDATE ieum_job AS j SET automatic=1,auto_started=unixepoch()
WHERE automatic=0 AND flow IS NULL AND test_until IS NULL AND parent_id IS NULL
AND final IS NULL AND closed_at IS NULL AND report_requested=0
AND NOT EXISTS(SELECT 1 FROM ieum_job c WHERE c.owner=j.owner AND c.parent_id=j.id)
AND EXISTS(SELECT 1 FROM ieum_policy p WHERE p.owner=j.owner AND json_extract(p.settings,'$.enabled')=1)
AND EXISTS(SELECT 1 FROM json_each(j.roles) r WHERE
 (r.value='duet' AND j.duet IS NULL) OR (r.value='dots' AND j.dots IS NULL) OR (r.value='muse' AND j.muse IS NULL));
