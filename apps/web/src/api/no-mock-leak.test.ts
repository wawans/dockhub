import fs from 'node:fs';
import path from 'node:path';
import { S3_PRESETS, SMTP_PRESETS } from '@/api/presets';
import { MENU_TREE } from '@/components/patterns/AppShell';
import { describe, expect, it } from 'vitest';

function walkFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('Zero Mock Leakage & UI Contract Guards', () => {
  it('forbids direct imports from @/mocks inside src/features and src/components', () => {
    const featuresDir = path.resolve(__dirname, '../features');
    const componentsDir = path.resolve(__dirname, '../components');
    const sourceFiles = [...walkFiles(featuresDir), ...walkFiles(componentsDir)];

    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      if (/from\s+['"](@\/mocks|.*\/mocks\/)/.test(content)) {
        offenders.push(path.relative(path.resolve(__dirname, '..'), file));
      }
    }

    expect(offenders).toEqual([]);
  });

  it('keeps exactly 6 S3 presets and 6 SMTP presets', () => {
    expect(S3_PRESETS.map((p) => p.id)).toEqual(['r2', 'b2', 'oci', 'aws', 'minio', 'custom']);
    expect(SMTP_PRESETS.map((p) => p.id)).toEqual([
      'resend',
      'gmail',
      'brevo',
      'mailgun',
      'postmark',
      'custom',
    ]);
  });

  it('matches the locked 5-group Menu Tree (15 routes)', () => {
    expect(MENU_TREE).toHaveLength(5);
    expect(MENU_TREE.reduce((acc, g) => acc + g.items.length, 0)).toBe(15);
  });

  it('enforces shadcn/ui primitives (zero raw inputs/selects/switches, legacy cards, or space-y) in features and patterns', () => {
    const featuresDir = path.resolve(__dirname, '../features');
    const patternsDir = path.resolve(__dirname, '../components/patterns');
    const tsxFiles = [...walkFiles(featuresDir), ...walkFiles(patternsDir)].filter((f) =>
      f.endsWith('.tsx'),
    );

    const violations: string[] = [];

    for (const file of tsxFiles) {
      const rel = path.relative(path.resolve(__dirname, '..'), file);
      const content = fs.readFileSync(file, 'utf-8');

      if (/<select\b/.test(content)) {
        violations.push(`${rel}: raw <select>`);
      }
      if (/<textarea\b/.test(content)) {
        violations.push(`${rel}: raw <textarea>`);
      }
      if (/role="switch"/.test(content)) {
        violations.push(`${rel}: manual role="switch"`);
      }
      if (/<Card\b[^>]*px-4/.test(content)) {
        violations.push(`${rel}: legacy unstructured <Card className="px-4 ...">`);
      }
      if (/\bspace-[xy]-/.test(content)) {
        violations.push(`${rel}: legacy space-x/space-y utility (use flex/grid gap-*)`);
      }

      const rawInputs = content.match(/<input\b[^>]*>/g) ?? [];
      for (const tag of rawInputs) {
        const isAllowedHiddenFileInput = rel.endsWith('ProfilePage.tsx') && /type="file"/.test(tag);
        if (!isAllowedHiddenFileInput) {
          violations.push(`${rel}: raw <input> (${tag.slice(0, 48)})`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces human-friendly UI copy (zero internal DB, framework, or protocol jargon outside AboutTab)', () => {
    const featuresDir = path.resolve(__dirname, '../features');
    const localesDir = path.resolve(__dirname, '../locales');
    const targetFiles = [...walkFiles(featuresDir), ...walkFiles(localesDir)].filter(
      (f) => !f.endsWith('AboutTab.tsx'),
    );

    const forbiddenPatterns: { label: string; regex: RegExp }[] = [
      { label: 'workspace_roles', regex: /\bworkspace_roles\b/ },
      { label: 'traefik_routes', regex: /\btraefik_routes\b/ },
      { label: 'notification_channels', regex: /\bnotification_channels\b/ },
      { label: 'jsonb', regex: /\bjsonb\b/i },
      { label: 'Laravel Policies', regex: /Laravel Policies/ },
      { label: 'Sanctum', regex: /\bSanctum\b/ },
      { label: 'ContainerUpdate', regex: /\bContainerUpdate\b/ },
      { label: 'NetworkConnect/Disconnect', regex: /\bNetwork(Connect|Disconnect)\b/ },
      { label: 'ExecTerminal', regex: /\bExecTerminal\b/ },
      { label: '1-Hop/2-Hop', regex: /\b[12]-Hop\b/ },
      { label: 'Docker cgroup', regex: /Docker cgroups?\b/i },
      { label: 'AES-256-GCM', regex: /AES-256-GCM/ },
      { label: 'XFS pquota', regex: /XFS pquota/ },
      { label: 'ListDatabases RPC', regex: /ListDatabases RPC/ },
      { label: 'dockhub-hub', regex: /dockhub-hub/ },
      { label: 'dockhub-agent redactor/PTY', regex: /dockhub-agent\s+(PTY|redactor|with)/ },
    ];

    const violations: string[] = [];

    for (const file of targetFiles) {
      const rel = path.relative(path.resolve(__dirname, '..'), file);
      const content = fs.readFileSync(file, 'utf-8');
      for (const { label, regex } of forbiddenPatterns) {
        if (regex.test(content)) {
          violations.push(`${rel}: forbidden technical UI jargon "${label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids lingering hardcoded dockhub.id domains, mock node names, or fake sample logs outside mocks/tests', () => {
    const srcDir = path.resolve(__dirname, '..');
    const files = walkFiles(srcDir).filter((f) => {
      const rel = path.relative(srcDir, f);
      return !rel.startsWith('mocks/') && !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx');
    });

    const forbidden: { label: string; regex: RegExp }[] = [
      { label: 'dockhub.id', regex: /dockhub\.id/i },
      { label: 'sg-prod-01', regex: /\bsg-prod-01\b/ },
      { label: 'jkt-db-01', regex: /\bjkt-db-01\b/ },
      { label: 'home-builder', regex: /\bhome-builder\b/ },
      { label: 'sampleLogLines', regex: /\bsampleLogLines\b/ },
    ];

    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(srcDir, file);
      const content = fs.readFileSync(file, 'utf-8');
      for (const { label, regex } of forbidden) {
        if (regex.test(content)) {
          violations.push(`${rel}: forbidden hardcoded mock value "${label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('requires PasswordInput (with visibility toggle) instead of bare type="password" in features', () => {
    const featuresDir = path.resolve(__dirname, '../features');
    const files = walkFiles(featuresDir);
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(path.resolve(__dirname, '..'), file);
      const content = fs.readFileSync(file, 'utf-8');
      if (/\btype=["']password["']/.test(content)) {
        violations.push(`${rel}: use PasswordInput instead of bare type="password"`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids stale legacy RBAC permission strings outside backend Permission enum', () => {
    const srcDir = path.resolve(__dirname, '..');
    const files = [
      ...walkFiles(path.join(srcDir, 'features')),
      ...walkFiles(path.join(srcDir, 'mocks')),
    ];
    const stalePerms = [
      'apps.view',
      'apps.deploy',
      'apps.env',
      'apps.terminal',
      'nodes.view',
      'backups.view',
      'backups.run',
      'traefik.manage',
      'members.manage',
      'compose.raw_edit',
    ];

    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(srcDir, file);
      const content = fs.readFileSync(file, 'utf-8');
      for (const perm of stalePerms) {
        if (content.includes(`'${perm}'`) || content.includes(`"${perm}"`)) {
          violations.push(`${rel}: stale permission string "${perm}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
