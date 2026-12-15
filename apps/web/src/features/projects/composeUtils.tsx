import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertTriangle } from 'lucide-react';

export const DEFAULT_COMPOSE_YAML = `services:
  app:
    image: nginx:alpine
    restart: unless-stopped
    ports:
      - "8080:80"
    environment:
      - TZ=UTC
`;

export const DATABASE_COMPOSE_YAML = `services:
  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: app_prod
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: change_me
    volumes:
      - pg_data:/var/lib/postgresql/data
  valkey:
    image: valkey/valkey:8-alpine
    restart: unless-stopped

volumes:
  pg_data:
`;

export function detectComposeRisks(yaml: string): string[] {
  const risks: string[] = [];
  if (/(?:^|\n)\s*privileged\s*:\s*true\b/i.test(yaml)) {
    risks.push('Privileged container mode (privileged: true)');
  }
  if (/\/var\/run\/docker\.sock\b/i.test(yaml)) {
    risks.push('Docker socket mount (/var/run/docker.sock)');
  }
  if (/(?:^|\n)\s*network_mode\s*:\s*["']?host["']?\b/i.test(yaml)) {
    risks.push('Host network mode (network_mode: host)');
  }
  if (/(?:^|\n)\s*pid\s*:\s*["']?host["']?\b/i.test(yaml)) {
    risks.push('Host PID namespace (pid: host)');
  }
  if (/\bSYS_ADMIN\b/.test(yaml)) {
    risks.push('Elevated Linux capability (SYS_ADMIN)');
  }
  if (/(?:^|\n)\s*-\s*["']?\/(?::|etc\/|root\/|proc\/)/i.test(yaml)) {
    risks.push('Host root or system directory mount');
  }
  return risks;
}

export function ComposeRiskAlert({ yaml }: { yaml: string }) {
  const risks = detectComposeRisks(yaml);
  if (risks.length === 0) return null;

  return (
    <Alert className="border-status-warning-border bg-status-warning-bg/60">
      <AlertTriangle className="text-status-warning" />
      <AlertTitle className="text-xs">Elevated host access detected ({risks.length})</AlertTitle>
      <AlertDescription className="flex flex-col gap-1.5 text-xs">
        <p>
          This Compose file grants extra host permissions. Deployment is allowed for trusted
          self-hosted workloads, but review these directives carefully before continuing:
        </p>
        <ul className="flex list-disc flex-col gap-0.5 pl-4 font-mono text-[11px] text-foreground">
          {risks.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
