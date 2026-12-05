import { createClient } from '@supabase/supabase-js';

// Browser client: only used for signing in. Data goes through /api.
// Sessions live in localStorage and expire after seven days in App.jsx/server.
export const setRemember = (_on: boolean) => {};

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } },
);

export async function hasActiveSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return !!data.session;
}
