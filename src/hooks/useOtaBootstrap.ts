import { useEffect } from 'react';
import { useAppStore } from '@/store';
import { otaEnabled, syncOtaUpdate } from '@/utils/updates';

let bootstrapped = false;

/**
 * Uma checagem silenciosa por abertura. Se houver pacote novo, baixa e
 * reinicia; se não houver, não mostra nada. A checagem manual fica nos Ajustes.
 */
export function useOtaBootstrap(): void {
  const autoUpdates = useAppStore((state) => state.settings.autoUpdates);

  useEffect(() => {
    if (__DEV__ || bootstrapped || autoUpdates === false || !otaEnabled()) return;
    const timer = setTimeout(() => {
      bootstrapped = true;
      void syncOtaUpdate(true);
    }, 1600);
    return () => clearTimeout(timer);
  }, [autoUpdates]);
}