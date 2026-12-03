import { File } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import type { ChatAttachment, PromptFile } from '@/types';

/** O servidor aceita até 20 MB por arquivo (limite do OpenCode). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  csv: 'text/csv',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function guessMimeType(name: string, fallback = 'application/octet-stream'): string {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXTENSION[extension] ?? fallback;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readAsBase64(attachment: ChatAttachment): Promise<string> {
  try {
    const base64 = await new File(attachment.uri).base64();
    if (base64) return base64;
  } catch {
    // O seletor do iOS pode devolver um URI temporário que a API nova não
    // abre. O fallback antigo copia para o cache e lê de forma confiável.
  }

  let path = attachment.uri;
  if (/^(content|ph):/i.test(path)) {
    if (!LegacyFileSystem.cacheDirectory) {
      throw new Error(`Não consegui abrir ${attachment.name}`);
    }
    const ext = attachment.name.split('.').pop()?.replace(/[^a-z0-9]/gi, '') || 'bin';
    const dest = `${LegacyFileSystem.cacheDirectory}opencode-${Date.now()}-${attachment.id.replace(/[^a-z0-9]/gi, '')}.${ext}`;
    await LegacyFileSystem.copyAsync({ from: path, to: dest });
    path = dest;
  }

  const base64 = await LegacyFileSystem.readAsStringAsync(path, {
    encoding: LegacyFileSystem.EncodingType.Base64,
  });
  if (!base64) throw new Error(`Não consegui ler ${attachment.name}`);
  return base64;
}

/** Devolve um File local válido, copiando content://ph:// para o cache quando preciso. */
export async function resolveLocalFile(attachment: ChatAttachment): Promise<File> {
  try {
    const direct = new File(attachment.uri);
    if (direct.exists) return direct;
  } catch {
    // URI do seletor pode não ser um caminho que a API nova abre direto.
  }

  if (!/^(content|ph):/i.test(attachment.uri) || !LegacyFileSystem.cacheDirectory) {
    throw new Error(`Não consegui abrir ${attachment.name}`);
  }
  const ext = attachment.name.split('.').pop()?.replace(/[^a-z0-9]/gi, '') || 'bin';
  const dest = `${LegacyFileSystem.cacheDirectory}opencode-${Date.now()}-${attachment.id.replace(/[^a-z0-9]/gi, '')}.${ext}`;
  await LegacyFileSystem.copyAsync({ from: attachment.uri, to: dest });
  const copied = new File(dest);
  if (!copied.exists) throw new Error(`Não consegui abrir ${attachment.name}`);
  return copied;
}

/** Lê o arquivo e monta o data: URL que o PC consegue abrir. */
export async function toPromptFile(attachment: ChatAttachment): Promise<PromptFile> {
  if (attachment.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(`${attachment.name} passa de ${formatBytes(MAX_ATTACHMENT_BYTES)}`);
  }
  const base64 = attachment.base64 ?? (await readAsBase64(attachment));
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((base64.length * 3) / 4) - padding;
  if (decodedBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error(`${attachment.name} é grande demais para enviar`);
  }
  return {
    uri: `data:${attachment.mimeType || 'application/octet-stream'};base64,${base64}`,
    name: attachment.name,
  };
}
