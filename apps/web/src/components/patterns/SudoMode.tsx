import { apiClient } from '@/api/client';
import { Modal } from '@/components/patterns/ModalDialog';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { useToast } from '@/components/patterns/useToast';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { KeyRound, ShieldCheck } from 'lucide-react';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

const SUDO_DURATION_MS = 15 * 60 * 1000;

interface SudoContextValue {
  isActive: boolean;
  remainingSeconds: number;
  lockNow: () => void;
  requireSudo: (actionLabel: string, onConfirmed: () => void) => void;
}

const SudoContext = createContext<SudoContextValue | null>(null);

export function useSudoMode(): SudoContextValue {
  const ctx = useContext(SudoContext);
  if (!ctx) {
    throw new Error('useSudoMode must be used within SudoProvider');
  }
  return ctx;
}

export function SudoProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  const [promptOpen, setPromptOpen] = useState(false);
  const [pendingLabel, setPendingLabel] = useState('Perform sensitive action');
  const pendingActionRef = useRef<(() => void) | null>(null);

  const [method, setMethod] = useState<'password' | 'totp'>('password');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const isActive = expiresAt !== null && expiresAt > now;
  const remainingSeconds =
    isActive && expiresAt ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0;

  useEffect(() => {
    let active = true;
    void apiClient
      .getSudoStatus()
      .then((res) => {
        if (!active) return;
        if (res.active && res.remainingSeconds > 0) {
          setExpiresAt(Date.now() + res.remainingSeconds * 1000);
          setNow(Date.now());
        }
      })
      .catch(() => {
        // Ignore unauthenticated errors on /login
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= expiresAt) {
        setExpiresAt(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const lockNow = useCallback(() => {
    setExpiresAt(null);
    void apiClient.lockSudo().catch(() => {});
    toast.push(
      'Sudo Mode Locked',
      'Password or 2FA will be required for the next critical action.',
      'info',
    );
  }, [toast]);

  const requireSudo = useCallback(
    (actionLabel: string, onConfirmed: () => void) => {
      if (expiresAt !== null && expiresAt > Date.now()) {
        onConfirmed();
        return;
      }
      setPendingLabel(actionLabel);
      pendingActionRef.current = onConfirmed;
      setMethod('password');
      setPassword('');
      setOtpCode('');
      setErrorMsg(null);
      setPromptOpen(true);
    },
    [expiresAt],
  );

  const handleClose = () => {
    setPromptOpen(false);
    pendingActionRef.current = null;
    setPassword('');
    setOtpCode('');
    setErrorMsg(null);
  };

  const handleVerify = async () => {
    if (method === 'password') {
      if (password.trim().length < 4) {
        setErrorMsg('Enter your account password to continue.');
        return;
      }
    } else if (otpCode.trim().length < 6) {
      setErrorMsg('Enter the 6-digit code from your authenticator app.');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.confirmSudo(
        method === 'password' ? { password } : { totpCode: otpCode },
      );
      const ttlMs = res.remainingSeconds > 0 ? res.remainingSeconds * 1000 : SUDO_DURATION_MS;
      const nextExpiry = Date.now() + ttlMs;
      setNow(Date.now());
      setExpiresAt(nextExpiry);
      const callback = pendingActionRef.current;
      handleClose();
      toast.push('Identity Confirmed', 'Sudo Mode active for 15 minutes.');
      callback?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const value = useMemo(
    () => ({ isActive, remainingSeconds, lockNow, requireSudo }),
    [isActive, remainingSeconds, lockNow, requireSudo],
  );

  return (
    <SudoContext.Provider value={value}>
      {children}

      <Modal
        open={promptOpen}
        title="Confirm Your Identity"
        description={`Confirm your password or 2FA code to ${pendingLabel.toLowerCase()}. Once verified, you won't be asked again for 15 minutes.`}
        onClose={handleClose}
        footer={
          <>
            <Button variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            <Button variant="default" disabled={verifying} onClick={() => void handleVerify()}>
              <ShieldCheck data-icon="inline-start" className="size-4" />
              <span>{verifying ? 'Verifying...' : 'Confirm & Continue'}</span>
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleVerify();
          }}
          className="flex flex-col gap-4"
        >
          <FieldGroup>
            <Field>
              <FieldLabel>Verification Method</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={method}
                onValueChange={(val) => {
                  if (val === 'password' || val === 'totp') {
                    setMethod(val);
                    setErrorMsg(null);
                  }
                }}
              >
                <ToggleGroupItem value="password">
                  <KeyRound className="size-3.5" />
                  <span>Account Password</span>
                </ToggleGroupItem>
                <ToggleGroupItem value="totp">
                  <ShieldCheck className="size-3.5" />
                  <span>2FA Code (6-Digit)</span>
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>

            {method === 'password' ? (
              <Field data-invalid={Boolean(errorMsg) || undefined}>
                <FieldLabel htmlFor="sudo-password">Current Password</FieldLabel>
                <PasswordInput
                  id="sudo-password"
                  autoFocus
                  value={password}
                  aria-invalid={Boolean(errorMsg) || undefined}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="Enter your password"
                />
                <FieldDescription>
                  Sudo Mode expires automatically after 15 minutes of inactivity.
                </FieldDescription>
              </Field>
            ) : (
              <Field data-invalid={Boolean(errorMsg) || undefined}>
                <FieldLabel>Authenticator App Code</FieldLabel>
                <InputOTP
                  maxLength={6}
                  value={otpCode}
                  onChange={(val) => {
                    setOtpCode(val);
                    setErrorMsg(null);
                  }}
                >
                  <InputOTPGroup>
                    <InputOTPSlot index={0} />
                    <InputOTPSlot index={1} />
                    <InputOTPSlot index={2} />
                    <InputOTPSlot index={3} />
                    <InputOTPSlot index={4} />
                    <InputOTPSlot index={5} />
                  </InputOTPGroup>
                </InputOTP>
                <FieldDescription>
                  Enter the 6-digit verification code from your authenticator app.
                </FieldDescription>
              </Field>
            )}

            {errorMsg && <FieldError>{errorMsg}</FieldError>}
          </FieldGroup>
        </form>
      </Modal>
    </SudoContext.Provider>
  );
}
