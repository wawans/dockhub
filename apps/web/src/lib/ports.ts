/** Default container port Dockhub publishes for apps when none is configured. */
export const DEFAULT_APP_PORT = 8080;

/**
 * Normalizes a user-entered container port to a valid TCP port (1–65535),
 * falling back to the Dockhub default for empty or invalid input.
 */
export function toAppPort(value: string | number | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isInteger(n) || n < 1 || n > 65535) return DEFAULT_APP_PORT;
  return n;
}
