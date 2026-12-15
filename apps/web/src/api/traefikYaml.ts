import type { DomainItem } from '@/api/types';

export interface ParsedCustomMiddleware {
  name: string;
  traefikRef: string;
  directive: string;
  summary: string;
}

function getIndent(line: string): number {
  let count = 0;
  while (count < line.length && line[count] === ' ') {
    count += 1;
  }
  return count;
}

function parseYamlKey(trimmed: string): string | null {
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('-')) return null;
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0) return null;
  let key = trimmed.slice(0, colonIdx).trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  if (!key || /\s/.test(key)) return null;
  return key;
}

function formatDirectiveSummary(directive: string): string {
  switch (directive) {
    case 'headers':
      return 'Custom HTTP Headers (custom.yml)';
    case 'compress':
      return 'Response Compression (custom.yml)';
    case 'forwardAuth':
      return 'Forward Auth Service (custom.yml)';
    case 'chain':
      return 'Middleware Chain (custom.yml)';
    case 'redirectRegex':
      return 'Regex URL Redirect (custom.yml)';
    case 'replacePathRegex':
      return 'Regex Path Rewrite (custom.yml)';
    case 'retry':
      return 'Automatic Retry Policy (custom.yml)';
    case 'circuitBreaker':
      return 'Circuit Breaker (custom.yml)';
    case 'plugin':
      return 'Traefik Plugin Middleware (custom.yml)';
    default:
      return directive ? `Traefik ${directive} (custom.yml)` : 'Custom Middleware (custom.yml)';
  }
}

/**
 * Extracts all middleware definitions declared under `http.middlewares` in Traefik `custom.yml`.
 * Each discovered middleware gets a cross-provider `@file` reference (`<name>@file`) required
 * by Traefik v3 when attached to routers served from `providers.http`.
 */
export function parseCustomMiddlewaresFromYaml(yaml: string): ParsedCustomMiddleware[] {
  const lines = yaml.replace(/\r\n/g, '\n').split('\n');
  const results: ParsedCustomMiddleware[] = [];
  const seen = new Set<string>();

  let httpIndent: number | null = null;
  let middlewaresIndent: number | null = null;
  let entryIndent: number | null = null;
  let currentEntry: ParsedCustomMiddleware | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = getIndent(rawLine);
    const key = parseYamlKey(trimmed);

    if (httpIndent !== null && indent <= httpIndent) {
      httpIndent = null;
      middlewaresIndent = null;
      entryIndent = null;
      currentEntry = null;
    }

    if (httpIndent === null) {
      if (key === 'http') {
        httpIndent = indent;
      }
      continue;
    }

    if (middlewaresIndent !== null && indent <= middlewaresIndent) {
      middlewaresIndent = null;
      entryIndent = null;
      currentEntry = null;
    }

    if (middlewaresIndent === null) {
      if (key === 'middlewares') {
        middlewaresIndent = indent;
      }
      continue;
    }

    if (entryIndent === null) {
      if (key) {
        entryIndent = indent;
      } else {
        continue;
      }
    }

    if (indent === entryIndent && key) {
      if (!seen.has(key)) {
        seen.add(key);
        currentEntry = {
          name: key,
          traefikRef: `${key}@file`,
          directive: '',
          summary: formatDirectiveSummary(''),
        };
        results.push(currentEntry);
      } else {
        currentEntry = null;
      }
      continue;
    }

    if (currentEntry && !currentEntry.directive && indent > entryIndent && key) {
      currentEntry.directive = key;
      currentEntry.summary = formatDirectiveSummary(key);
    }
  }

  return results;
}

export interface BrokenCustomMiddlewareRef {
  traefikRef: string;
  hostnames: string[];
}

/**
 * Finds any Application Domains referencing `<name>@file` middlewares that are no longer
 * defined in the given `custom.yml` draft.
 */
export function findBrokenCustomMiddlewareRefs(
  domains: DomainItem[],
  parsedCustom: ParsedCustomMiddleware[],
): BrokenCustomMiddlewareRef[] {
  const available = new Set(parsedCustom.map((item) => item.traefikRef));
  const missingMap = new Map<string, string[]>();

  for (const domain of domains) {
    for (const mwRef of domain.middlewares) {
      if (!mwRef.endsWith('@file')) continue;
      if (!available.has(mwRef)) {
        const list = missingMap.get(mwRef) ?? [];
        list.push(domain.hostname);
        missingMap.set(mwRef, list);
      }
    }
  }

  return Array.from(missingMap.entries()).map(([traefikRef, hostnames]) => ({
    traefikRef,
    hostnames,
  }));
}
