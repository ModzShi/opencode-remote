import type { ConfigEntry, PluginInfo, SkillInfo } from '@/types';

/** Normaliza a resposta {data:[...]} ou uma lista crua. */
function listOf(payload: any): any[] {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload)) return payload;
  return [];
}

export function normalizeSkills(payload: any): SkillInfo[] {
  return listOf(payload)
    .filter((item) => item?.name || item?.id)
    .map((item) => ({
      id: readable(item.id ?? item.name, 'skill'),
      name: readable(item.name ?? item.id, 'skill'),
      description: readable(item.description, '') || undefined,
      autoinvoke: Boolean(item.autoinvoke ?? item.metadata?.autoinvoke),
      path: readable(item.path),
      content: readable(item.content ?? item.instructions),
    }));
}

/** Texto legível de um campo que pode vir como string, número ou objeto. */
function readable(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['description', 'name', 'label', 'title', 'path', 'url', 'message', 'status', 'state']) {
      const candidate = record[key];
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
    try {
      const encoded = JSON.stringify(value);
      if (encoded && encoded !== '{}') return encoded;
    } catch {
      // objeto circular: ignora
    }
  }
  return fallback;
}

export function normalizePlugins(payload: any): PluginInfo[] {
  return listOf(payload)
    .filter((item) => item && (item.source || item.id || item.name))
    .map((item) => ({
      id: item.id ? readable(item.id) : undefined,
      source: readable(item.source ?? item.id ?? item.name, 'plugin'),
      description: readable(item.description) || undefined,
      features: Array.isArray(item.features)
        ? item.features
            .map((feature: any) => readable(feature))
            .filter((feature: string) => Boolean(feature))
            .slice(0, 24)
        : [],
      state: readable(item.state, 'instalado'),
    }));
}

export function configEntries(payload: any): ConfigEntry[] {
  const list = Array.isArray(payload) ? payload : listOf(payload);
  return list
    .filter((item) => item?.type === 'document' || item?.type === 'directory')
    .map((item) => ({
      type: item.type,
      path: readable(item.path) || undefined,
      info: item.info ?? undefined,
    }));
}

/**
 * Acha a pasta onde ficam os agentes: ao lado do documento de configuração
 * (opencode.json) do PC, em agent/.
 */
export function agentDirectory(entries: ConfigEntry[]): string | null {
  const document = entries.find((entry) => entry.type === 'document' && entry.path);
  if (!document?.path) return null;
  const separator = document.path.includes('\\') ? '\\' : '/';
  const index = document.path.lastIndexOf(separator);
  if (index <= 0) return null;
  return `${document.path.slice(0, index)}${separator}agent`;
}

export function joinPath(directory: string, name: string): string {
  const separator = directory.includes('\\') ? '\\' : '/';
  return `${directory.replace(/[\\/]+$/, '')}${separator}${name}`;
}

/** Nome seguro para arquivo de agente. */
export function agentSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Monta o .md do subagente (frontmatter + instruções). */
export function agentMarkdown(input: { name: string; description: string; instructions: string }): string {
  const description = input.description.replace(/\s+/g, ' ').trim();
  return [
    '---',
    `description: ${JSON.stringify(description)}`,
    'mode: subagent',
    '---',
    '',
    input.instructions.trim(),
    '',
  ].join('\n');
}
