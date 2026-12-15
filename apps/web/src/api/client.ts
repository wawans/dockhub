import type { DockhubApiClient } from '@/api/httpClient';
import { httpApiClient } from '@/api/httpClient';
import { mockApiClient } from '@/mocks/mockClient';

/**
 * Progressive Live Integration Switch (Milestones 2 through 6 — 100% Live):
 * - Production builds (`!import.meta.env.DEV`): ALWAYS 100% `httpApiClient` (Vite dead-code eliminates `mockApiClient`).
 * - Dev default (`VITE_API_MODE` unset or `'progressive'` / `'live'`): All MVP Milestones 2–6
 *   execute LIVE against Laravel 13 + PostgreSQL 17 + Redis.
 * - Offline UI preview mode (`VITE_API_MODE=mock`): 100% `mockApiClient`.
 */
export const API_MODE: 'progressive' | 'live' | 'mock' = !import.meta.env.DEV
  ? 'live'
  : import.meta.env.VITE_API_MODE === 'mock'
    ? 'mock'
    : import.meta.env.VITE_API_MODE === 'live'
      ? 'live'
      : 'progressive';

export const IS_MOCK_MODE = API_MODE === 'mock';
export const IS_LIVE_AUTH = API_MODE !== 'mock';

export const apiClient: DockhubApiClient = API_MODE === 'mock' ? mockApiClient : httpApiClient;
