/** A message safe and useful to show: our SQL raises readable messages, so prefer them. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  const e = error as { message?: unknown; code?: unknown; details?: unknown };
  const message = typeof e.message === 'string' ? e.message : '';
  if (e.code === '42501' && /permission denied/i.test(message)) return 'You do not have permission to do that.';
  if (e.code === '23505') return message.includes('duplicate key') ? 'That already exists.' : message;
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) return 'You seem to be offline. Check your connection and try again.';
  if (/JWT expired|invalid JWT/i.test(message)) return 'Your session expired. Sign in again.';
  return message || fallback;
}
