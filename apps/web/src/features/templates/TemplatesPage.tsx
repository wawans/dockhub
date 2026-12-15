import { useTemplates } from '@/api/queries';
import { PageHeader } from '@/components/patterns/PageHeader';
import { StatusBadge } from '@/components/patterns/StatusBadge';
import { useToast } from '@/components/patterns/useToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function TemplatesPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data: templates = [] } = useTemplates();

  return (
    <>
      <PageHeader
        title={t('pages.templates.title')}
        subtitle={t('pages.templates.subtitle')}
        actions={<StatusBadge status="pending" label="Post-MVP Milestone 7" />}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {templates.map((tpl) => (
          <Card key={tpl.id} className="justify-between">
            <CardHeader>
              <CardTitle className="inline-flex items-center gap-2">
                <Layers className="size-4 text-brand" />
                <span>{tpl.name}</span>
              </CardTitle>
              <CardDescription>{tpl.desc}</CardDescription>
              <CardAction>
                <Badge variant="secondary" className="font-mono text-[11px]">
                  {tpl.category}
                </Badge>
              </CardAction>
            </CardHeader>
            <CardFooter>
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() =>
                  toast.push(
                    `${tpl.name} Preview`,
                    'Deploys as a standard Docker Compose Stack with auto-generated secrets in Milestone 7.',
                    'info',
                  )
                }
              >
                Preview Compose Manifest
              </Button>
            </CardFooter>
          </Card>
        ))}
      </div>
    </>
  );
}
