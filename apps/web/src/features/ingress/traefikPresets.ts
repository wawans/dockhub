import { findBrokenCustomMiddlewareRefs, parseCustomMiddlewaresFromYaml } from '@/api/traefikYaml';
import type {
  DnsProviderId,
  DomainItem,
  TraefikEnvVar,
  TraefikMiddlewareItem,
  TraefikMiddlewareType,
} from '@/api/types';

export { findBrokenCustomMiddlewareRefs, parseCustomMiddlewaresFromYaml };

export interface DnsProviderPreset {
  id: DnsProviderId;
  label: string;
  traefikCode: string | null;
  helperText: string;
  envTemplate: TraefikEnvVar[];
}

export const DNS_PROVIDER_PRESETS: DnsProviderPreset[] = [
  {
    id: 'cloudflare',
    label: 'Cloudflare (DNS-01)',
    traefikCode: 'cloudflare',
    helperText: 'Create an API Token in Cloudflare with Zone:DNS:Edit and Zone:Zone:Read.',
    envTemplate: [{ key: 'CF_DNS_API_TOKEN', value: '', isSecret: true }],
  },
  {
    id: 'route53',
    label: 'AWS Route 53 (DNS-01)',
    traefikCode: 'route53',
    helperText: 'IAM credentials scoped to route53:ChangeResourceRecordSets & ListHostedZones.',
    envTemplate: [
      { key: 'AWS_ACCESS_KEY_ID', value: '', isSecret: false },
      { key: 'AWS_SECRET_ACCESS_KEY', value: '', isSecret: true },
      { key: 'AWS_REGION', value: 'ap-southeast-1', isSecret: false },
    ],
  },
  {
    id: 'digitalocean',
    label: 'DigitalOcean DNS (DNS-01)',
    traefikCode: 'digitalocean',
    helperText: 'Personal access token with write scope on DigitalOcean Domains.',
    envTemplate: [{ key: 'DO_AUTH_TOKEN', value: '', isSecret: true }],
  },
  {
    id: 'hetzner',
    label: 'Hetzner DNS (DNS-01)',
    traefikCode: 'hetzner',
    helperText: 'API token generated in Hetzner DNS Console.',
    envTemplate: [{ key: 'HETZNER_API_KEY', value: '', isSecret: true }],
  },
  {
    id: 'porkbun',
    label: 'Porkbun DNS (DNS-01)',
    traefikCode: 'porkbun',
    helperText: 'Enable API Access on your domain in Porkbun and provide both keys.',
    envTemplate: [
      { key: 'PORKBUN_API_KEY', value: '', isSecret: false },
      { key: 'PORKBUN_SECRET_API_KEY', value: '', isSecret: true },
    ],
  },
  {
    id: 'ovh',
    label: 'OVHcloud DNS (DNS-01)',
    traefikCode: 'ovh',
    helperText: 'OVH API application key, secret, and consumer key.',
    envTemplate: [
      { key: 'OVH_ENDPOINT', value: 'ovh-eu', isSecret: false },
      { key: 'OVH_APPLICATION_KEY', value: '', isSecret: false },
      { key: 'OVH_APPLICATION_SECRET', value: '', isSecret: true },
      { key: 'OVH_CONSUMER_KEY', value: '', isSecret: true },
    ],
  },
  {
    id: 'custom_dns01',
    label: 'Custom DNS-01 Provider',
    traefikCode: 'custom',
    helperText: 'Supports any of Traefik built-in DNS-01 providers by setting its env variables.',
    envTemplate: [],
  },
  {
    id: 'manual',
    label: 'Manual DNS / HTTP-01 Only',
    traefikCode: null,
    helperText: 'No DNS API credentials needed; individual domains use HTTP-01 verification.',
    envTemplate: [],
  },
];

export const BLOCKED_TRAEFIK_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'PWD',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DOCKER_HOST',
  'DOCKER_CERT_PATH',
  'GODEBUG',
  'GOGC',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
]);

