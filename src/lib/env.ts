type RawEnv = Record<string, string | undefined>;

function required(env: RawEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`${key} is missing. Copy .env.example to .env.local and fill it in before running the app.`);
  }
  return value;
}

const raw = import.meta.env as RawEnv;

export const env = {
  supabaseUrl: required(raw, 'VITE_SUPABASE_URL'),
  supabasePublishableKey: required(raw, 'VITE_SUPABASE_PUBLISHABLE_KEY'),
  googleAuth: raw.VITE_GOOGLE_AUTH === 'true',
};
