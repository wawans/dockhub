import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { AlertTriangle, Check, Copy } from 'lucide-react';
import { useState } from 'react';

interface ConfirmDestructiveDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmPhrase: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDestructiveDialog({
  open,
  title,
  description,
  confirmPhrase,
  confirmLabel = 'Confirm Delete',
  onCancel,
  onConfirm,
}: ConfirmDestructiveDialogProps) {
  const [typed, setTyped] = useState('');
  const [copied, setCopied] = useState(false);

  const canConfirm = typed.trim() === confirmPhrase;

  const handleClose = () => {
    setTyped('');
    setCopied(false);
    onCancel();
  };

  const handleSubmit = () => {
    if (!canConfirm) return;
    setTyped('');
    setCopied(false);
    onConfirm();
  };

  const handleCopyPhrase = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void navigator.clipboard?.writeText(confirmPhrase);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => (!next ? handleClose() : undefined)}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-status-destructive-bg text-status-destructive">
            <AlertTriangle />
          </AlertDialogMedia>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        <Field>
          <FieldLabel htmlFor="confirm-destructive-input" className="text-xs text-muted-foreground">
            <span className="inline-flex flex-wrap items-center gap-1">
              <span>Type</span>
              <code className="select-text rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
                {confirmPhrase}
              </code>
              <button
                type="button"
                onClick={handleCopyPhrase}
                title={`Copy "${confirmPhrase}"`}
                aria-label={`Copy ${confirmPhrase}`}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {copied ? (
                  <Check className="size-3 text-status-healthy" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
              <span>to confirm</span>
            </span>
          </FieldLabel>
          <Input
            id="confirm-destructive-input"
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={confirmPhrase}
            className="font-mono"
          />
        </Field>

        <AlertDialogFooter>
          <Button variant="outline" onClick={handleClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!canConfirm} onClick={handleSubmit}>
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
