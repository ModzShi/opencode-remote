export function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (!timestamp || diff < 0) return 'agora';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d`;
  return new Date(timestamp).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

export function clockTime(timestamp: number): string {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatCount(value: number): string {
  if (!value) return '0';
  if (value < 1000) return String(value);
  if (value < 1000000) return `${(value / 1000).toFixed(value < 10000 ? 1 : 0)}k`;
  return `${(value / 1000000).toFixed(1)}M`;
}

export function basename(path: string): string {
  if (!path) return '';
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.round((ms % 60000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function truncate(value: string, max = 90): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

/** Mostra QUALQUER valor sem cair no clássico "[object Object]". */
export function prettyValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Converte o content do OpenCode (texto, arquivo ou lista) em texto legível. */
export function toolContentText(content: unknown): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => toolContentText(item))
      .filter(Boolean)
      .join('\n\n');
  }
  if (typeof content === 'object') {
    const value = content as Record<string, unknown>;
    if (value.type === 'text' && typeof value.text === 'string') return value.text;
    if (value.type === 'file') {
      const name = value.name ?? value.uri ?? 'arquivo';
      return `[arquivo] ${String(name)}`;
    }
    if (typeof value.text === 'string') return value.text;
    if (typeof value.output === 'string') return value.output;
    return prettyValue(value);
  }
  return String(content);
}

const TOOL_LABELS: Record<string, string> = {
  bash: 'Terminal',
  shell: 'Terminal',
  edit: 'Editar arquivo',
  write: 'Criar arquivo',
  read: 'Ler arquivo',
  grep: 'Buscar no código',
  glob: 'Localizar arquivos',
  list: 'Listar arquivos',
  webfetch: 'Buscar na web',
  websearch: 'Pesquisar na web',
  task: 'Subagente',
  todowrite: 'Planejar tarefas',
  todoread: 'Ler tarefas',
  patch: 'Aplicar patch',
  skill: 'Carregar skill',
  question: 'Perguntar',
};

export function toolLabel(name: string): string {
  const clean = String(name || 'ferramenta');
  return TOOL_LABELS[clean.toLowerCase()] ?? clean;
}

/** Uma linha curta e útil para o cabeçalho da ferramenta. */
export function toolSummary(input?: string, title?: string): string {
  if (title?.trim()) return title.trim();
  if (!input?.trim()) return '';
  try {
    const value = JSON.parse(input) as Record<string, unknown>;
    for (const key of ['command', 'description', 'filePath', 'path', 'pattern', 'query', 'url', 'prompt']) {
      const candidate = value[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return truncate(candidate.replace(/\s+/g, ' ').trim(), 150);
      }
    }
  } catch {
    // entrada não é JSON; usa a primeira linha
  }
  const first = input.split(/\r?\n/).find((line) => line.trim()) ?? input;
  return truncate(first.replace(/\s+/g, ' ').trim(), 150);
}