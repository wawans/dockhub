import { canRollbackDeployment, defaultHealthCheckPath } from '@/lib/deployments';
import { describe, expect, it } from 'vitest';

describe('canRollbackDeployment', () => {
  it('allows rollback on superseded or inactive running releases', () => {
    expect(canRollbackDeployment({ isActive: false, status: 'superseded' })).toBe(true);
    expect(canRollbackDeployment({ isActive: false, status: 'running' })).toBe(true);
  });

  it('disallows rollback on active, failed, or in-progress deployments', () => {
    expect(canRollbackDeployment({ isActive: true, status: 'running' })).toBe(false);
    expect(canRollbackDeployment({ isActive: false, status: 'failed' })).toBe(false);
    expect(canRollbackDeployment({ isActive: false, status: 'queued' })).toBe(false);
    expect(canRollbackDeployment({ isActive: false, status: 'building' })).toBe(false);
    expect(canRollbackDeployment({ isActive: false, status: 'deploying' })).toBe(false);
  });
});

describe('defaultHealthCheckPath', () => {
  it('defaults to /up only for laravel_preset and empty for all other build types', () => {
    expect(defaultHealthCheckPath('laravel_preset')).toBe('/up');
    expect(defaultHealthCheckPath('dockerfile')).toBe('');
    expect(defaultHealthCheckPath('railpack')).toBe('');
    expect(defaultHealthCheckPath('image')).toBe('');
    expect(defaultHealthCheckPath('compose')).toBe('');
  });
});
