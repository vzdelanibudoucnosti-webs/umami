-- Fork-only data migration: tag historical bot traffic with the rules from src/lib/bot-traffic.ts
-- (the cloud network rule cannot be applied, IPs are not stored).
UPDATE "website_event" e
SET "tag" = 'bot'
FROM "session" s
WHERE s."session_id" = e."session_id"
  AND COALESCE(e."tag", '') <> 'bot'
  AND (
    s."screen" IN ('1600x1600', '1280x1200', '800x600')
    OR (LOWER(s."language") LIKE 'zh%' AND UPPER(COALESCE(s."country", '')) NOT IN ('CZ', 'SK'))
  );