export const TRAEFIK_ENV_KEY_REGEX = /^[A-Z][A-Z0-9_]*$/;

export function validateTraefikEnvVars(vars: TraefikEnvVar[]): string | null {
  const seen = new Set<string>();
  for (const item of vars) {
    const key = item.key.trim();
    if (!key) continue;
    if (!TRAEFIK_ENV_KEY_REGEX.test(key)) {
      return `Invalid variable name "${key}". Use uppercase letters, numbers, and underscores only (e.g. CF_DNS_API_TOKEN).`;
    }
    if (BLOCKED_TRAEFIK_ENV_KEYS.has(key)) {
      return `Variable "${key}" is restricted for container security and cannot be overridden.`;
    }
    if (seen.has(key)) {
      return `Duplicate variable name "${key}". Each key must be unique.`;
    }
    seen.add(key);
  }
  return null;
}

export function formatDnsProviderLabel(id: DnsProviderId): string {
  return DNS_PROVIDER_PRESETS.find((p) => p.id === id)?.label ?? id;
}

export const MIDDLEWARE_TYPE_LABELS: Record<TraefikMiddlewareType, string> = {
  redirect_https: 'Force HTTPS Redirect',
  rate_limit: 'Rate Limit',
  max_body: 'Max Request Body Size',
  ip_allowlist: 'IP Allowlist',
  basic_auth: 'Basic Authentication',
  headers_cors: 'Custom Headers & CORS',
  strip_prefix: 'Strip Path Prefix',
};

export const CUSTOM_DYNAMIC_SNIPPETS: { id: string; label: string; yaml: string }[] = [
  {
    id: 'security-headers',
    label: 'Security Headers Middleware',
    yaml: `http:
  middlewares:
    custom-security-headers:
      headers:
        frameDeny: true
        contentTypeNosniff: true
        browserXssFilter: true
        referrerPolicy: "strict-origin-when-cross-origin"
`,
  },
  {
    id: 'external-proxy',
    label: 'Proxy External LAN / Mesh Service',
    yaml: `http:
  routers:
    nas-admin:
      rule: "Host(\`service.example.com\`)"
      entryPoints: ["websecure"]
      service: "nas-svc"
      tls:
        certResolver: "dns01"
  services:
    nas-svc:
      loadBalancer:
        servers:
          - url: "http://100.64.0.25:5000"
`,
  },
  {
    id: 'tls-modern',
    label: 'Modern TLS 1.3 Option',
    yaml: `tls:
  options:
    strict-tls13:
      minVersion: VersionTLS13
      sniStrict: true
`,
  },
];

