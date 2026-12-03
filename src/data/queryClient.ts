import { QueryClient } from '@tanstack/react-query';

/**
 * Live updates arrive over Realtime, so cached data stays fresh on its own; refetching on focus
 * only catches what a dropped connection missed.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: true,
      retry: (count, error) => {
        const status = (error as { status?: number; code?: string })?.code;
        if (status === '42501' || status === 'PGRST301') return false;
        return count < 2;
      },
    },
  },
});
