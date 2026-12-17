import type { NodeItem } from '@/api/types';
import { findControlPlaneBuilderInMultiNode, isLoopbackHubAddr } from '@/features/nodes/NodesPage';
import { describe, expect, it } from 'vitest';

function makeNode(overrides: Partial<NodeItem>): NodeItem {
  return {
    id: 'node-1',
    name: 'server-1',
    roles: ['runtime'],
    maxConcurrentBuilds: 1,
    meshProvider: 'custom',
    privateIp: '172.17.0.1',
    publicIp: null,
    enableDirectEdge: false,
    isControlPlane: false,
    architecture: 'amd64',
    supportsDiskQuota: false,
    diskCleanupThresholdPct: 85,
    status: 'online',
    cpuPct: 5,
    ramUsedGb: 1,
    ramTotalGb: 4,
    diskUsedPct: 20,
    dockerVersion: '28.0.1',
    agentVersion: 'v0.0.1',
    uptime: '1h',
    containersCount: 0,
    labels: [],
    ...overrides,
  };
}

describe('Standalone Mode Nodes Helpers', () => {
  it('detects loopback hub addresses accurately', () => {
    expect(isLoopbackHubAddr('127.0.0.1:9443')).toBe(true);
    expect(isLoopbackHubAddr('127.0.0.2:9443')).toBe(true);
    expect(isLoopbackHubAddr('[::1]:9443')).toBe(true);
    expect(isLoopbackHubAddr('localhost:9443')).toBe(true);
    expect(isLoopbackHubAddr('')).toBe(true);
    expect(isLoopbackHubAddr(undefined)).toBe(true);

    expect(isLoopbackHubAddr('100.64.0.10:9443')).toBe(false);
    expect(isLoopbackHubAddr('10.99.0.1:9443')).toBe(false);
    expect(isLoopbackHubAddr('192.168.1.20:9443')).toBe(false);
    expect(isLoopbackHubAddr('[fd7a:115c:a1e0::1]:9443')).toBe(false);
  });

  it('shows the multi-node control-plane builder warning only when 2+ nodes exist and control plane has builder role', () => {
    const cpBuilder = makeNode({
      id: 'cp-1',
      name: 'control-plane',
      isControlPlane: true,
      roles: ['runtime', 'builder'],
    });
    const cpRuntimeOnly = makeNode({
      id: 'cp-1',
      name: 'control-plane',
      isControlPlane: true,
      roles: ['runtime'],
    });
    const worker = makeNode({
      id: 'w-1',
      name: 'worker-01',
      isControlPlane: false,
      roles: ['runtime'],
      privateIp: '100.64.0.20',
      meshProvider: 'tailscale',
    });

    expect(findControlPlaneBuilderInMultiNode([cpBuilder])).toBeNull();
    expect(findControlPlaneBuilderInMultiNode([cpBuilder, worker])?.id).toBe('cp-1');
    expect(findControlPlaneBuilderInMultiNode([cpRuntimeOnly, worker])).toBeNull();
  });
});
