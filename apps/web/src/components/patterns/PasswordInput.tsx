import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, type ReactNode, useState } from 'react';

export interface PasswordInputProps extends Omit<ComponentProps<'input'>, 'type'> {
  startAddon?: ReactNode;
  groupClassName?: string;
}

export function PasswordInput({
  startAddon,
  groupClassName,
  className,
  disabled,
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <InputGroup className={groupClassName}>
      {startAddon && <InputGroupAddon>{startAddon}</InputGroupAddon>}
      <InputGroupInput
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        className={className}
        {...props}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          size="icon-xs"
          disabled={disabled}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          title={visible ? 'Hide value' : 'Show value'}
          onClick={() => setVisible((prev) => !prev)}
        >
          {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
