import { AuthClient } from '@supabase/auth-js';
import { requireThat } from '../domain/plan.js';

export interface OrganizerLogin {
  start(email: string): Promise<void>;
  confirm(email: string, code: string): Promise<boolean>;
}

// Create a fresh SDK client for each attempt. Never reuse an organizer's SDK session.
export function supabaseLogin(
  url = process.env.SUPABASE_URL,
  key = process.env.SUPABASE_PUBLISHABLE_KEY,
  transport?: typeof fetch,
  testInbox = process.env.API_TEST_INBOX,
): OrganizerLogin | undefined {
  // Managed auth chooses its own sender. Never use it for a self-mail-only test.
  if (testInbox !== undefined) return;
  if (!url && !key) return;
  requireThat(url && key && new URL(url).protocol === 'https:', 'login_configuration', 503);
  const client = () =>
    new AuthClient({
      url: new URL('/auth/v1', url).href,
      headers: { apikey: key },
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      fetch: transport,
    });
  return {
    async start(email) {
      const { error } = await client().signInWithOtp({ email, options: { shouldCreateUser: true } });
      requireThat(!error, 'delivery_unavailable', 503);
    },
    async confirm(email, code) {
      const { data, error } = await client().verifyOtp({ type: 'email', email, token: code });
      return !error && !!data.session && data.user?.email?.toLowerCase() === email;
    },
  };
}
