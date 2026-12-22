ALTER TABLE "showcases" ADD COLUMN "is_major_brand" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Carry over brand exceptions recorded before this column existed.
-- A later edit invalidates the review, even if the URL stays the same.
UPDATE "showcases" AS s
SET "is_major_brand" = true
FROM "audit_logs" AS a
WHERE a."action" = 'showcase.update'
  AND a."target_type" = 'showcase'
  AND a."target_id" = s."id"::text
  AND a."actor_id" = s."moderated_by"
  AND a."created_at" = s."updated_at"
  AND a."details"->'after'->>'isMajorBrand' = 'true'
  AND s."libraries" = ARRAY['query']::text[];
