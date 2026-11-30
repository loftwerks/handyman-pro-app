-- Phase 4: scheduleSlots becomes the non-job-block layer (break /
-- time_off / meeting). The old "job" type mirrored serviceRequests and
-- is removed. Any surviving job-type rows are redundant mirrors of
-- jobs (the seed created one per scheduled job; no app code read them),
-- so they are deleted first — the ALTER would otherwise fail on a
-- database that still holds them, and the jobs themselves are untouched.
DELETE FROM `scheduleSlots` WHERE `type` = 'job';--> statement-breakpoint
ALTER TABLE `scheduleSlots` MODIFY COLUMN `type` enum('break','time_off','meeting') NOT NULL DEFAULT 'break';
