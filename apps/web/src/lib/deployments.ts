import type { ApplicationItem, DeploymentItem } from '@/api/types';

const NON_ROLLBACKABLE_STATUSES = new Set<DeploymentItem['status']>([
  'failed',
  'queued',
  'building',
  'deploying',
]);

/**
 * Returns true when a deployment produced a completed release that can be rolled back to.
 * Active, failed, and in-progress deployments are excluded.
 */
export function canRollbackDeployment(
  deployment: Pick<DeploymentItem, 'isActive' | 'status'>,
): boolean {
  if (deployment.isActive) return false;
  return !NON_ROLLBACKABLE_STATUSES.has(deployment.status);
}

/**
 * Returns the default HTTP health check path for a given build engine.
 * Only Laravel Preset defaults to `/up`; all other engines default to empty (TCP port readiness).
 */
export function defaultHealthCheckPath(buildType: ApplicationItem['buildType'] | string): string {
  return buildType === 'laravel_preset' ? '/up' : '';
}
