-- RENTAL CONNECT SA: read-only schema preflight
-- Run this in the Neon SQL Editor and review the results before adding
-- enquiry or viewing-request workflows. This script does not modify data.

-- 1) Actual columns and types for the tables used by landlord activity.
SELECT
  table_name,
  ordinal_position,
  column_name,
  data_type,
  udt_name,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('enquiries', 'viewing_requests', 'properties', 'users')
ORDER BY table_name, ordinal_position;

-- 2) Constraints and foreign keys for enquiry and viewing tables.
SELECT
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  kcu.column_name,
  ccu.table_name AS foreign_table_name,
  ccu.column_name AS foreign_column_name
FROM information_schema.table_constraints tc
LEFT JOIN information_schema.key_column_usage kcu
  ON tc.constraint_schema = kcu.constraint_schema
 AND tc.constraint_name = kcu.constraint_name
 AND tc.table_name = kcu.table_name
LEFT JOIN information_schema.constraint_column_usage ccu
  ON tc.constraint_schema = ccu.constraint_schema
 AND tc.constraint_name = ccu.constraint_name
WHERE tc.constraint_schema = 'public'
  AND tc.table_name IN ('enquiries', 'viewing_requests')
ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name, kcu.ordinal_position;

-- 3) Indexes, including uniqueness rules that affect safe request creation.
SELECT
  schemaname,
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('enquiries', 'viewing_requests')
ORDER BY tablename, indexname;

-- 4) Confirm whether the messaging migration has already been applied.
SELECT
  to_regclass('public.conversations') AS conversations_table,
  to_regclass('public.messages') AS messages_table;
