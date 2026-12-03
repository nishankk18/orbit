import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from './database.types';
import { env } from './env';

export const supabase = createClient<Database>(env.supabaseUrl, env.supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    // Magic-link and OAuth callbacks land back on this origin.
    detectSessionInUrl: true,
    flowType: 'pkce',
  },
  realtime: { params: { eventsPerSecond: 20 } },
});

/**
 * Tables whose generated Insert type demands columns a trigger fills in (workspace_id, list_id).
 * Clients must not send those, so inserts go through this untyped handle.
 */
export const db = supabase as unknown as {
  // The schema-less client's builder: ReturnType of the typed one picks its last overload, the
  // one for views, which would type every table as a view.
  from(table: string): ReturnType<SupabaseClient['from']>;
};
