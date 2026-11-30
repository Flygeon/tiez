ALTER TABLE "threads" ADD COLUMN IF NOT EXISTS "number" integer;

WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS rn
  FROM "threads"
)
UPDATE "threads" t
SET "number" = ordered.rn
FROM ordered
WHERE t.id = ordered.id AND t."number" IS NULL;

CREATE SEQUENCE IF NOT EXISTS "threads_number_seq";
SELECT setval(
  '"threads_number_seq"',
  GREATEST(COALESCE((SELECT MAX("number") FROM "threads"), 1), 1),
  COALESCE((SELECT MAX("number") FROM "threads"), 0) > 0
);
ALTER TABLE "threads" ALTER COLUMN "number" SET DEFAULT nextval('"threads_number_seq"');
ALTER TABLE "threads" ALTER COLUMN "number" SET NOT NULL;
ALTER SEQUENCE "threads_number_seq" OWNED BY "threads"."number";
CREATE UNIQUE INDEX IF NOT EXISTS "threads_number_unique" ON "threads" ("number");
