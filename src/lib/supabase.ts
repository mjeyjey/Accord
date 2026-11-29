import { createClient } from '@supabase/supabase-js';

// Browser client: only used for signing in. Data goes through /api.
// Sessions live in localStorage and expire after seven days in App.jsx/server.
export const GOOGLE_OPTS = {
  scopes: 'https://www.googleapis.com/auth/calendar.events',
  queryParams: { access_type: 'offline', prompt: 'consent' },
};
export const setRemember = (_on: boolean) => {};

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } },
);
