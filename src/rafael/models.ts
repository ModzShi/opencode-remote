import { useEffect, useState } from 'react';
import { useAppStore } from '@/store';
import { websocket, getModelProbe as serverModelProbe, getDefaultModel as serverDefaultModel } from '@/utils/websocket';
import type { ModelOption } from '@/types';

let cache: ModelOption[] = [];
let loading: Promise<ModelOption[]> | null = null;
let probe = '';
let ensuringSessions: Promise<void> | null = null;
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
 * A lista de modelos depende da pasta da sessão ativa. Na primeira conexão o
 * app abre o stream antes de receber as sessões; sem esperar essa etapa,
 * /api/model respondia vazio e a lista ficava em branco até reiniciar.
 */
async function ensureSessionsLoaded(): Promise<void> {
  const state = useAppStore.getState();
  if (state.sessions.length > 0 && state.activeSessionId) return;
  if (!ensuringSessions) {
    ensuringSessions = websocket
      .fetchSessions()
      .catch(() => undefined)
      .finally(() => {
        ensuringSessions = null;
      });
  }
  await ensuringSessions;
}

export function refreshModels(force = false): Promise<ModelOption[]> {
  if (!force && cache.length > 0) return Promise.resolve(cache);
  if (loading) return loading;
  loading = (async () => {
    // Duas tentativas cobrem o intervalo em que o PC ainda está subindo a
    // sessão ativa. Só força a espera quando a lista está mesmo vazia.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await ensureSessionsLoaded();
      const models = await websocket.fetchModels();
      probe = serverModelProbe();
      if (models.length > 0) {
        cache = models;
        break;
      }
      if (attempt < 2) await sleep(1200 * (attempt + 1));
    }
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
