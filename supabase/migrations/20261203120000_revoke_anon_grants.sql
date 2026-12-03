-- ai_usage and doc_pages were created after Supabase's default privileges granted SELECT to anon.
-- RLS already hides every row from signed-out visitors; this removes the grant itself.
revoke all on table public.ai_usage from anon;
revoke all on table public.doc_pages from anon;
