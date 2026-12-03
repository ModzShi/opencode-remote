import { useEffect, useState } from 'react';
import { useAppStore } from '@/store';
import { websocket, getModelProbe as serverModelProbe, getDefaultModel as serverDefaultModel } from '@/utils/websocket';
import type { ModelOption } from '@/types';

let cache: ModelOption[] = [];
let loading: Promise<ModelOption[]> | null = null;
let probe = '';
const listeners = new Set<(models: ModelOption[]) => void>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** De onde veio a lista (ou os status HTTP quando não veio nada). */
export function getModelProbe(): string {
  return probe;
}

/** Modelo padrão do servidor, quando o PC informou. */
export function getDefaultModel(): ModelOption | null {
  return serverDefaultModel();
}

export function getModels(): ModelOption[] {
  return cache;
}

export function subscribeModels(listener: (models: ModelOption[]) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * O catálogo é global: o modelo escolhido continua valendo para a sessão.
 * Uma única passada resolve — o catálogo global já vem em paralelo dentro de
 * fetchModels, sem repetir uma pasta inválida nem travar a lista por segundos.
 */
export function refreshModels(force = false): Promise<ModelOption[]> {
  if (!force && cache.length > 0) return Promise.resolve(cache);
  if (loading) return loading;
  loading = (async () => {
    let models = await websocket.fetchModels();
    probe = serverModelProbe();

    // Só repete quando nada veio: cobre o PC terminando de subir.
    if (models.length === 0) {
      await sleep(900);
      models = await websocket.fetchModels();
      probe = serverModelProbe();
    }

    if (models.length > 0) cache = models;
    listeners.forEach((listener) => listener(cache));
    return cache;
  })()
    .catch(() => cache)
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Esquece o catálogo (troca de PC, unpair, nova sessão). */
export function resetModels(): void {
  cache = [];
  probe = '';
  listeners.forEach((listener) => listener(cache));
}

/** Lista de modelos do PC; carrega sozinho quando `enabled` fica true. */
export function useModels(enabled: boolean): ModelOption[] {
  const [models, setModels] = useState<ModelOption[]>(getModels);
  const activeSessionId = useAppStore((state) => state.activeSessionId);

  useEffect(() => subscribeModels(setModels), []);

  useEffect(() => {
    if (!enabled) return;
    // Recarrega ao reconectar e também quando a sessão/pasta ativa muda:
    // cada pasta pode expor um catálogo diferente.
    void refreshModels(true);
  }, [enabled, activeSessionId]);

  return models;
}
