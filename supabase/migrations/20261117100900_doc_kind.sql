-- Docs live in the node tree beside lists. A new enum value cannot be used in the transaction
-- that adds it, so the doc tables come in the next migration.
alter type public.node_kind add value if not exists 'doc';
