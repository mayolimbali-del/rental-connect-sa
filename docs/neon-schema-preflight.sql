-- RENTAL CONNECT SA: read-only Neon schema preflight
-- Run this in the Neon SQL Editor and share the results before applying
-- landlord onboarding or messaging schema changes.
-- This script reads database metadata only; it does not change data or schema.

-- 1) Relevant table columns, types, nullability and defaults.
SELECT
  'COLUMN' AS item_type,
  c.table_name,
  c.column_name AS item_name,
  c.data_type AS details,
  'nullable=' || c.is_nullable ||
    '; default=' || COALESCE(c.column_default, '(none)') AS extra
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name IN (
    'users',
    'landlord_profiles',
    'properties',
    'property_media',
    'conversations',
    'messages'
  )

UNION ALL

-- 2) Primary keys, foreign keys, unique/check constraints and role checks.
SELECT
  'CONSTRAINT' AS item_type,
  tc.table_name,
  tc.constraint_name AS item_name,
  tc.constraint_type AS details,
  COALESCE(cc.check_clause, kcu.column_name, '(definition unavailable)') AS extra
FROM information_schema.table_constraints tc
LEFT JOIN information_schema.check_constraints cc
  ON cc.constraint_schema = tc.constraint_schema
 AND cc.constraint_name = tc.constraint_name
LEFT JOIN information_schema.key_column_usage kcu
  ON kcu.constraint_schema = tc.constraint_schema
 AND kcu.constraint_name = tc.constraint_name
WHERE tc.table_schema = 'public'
  AND tc.table_name IN (
    'users',
    'landlord_profiles',
    'properties',
    'property_media',
    'conversations',
    'messages'
  )

ORDER BY item_type, table_name, item_name;
