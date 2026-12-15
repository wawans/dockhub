import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

interface SecretFieldProps {
  label?: string;
  value: string;
  maskedDisplay?: string;
}

export function SecretField({ label, value, maskedDisplay }: SecretFieldProps) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {label && <Label className="text-xs text-muted-foreground">{label}</Label>}
      <div className="flex items-center gap-1.5">
        <Input
          readOnly
          value={revealed ? value : (maskedDisplay ?? '••••••••••••••••••••')}
          className="flex-1 bg-muted/50 font-mono text-xs"
        />
        <Button
          variant="outline"
          size="icon"
          aria-label={revealed ? 'Hide secret' : 'Reveal secret'}
          onClick={() => setRevealed((r) => !r)}
        >
          {revealed ? <EyeOff /> : <Eye />}
        </Button>
        <Button variant="outline" size="icon" aria-label="Copy secret" onClick={handleCopy}>
          {copied ? <Check className="text-status-success" /> : <Copy />}
        </Button>
      </div>
    </div>
  );
}
