import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

/**
 * Atualizações:
 * 1. OTA (expo-updates): o código novo chega sozinho, sem reinstalar o IPA.
 * 2. Release nativa: só é mostrada quando o iPhone está numa versão realmente
 *    mais antiga. A versão instalada vem do binário, nunca de uma constante
 *    esquecida no código.
 */

const REPO = 'ModzShi/opencode-remote';
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASE_PAGE = `https://github.com/${REPO}/releases/latest`;

export interface UpdateInfo {
  version: string;
  url: string;
  notes?: string;
  publishedAt?: string;
  kind: 'native' | 'ota';
}

export function installedVersion(): string {
  return String(Constants.expoConfig?.version ?? '0.0.0');
}

function parseVersion(value: string): number[] {
  const clean = String(value ?? '').trim().replace(/^v/i, '').split(/[+-]/)[0];
  return clean.split('.').map((part) => {
    const number = Number.parseInt(part.replace(/\D/g, ''), 10);
    return Number.isFinite(number) ? number : 0;
  });
}

/** > 0 se a for mais nova que b; 0 se iguais; < 0 se a for mais antiga. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function otaEnabled(): boolean {
  try {
    return Updates.isEnabled;
  } catch {
    return false;
  }
}

export interface OtaInfo {
  enabled: boolean;
  updateId: string | null;
  createdAt: string | null;
  embedded: boolean;
}

/** Estado do pacote JS que está rodando agora. */
export function otaInfo(): OtaInfo {
  try {
    return {
      enabled: Updates.isEnabled,
      updateId: Updates.updateId ?? null,
      createdAt: Updates.createdAt ? Updates.createdAt.toISOString() : null,
      embedded: Updates.isEmbeddedLaunch,
    };
  } catch {
    return { enabled: false, updateId: null, createdAt: null, embedded: true };
  }
}

export type OtaResult = 'none' | 'ready' | 'reloaded' | 'unavailable' | 'error';

/**
 * Verifica e baixa a atualização OTA. Se `reload` for true, reinicia o app
 * assim que o pacote estiver pronto. Nunca lança: atualização não pode virar
 * tela de erro.
 */
export async function syncOtaUpdate(reload = true): Promise<OtaResult> {
  if (!otaEnabled()) return 'unavailable';
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) return 'none';
    await Updates.fetchUpdateAsync();
    if (!reload) return 'ready';
    await Updates.reloadAsync();
    return 'reloaded';
  } catch {
    return 'error';
  }
}

export async function reloadForUpdate(): Promise<void> {
  if (!otaEnabled()) return;
  try {
    await Updates.reloadAsync();
  } catch {
    // sem atualização pendente
  }
}

/**
 * Só existe em builds antigos (sem expo-updates). A partir da 1.4.0 o OTA
 * cuida de tudo; esta checagem evita o falso positivo que abria o GitHub com
 * o app já atualizado.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (__DEV__ || otaEnabled()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const release: any = await response.json();
    const latest = String(release?.tag_name ?? '').replace(/^v/i, '');
    if (!latest) return null;
    if (compareVersions(latest, installedVersion()) <= 0) return null;

    return {
      version: latest,
      url: String(release?.html_url ?? RELEASE_PAGE),
      notes: typeof release?.body === 'string' ? release.body.slice(0, 260) : undefined,
      publishedAt: release?.published_at,
      kind: 'native',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
