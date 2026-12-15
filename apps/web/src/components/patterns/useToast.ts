import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';

export interface ToastApi {
  push: (title: string, description?: string, tone?: 'success' | 'info' | 'error') => void;
}

export function useToast(): ToastApi {
  const push = useCallback(
    (title: string, description?: string, tone: 'success' | 'info' | 'error' = 'success') => {
      if (tone === 'info') {
        toast.info(title, { description });
        return;
      }
      if (tone === 'error') {
        toast.error(title, { description });
        return;
      }
      toast.success(title, { description });
    },
    [],
  );

  return useMemo(() => ({ push }), [push]);
}