export function buildAutoGeneratedTraefikYaml(
  domains: DomainItem[],
  middlewares: TraefikMiddlewareItem[],
): string {
  const lines: string[] = [
    '# Auto-generated by Dockhub Control Plane (Read-Only)',
    '# Updated automatically on domain, middleware, or deployment changes.',
    'http:',
    '  routers:',
  ];

  for (const d of domains) {
    const routerKey = d.hostname.replace(/[^a-zA-Z0-9-]/g, '-');
    const svcKey = `${routerKey}-svc`;
    const resolver = d.sslMode === 'custom' ? null : d.sslMode === 'wildcard' ? 'dns01' : 'dns01';
    lines.push(`    ${routerKey}:`);
    lines.push(`      rule: "Host(\`${d.hostname}\`)"`);
    lines.push('      entryPoints: ["websecure"]');
    if (d.middlewares.length > 0) {
      lines.push(`      middlewares: [${d.middlewares.map((m) => `"${m}"`).join(', ')}]`);
    }
    lines.push(`      service: "${svcKey}"`);
    if (resolver) {
      lines.push('      tls:');
      lines.push(`        certResolver: "${resolver}"`);
    }
  }

  lines.push('  services:');
  for (const d of domains) {
    const routerKey = d.hostname.replace(/[^a-zA-Z0-9-]/g, '-');
    const svcKey = `${routerKey}-svc`;
    const endpointMatch = d.target.match(/(\d+\.\d+\.\d+\.\d+:\d+)/);
    const serverUrl = endpointMatch ? `http://${endpointMatch[1]}` : 'http://100.64.0.2:8080';
    lines.push(`    ${svcKey}:`);
    lines.push('      loadBalancer:');
    lines.push('        healthCheck: { path: "/up", interval: "10s", timeout: "3s" }');
    lines.push('        servers:');
    lines.push(`          - url: "${serverUrl}"`);
  }

  const managedMiddlewares = middlewares.filter((mw) => mw.source !== 'custom_file');
  if (managedMiddlewares.length > 0) {
    lines.push('  middlewares:');
    for (const mw of managedMiddlewares) {
      lines.push(`    ${mw.name}:`);
      if (mw.type === 'redirect_https') {
        lines.push('      redirectScheme:');
        lines.push(`        scheme: "${mw.config.scheme || 'https'}"`);
        lines.push(`        permanent: ${mw.config.permanent !== 'false'}`);
      } else if (mw.type === 'rate_limit') {
        lines.push('      rateLimit:');
        lines.push(`        average: ${Number(mw.config.average || '120')}`);
        lines.push(`        burst: ${Number(mw.config.burst || '60')}`);
        lines.push(`        period: "${mw.config.period || '1m'}"`);
      } else if (mw.type === 'max_body') {
        const bytes = Math.max(1, Number(mw.config.maxRequestBodyMb || '50')) * 1024 * 1024;
        lines.push('      buffering:');
        lines.push(`        maxRequestBodyBytes: ${bytes}`);
      } else if (mw.type === 'ip_allowlist') {
        const cidrs = (mw.config.sourceRange || '100.64.0.0/10')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        lines.push('      ipAllowList:');
        lines.push(`        sourceRange: [${cidrs.map((c) => `"${c}"`).join(', ')}]`);
      } else if (mw.type === 'basic_auth') {
        lines.push('      basicAuth:');
        lines.push(`        realm: "${mw.config.realm || 'Dockhub Protected'}"`);
        lines.push('        users:');
        lines.push('          - "ops:$$2y$$10$$***REDACTED***"');
      } else if (mw.type === 'headers_cors') {
        lines.push('      headers:');
        lines.push(`        stsSeconds: ${Number(mw.config.stsSeconds || '31536000')}`);
        lines.push(`        accessControlAllowOriginList: ["${mw.config.allowOrigins || '*'}"]`);
      } else if (mw.type === 'strip_prefix') {
        const prefixes = (mw.config.prefixes || '/api')
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean);
        lines.push('      stripPrefix:');
        lines.push(`        prefixes: [${prefixes.map((p) => `"${p}"`).join(', ')}]`);
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

export function syncAcmeEmailInStaticYaml(yaml: string, nextEmail: string): string {
  const safeEmail = nextEmail.trim();
  if (!safeEmail) return yaml;
  return yaml.replace(/(\bemail:\s*["']?)([^"'\n]+)(["']?)/g, `$1${safeEmail}$3`);
}

export function extractAcmeEmailFromStaticYaml(yaml: string): string | null {
  const match = yaml.match(/\bemail:\s*["']?([^"'\n\s]+)["']?/);
  return match?.[1] ?? null;
}

export function parseEnvText(text: string): TraefikEnvVar[] {
  const result: TraefikEnvVar[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    const isSecret = /TOKEN|SECRET|KEY|PASSWORD|PASS/i.test(key);
    result.push({ key, value, isSecret });
  }
  return result;
}

export function serializeEnvText(vars: TraefikEnvVar[]): string {
  return vars
    .filter((v) => v.key.trim() !== '')
    .map((v) => `${v.key.trim()}=${v.value}`)
    .join('\n');
}
