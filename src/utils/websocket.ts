import { UploadType } from 'expo-file-system';
import { useAppStore } from '@/store';
import { pushEnergy } from '@/rafael/signal';
import { guessMimeType, resolveLocalFile, toPromptFile } from '@/utils/attachments';
import {
  AgentOption,
  ChatAttachment,
  ConfigEntry,
  MessagePart,
  ModelOption,
  OpenCodeMessage,
  OpenCodeSession,
  PairingData,
  PendingPermission,
  PluginInfo,
  PromptFile,
  SkillInfo,
  ToolPart,
} from '@/types';
import { notifyTask, primeNotifications } from '@/utils/notifications';
import {
  agentDirectory,
  agentMarkdown,
  agentSlug,
  configEntries,
  joinPath,
  normalizePlugins,
  normalizeSkills,
} from '@/utils/library';
import { basicAuthHeader } from './base64';
import { buildSseEndpoint, exchangeDeepIaPairingToken, exchangePairingCode } from './pairing';
import { stripPersona } from '@/rafael/persona';
import { prettyValue, toolContentText, truncate } from '@/utils/format';

type MessageHandler = (message: any) => void;

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_BASE_DELAY = 1000;
const CONNECT_TIMEOUT = 15000;
/** Toda chamada HTTP tem prazo: sem isso um fetch pendurado travava a lista. */
const REQUEST_TIMEOUT = 12000;
const SEND_TIMEOUT = 30000;

/** Última falha de envio, para a tela mostrar o motivo real ao usuário. */
let lastSendError: string | null = null;

/** Pastas que o PC recusou (sessão apagada/renomeada): não insistir nelas. */
const deadLocations = new Set<string>();

export function getLastSendError(): string | null {
  return lastSendError;
}

export function clearLastSendError(): void {
  lastSendError = null;
}

function httpErrorDetail(status: number, detail: string): string {
  const body = detail.trim();
  if (status === 401) return 'O PC recusou a autenticação. Pareie o app de novo.';
  if (status === 404) {
    if (/SessionNotFound|not found/i.test(body)) return 'A sessão foi apagada no PC.';
    if (/LocationNotFound|directory/i.test(body)) return 'A pasta dessa sessão não existe mais no PC.';
    return 'O PC não encontrou essa sessão.';
  }
  if (status === 400) {
    const missing = body.match(/Missing key[^\n]*\["([^"]+)"\]/);
    if (missing) return `O PC recusou a mensagem: faltou o campo "${missing[1]}".`;
    return 'O PC recusou a mensagem enviada.';
  }
  if (status === 413) return 'O anexo é grande demais para o PC.';
  if (status >= 500) return `O OpenCode do PC falhou (HTTP ${status}).`;
  return `O PC respondeu HTTP ${status}.`;
}

function refValue(ref: any): string | undefined {
  const id = String(ref?.id ?? '');
  if (!id) return undefined;
  const providerID = String(ref?.providerID ?? '');
  const base = providerID ? providerID + '/' + id : id;
  const variant = String(ref?.variant ?? '');
  return variant ? base + '#' + variant : base;
}

/** Títulos gerados pelo PC podem vir com o bloco de contexto junto. */
function sessionTitle(input: unknown, fallback = 'Nova sessão'): string {
  const value = stripPersona(String(input ?? ''))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (value || fallback).slice(0, 120);
}

/**
 * Parse SSE (Server-Sent Events) stream.
 * Each event is separated by a blank line, data lines start with "data:".
 */
function parseSSEStream(buffer: string): { events: any[]; remaining: string } {
  const events: any[] = [];
  const parts = buffer.split('\n\n');
  const remaining = parts.pop() ?? '';

  for (const block of parts) {
    const lines = block.split('\n');
    let data = '';
    let eventType = 'message';
    let eventId = '';

    for (const line of lines) {
      if (line.startsWith('data:')) {
        data += line.slice(5).trim() + '\n';
      } else if (line.startsWith('event:')) {
        eventType = line.slice(6).trim();
      } else if (line.startsWith('id:')) {
        eventId = line.slice(3).trim();
      }
    }

    if (data.trim()) {
      try {
        events.push({
          type: eventType,
          id: eventId,
          data: JSON.parse(data.trim()),
        });
      } catch {
        // Ignore non-JSON data
      }
    }
  }

  return { events, remaining };
}

/**
 * Extract base URL and auth token from paired session.
 * Returns { baseUrl, authToken } or null if not available.
 */
function getAuthInfo(pairingData: PairingData): { baseUrl: string; authorization: string } | null {
  const token = pairingData.publicKey; // token is stored in publicKey after exchange
  if (!token) return null;

  // Base URL from endpoint (convert wss:// to https://)
  let baseUrl = pairingData.endpoint;
  if (baseUrl.startsWith('wss://')) {
    baseUrl = baseUrl.replace(/^wss:\/\//i, 'https://');
  } else if (baseUrl.startsWith('ws://')) {
    baseUrl = baseUrl.replace(/^ws:\/\//i, 'http://');
  }
  // Remove /api/event?auth_token=... if present
  baseUrl = baseUrl.split('/api/event')[0];
  baseUrl = baseUrl.replace(/\/+$/, '');

  const authorization =
    pairingData.authMode === 'deepai'
      ? `Bearer ${token}`
      : `Basic ${basicAuthHeader(token)}`;

  return { baseUrl, authorization };
}

function toolErrorText(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.message === 'string') return record.message;
    const response = record.response as Record<string, unknown> | undefined;
    if (response && typeof response.body === 'string') return response.body;
  }
  return prettyValue(value);
}

/** Atualiza uma chamada pelo ID, preservando nome, ordem e metadados. */
function applyToolEvent(
  parts: MessagePart[],
  eventType: string,
  data: Record<string, any>,
  now: number
): MessagePart[] {
  const next = [...parts];
  const callId = String(data.id ?? data.callID ?? data.toolCallID ?? '');
  const rawName = data.name ?? data.tool ?? data.toolName;
  const index = next.findIndex(
    (part) => part.type === 'tool' && callId && part.id === callId
  );
  const existing = index >= 0 ? (next[index] as ToolPart) : undefined;
  const legacyIndex =
    index >= 0
      ? index
      : next.findIndex(
          (part) =>
            part.type === 'tool' &&
            (!part.id || !callId) &&
            rawName &&
            part.name === String(rawName) &&
            (part.status === 'running' || part.status === 'streaming')
        );
  const current = legacyIndex >= 0 ? (next[legacyIndex] as ToolPart) : existing;

  const failed = eventType.endsWith('failed');
  const inputEnded = eventType.endsWith('input.ended');
  const finished =
    failed ||
    eventType.endsWith('succeeded') ||
    eventType.endsWith('success') ||
    (eventType.endsWith('ended') && !inputEnded);
  const preparing =
    eventType.endsWith('input.started') || eventType.endsWith('input.delta');
  const status: ToolPart['status'] = failed
    ? 'error'
    : finished
      ? 'done'
      : preparing
        ? 'streaming'
        : 'running';

  let input = current?.input;
  if (typeof data.delta === 'string' && eventType.endsWith('input.delta')) {
    input = (input ?? '') + data.delta;
  }
  if (typeof data.text === 'string' && eventType.endsWith('input.ended')) {
    input = data.text;
  }
  if (data.input !== undefined) input = prettyValue(data.input);

  const outputValue = data.content ?? data.output ?? data.result;
  const output =
    outputValue !== undefined && !eventType.endsWith('input.started')
      ? toolContentText(outputValue)
      : current?.output;

  const metadata =
    data.metadata && typeof data.metadata === 'object'
      ? (data.metadata as Record<string, unknown>)
      : current?.metadata;
  const titleValue = data.title ?? metadata?.title;
  const name = prettyValue(rawName ?? current?.name ?? 'ferramenta');
  const error = failed ? toolErrorText(data.error).slice(0, 12000) : current?.error;

  const nextPart: ToolPart = {
    type: 'tool',
    id: callId || current?.id,
    name,
    title: typeof titleValue === 'string' ? titleValue : current?.title,
    status,
    input: input?.slice(0, 16000),
    output: output?.slice(0, 24000),
    metadata,
    error: error || undefined,
    startedAt: current?.startedAt ?? now,
    endedAt: status === 'done' || status === 'error' ? now : current?.endedAt,
  };

  if (legacyIndex === -1) next.push(nextPart);
  else next[legacyIndex] = { ...next[legacyIndex], ...nextPart };
  return next;
}

class OpenCodeSSE {
  private xhr: XMLHttpRequest | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private messageHandlers: Set<MessageHandler> = new Set();
  private pairedSession: PairingData | null = null;
  private buffer = '';
  private generation = 0;
  private lastContentAt = new Map<string, number>();
  private pending = new Map<string, { sessionId: string; messageId: string; kind: 'text' | 'reasoning'; text: string; ordinal?: number }>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private statusByPath = new Map<string, number>();
  private lastErrorBody = '';

  /**
   * Conecta ao servidor opencode.
   * Se o pareamento ainda estiver no formato "baseUrl|code", troca o código
   * pelo token antes de abrir o SSE (funciona também para sessões persistidas).
   * Resolve `true` quando o stream abriu; `false` quando falhou.
   */
  async connect(pairingData: PairingData): Promise<boolean> {
    this.close();
    this.generation += 1;
    const generation = this.generation;
    this.pairedSession = pairingData;
    // O servidor pode ter voltado com as pastas antigas corrigidas.
    deadLocations.clear();
    this.reconnectAttempts = 0;

    const store = useAppStore.getState();
    store.setConnectionError(null);
    store.setConnectionStatus('connecting');

    let effective = pairingData;

    if (pairingData.token && pairingData.token.includes('|')) {
      const separator = pairingData.token.indexOf('|');
      const baseUrl = pairingData.token.slice(0, separator);
      const code = pairingData.token.slice(separator + 1);
      const deepIa = pairingData.authMode === 'deepai';
      const token = deepIa
        ? await exchangeDeepIaPairingToken(baseUrl, code)
        : await exchangePairingCode(baseUrl, code);

      // Outra conexão começou enquanto o token era trocado.
      if (generation !== this.generation) return false;

      if (!token) {
        store.setConnectionError(
          deepIa
            ? 'Não foi possível trocar o token do DeepAI Code. O link /pair#token= expira rápido e só funciona uma vez — gere um novo link de pareamento no DeepAI.'
            : 'Não foi possível obter o token. O link do QR expira em 5 min e só funciona uma vez — rode "opencode pair --remote" de novo.'
        );
        store.setConnectionStatus('error');
        return false;
      }

      effective = {
        ...pairingData,
        authMode: deepIa ? 'deepai' : pairingData.authMode,
        endpoint: buildSseEndpoint(baseUrl, token, deepIa ? 'deepai' : 'opencode'),
        publicKey: token,
        token: undefined,
      };
      this.pairedSession = effective;
      // Persiste o token já trocado para não reutilizar o código de uso único.
      useAppStore.getState().setPairedSession(effective);
    }

    const opened = await this.startConnection(effective.endpoint);
    if (opened) {
      void this.fetchSessions();
    }
    return opened;
  }

  /**
   * Abre o stream SSE via XMLHttpRequest (o fetch do RN não expõe response.body).
   * Resolve quando o servidor responde 2xx; segue lendo em background.
   */
  private startConnection(url: string): Promise<boolean> {
    this.closeStream();

    const generation = this.generation;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let connected = false;
      let offset = 0;

      const resolveOnce = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const markConnected = () => {
        if (connected) return;
        connected = true;
        this.reconnectAttempts = 0;
        const store = useAppStore.getState();
        store.setConnectionError(null);
        store.setConnectionStatus('connected');
      };

      const handleDrop = (message: string) => {
        if (generation !== this.generation) return;
        const store = useAppStore.getState();
        store.setConnectionError(message);
        store.setConnectionStatus('error');
        this.scheduleReconnect();
      };

      const pump = () => {
        if (generation !== this.generation) return;
        const text = this.xhr?.responseText ?? '';
        if (text.length <= offset) return;
        const chunk = text.slice(offset);
        offset = text.length;
        this.consume(chunk);
      };

      const timer = setTimeout(() => {
        if (generation !== this.generation) return;
        if (settled) return;
        resolveOnce(false);
        handleDrop('Tempo esgotado ao abrir o stream. Verifique a rede e o link do QR.');
        this.closeStream();
      }, CONNECT_TIMEOUT);

      const xhr = new XMLHttpRequest();
      this.xhr = xhr;

      xhr.onreadystatechange = () => {
        if (generation !== this.generation) return;
        if (xhr.readyState < 2) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          clearTimeout(timer);
          resolveOnce(true);
          markConnected();
        } else if (xhr.status >= 400) {
          let detail = '';
          try {
            detail = String(xhr.responseText ?? '').slice(0, 160);
          } catch {
            // ignore
          }
          clearTimeout(timer);
          resolveOnce(false);
          handleDrop(`HTTP ${xhr.status}${detail ? ` — ${detail}` : ''}`);
        }
      };

      xhr.onprogress = () => {
        if (generation !== this.generation) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          clearTimeout(timer);
          resolveOnce(true);
          markConnected();
          pump();
        }
      };

      xhr.onload = () => {
        if (generation !== this.generation) return;
        clearTimeout(timer);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolveOnce(true);
          pump();
          handleDrop('Conexão encerrada pelo servidor.');
        } else {
          resolveOnce(false);
          handleDrop(`HTTP ${xhr.status}`);
        }
      };

      xhr.onerror = () => {
        if (generation !== this.generation) return;
        clearTimeout(timer);
        resolveOnce(false);
        handleDrop('Falha de rede ao abrir o stream.');
      };

      xhr.ontimeout = () => {
        if (generation !== this.generation) return;
        clearTimeout(timer);
        resolveOnce(false);
        handleDrop('Timeout na conexão.');
      };

      try {
        const auth = this.pairedSession ? getAuthInfo(this.pairedSession) : null;
        xhr.open('GET', url);
        xhr.setRequestHeader('Accept', 'text/event-stream');
        xhr.setRequestHeader('Cache-Control', 'no-cache');
        if (auth) xhr.setRequestHeader('Authorization', auth.authorization);
        xhr.send();
      } catch (error: any) {
        clearTimeout(timer);
        resolveOnce(false);
        handleDrop(error?.message ? String(error.message) : 'Não foi possível abrir a conexão.');
      }
    });
  }

  private consume(chunk: string) {
    this.buffer = (this.buffer + chunk).replace(/\r\n/g, '\n');
    const { events, remaining } = parseSSEStream(this.buffer);
    this.buffer = remaining;

    for (const event of events) {
      this.handleMessage(event.data);
    }
  }

  private handleMessage(message: any) {
    const store = useAppStore.getState();
    const data = message?.data ?? {};
    const sessionId: string | undefined = data.sessionID;
    const created: number = message?.created ?? Date.now();
    const type = String(message?.type ?? '');

    // Só conteúdo de verdade conta para o resync pós-envio; eventos de status
    // (session.updated, session.idle…) não provam que o texto chegou à tela.
    if (
      sessionId &&
      /^(message\.|session\.(text|reasoning|tool|step|execution|message|permission))/.test(type)
    ) {
      this.lastContentAt.set(sessionId, Date.now());
    }

    switch (message?.type) {
      case 'server.connected':
        store.setConnectionStatus('connected');
        break;

      case 'session.created': {
        const session = data.session ?? data.info;
        if (session?.id) {
          store.addSession({
            id: session.id,
            name: sessionTitle(session.title),
            status: 'idle',
            workingDirectory: session.location?.directory ?? '',
            lastActivity: session.time?.updated ?? created,
          });
        }
        break;
      }

      case 'session.renamed':
        if (sessionId && data.title) {
          store.updateSession(sessionId, { name: sessionTitle(data.title), lastActivity: created });
        }
        break;

      case 'session.deleted':
        if (sessionId) store.removeSession(sessionId);
        break;

      case 'session.inbox.enqueued': {
        const item = data.item;
        const text = item?.payload?.text;
        if (sessionId && item?.type === 'user' && typeof text === 'string') {
          store.upsertMessage(sessionId, {
            id: data.inboxID ?? `user_${created}`,
            sessionId,
            role: 'user',
            content: stripPersona(text),
            timestamp: created,
            parts: [{ type: 'text', text: stripPersona(text) }],
          });
          store.updateSession(sessionId, { lastActivity: created });
        }
        break;
      }

      case 'session.execution.started':
        if (sessionId) {
          store.updateSession(sessionId, { status: 'running', lastActivity: created });
          primeNotifications();
        }
        break;

      case 'session.execution.interrupted':
        if (sessionId) this.markSessionInterrupted(sessionId);
        break;

      case 'session.execution.succeeded':
        if (sessionId) {
          store.updateSession(sessionId, { status: 'idle', lastActivity: created });
          const name = store.sessions.find((item) => item.id === sessionId)?.name;
          void notifyTask(
            `done:${sessionId}`,
            'Tarefa concluída',
            name ? `${name} terminou no PC.` : 'O agente terminou no PC.'
          );
        }
        break;

      case 'session.execution.failed':
        if (sessionId) {
          store.setPendingPermission(null);
          store.updateSession(sessionId, { status: 'error' });
          const messageId = data.assistantMessageID;
          if (messageId) {
            store.patchMessage(sessionId, messageId, () => ({
              streaming: false,
              error: data.error?.message ?? data.message ?? 'A execução falhou no servidor.',
            }));
          }
          void notifyTask(
            `fail:${sessionId}`,
            'Tarefa falhou',
            data.error?.message ?? data.message ?? 'A execução falhou no PC.'
          );
        }
        break;

      case 'permission.asked':
      case 'permission.updated': {
        const request = data?.id ? data : data?.permission ?? data?.request;
        const id = request?.id ?? data?.permissionID ?? data?.requestID;
        if (!id) break;
        store.setPendingPermission({
          id: String(id),
          sessionID: String(request?.sessionID ?? data?.sessionID ?? sessionId ?? ''),
          action: String(request?.action ?? data?.action ?? data?.title ?? 'usar uma ferramenta'),
          resources: Array.isArray(request?.resources)
            ? request.resources.map((item: any) => prettyValue(item))
            : Array.isArray(data?.resources)
              ? data.resources.map((item: any) => prettyValue(item))
              : [],
          message: request?.message ?? data?.message,
          save: Array.isArray(request?.save) ? request.save.map((item: any) => prettyValue(item)) : undefined,
        });
        void notifyTask(
          `ask:${id}`,
          'O agente precisa de você',
          `Pedido de permissão: ${String(request?.action ?? data?.action ?? data?.title ?? 'usar uma ferramenta')}`
        );
        break;
      }

      case 'permission.replied': {
        const current = store.pendingPermission;
        const id = data?.id ?? data?.requestID ?? data?.permissionID;
        if (current && (!id || current.id === String(id))) store.setPendingPermission(null);
        break;
      }

      case 'session.step.started':
        if (sessionId && data.assistantMessageID) {
          this.ensureAssistant(sessionId, data.assistantMessageID, created, {
            model: data.model?.id,
            agent: data.agent,
          });
        }
        break;

      case 'session.step.ended':
        if (sessionId && data.assistantMessageID) {
          this.flushPending();
          store.patchMessage(sessionId, data.assistantMessageID, () => ({
            streaming: false,
            tokens: data.tokens,
            cost: data.cost,
          }));
        }
        break;

      case 'session.text.started':
        if (sessionId && data.assistantMessageID) {
          this.ensureAssistant(sessionId, data.assistantMessageID, created);
          store.patchMessage(sessionId, data.assistantMessageID, () => ({ streaming: true }));
        }
        break;

      case 'session.text.delta':
        if (sessionId && data.assistantMessageID && typeof data.delta === 'string') {
          this.ensureAssistant(sessionId, data.assistantMessageID, created);
          this.queueDelta(
            sessionId,
            data.assistantMessageID,
            'text',
            data.delta,
            typeof data.ordinal === 'number' ? data.ordinal : undefined
          );
          pushEnergy(data.delta.length);
        }
        break;

      case 'session.text.ended':
        if (sessionId && data.assistantMessageID) {
          this.flushPending();
          const finalText = typeof data.text === 'string' ? data.text : null;
          const ordinal = typeof data.ordinal === 'number' ? data.ordinal : undefined;
          store.patchMessage(sessionId, data.assistantMessageID, (current) => {
            if (finalText === null) return { streaming: false };
            const parts = [...(current.parts ?? [])];
            let index = -1;
            if (ordinal !== undefined) {
              index = parts.findIndex((part) => part.type === 'text' && part.ordinal === ordinal);
            } else {
              for (let i = parts.length - 1; i >= 0; i -= 1) {
                if (parts[i].type === 'text') {
                  index = i;
                  break;
                }
              }
            }
            if (index === -1) parts.push({ type: 'text', text: finalText, ordinal });
            else parts[index] = { ...parts[index], text: finalText, ordinal } as MessagePart;
            const content = parts
              .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
              .map((part) => part.text)
              .join('\n\n');
            return { content, parts };
          });
        }
        break;

      case 'session.reasoning.delta':
        if (sessionId && data.assistantMessageID && typeof data.delta === 'string') {
          this.ensureAssistant(sessionId, data.assistantMessageID, created);
          this.queueDelta(
            sessionId,
            data.assistantMessageID,
            'reasoning',
            data.delta,
            typeof data.ordinal === 'number' ? data.ordinal : undefined
          );
          pushEnergy(data.delta.length * 0.35);
        }
        break;

      case 'session.reasoning.ended':
        if (sessionId && data.assistantMessageID && typeof data.text === 'string') {
          this.flushPending();
          const ordinal = typeof data.ordinal === 'number' ? data.ordinal : undefined;
          store.patchMessage(sessionId, data.assistantMessageID, (current) => {
            const parts = [...(current.parts ?? [])];
            let index = -1;
            if (ordinal !== undefined) {
              index = parts.findIndex((part) => part.type === 'reasoning' && part.ordinal === ordinal);
            } else {
              for (let i = parts.length - 1; i >= 0; i -= 1) {
                if (parts[i].type === 'reasoning') {
                  index = i;
                  break;
                }
              }
            }
            const reasoning = { type: 'reasoning' as const, text: data.text as string, ordinal };
            if (index === -1) parts.push(reasoning);
            else parts[index] = { ...parts[index], ...reasoning };
            return { parts };
          });
        }
        break;

      case 'session.usage.updated':
        if (sessionId) {
          store.updateSession(sessionId, { cost: data.cost, tokens: data.tokens });
        }
        break;

      case 'session.tool.input.started':
      case 'session.tool.input.delta':
      case 'session.tool.input.ended':
      case 'session.tool.called':
      case 'session.tool.progress':
      case 'session.tool.success':
      case 'session.tool.failed':
      case 'session.tool.started':
      case 'session.tool.updated':
      case 'session.tool.ended':
      case 'session.tool.succeeded': {
        if (!sessionId) break;
        const messageId = data.assistantMessageID;
        if (!messageId) {
          store.addTerminalOutput({
            type: 'stdout',
            data: typeof data === 'string' ? data : JSON.stringify(data),
            timestamp: created,
          });
          break;
        }
        this.ensureAssistant(sessionId, messageId, created);
        store.patchMessage(sessionId, messageId, (current) => ({
          parts: applyToolEvent(current.parts ?? [], message?.type ?? '', data, created),
        }));
        break;
      }

      case 'session.skill.activated': {
        if (!sessionId) break;
        const messageId = data.assistantMessageID;
        if (!messageId) break;
        const name = prettyValue(data.name ?? data.skill ?? 'skill');
        this.ensureAssistant(sessionId, messageId, created);
        store.patchMessage(sessionId, messageId, (current) => {
          const parts = [...(current.parts ?? [])];
          if (parts.some((part) => part.type === 'skill' && part.name === name)) return {};
          parts.push({
            type: 'skill',
            id: data.skill ? String(data.skill) : undefined,
            name,
            text: toolContentText(data.text ?? ''),
          });
          return { parts };
        });
        break;
      }

      default:
        break;
    }

    this.messageHandlers.forEach((handler) => handler(message));
  }

  /** Garante que a mensagem do assistente existe antes de receber deltas. */
  private ensureAssistant(
    sessionId: string,
    messageId: string,
    created: number,
    extra?: { model?: string; agent?: string }
  ) {
    const state = useAppStore.getState();
    const exists = state.messages[sessionId]?.some((item) => item.id === messageId);
    if (exists) return;

    state.upsertMessage(sessionId, {
      id: messageId,
      sessionId,
      role: 'assistant',
      content: '',
      timestamp: created,
      parts: [],
      streaming: true,
      model: extra?.model,
      agent: extra?.agent,
    });
  }

  /** Agrupa deltas de streaming para não re-renderizar a cada token. */
  private queueDelta(
    sessionId: string,
    messageId: string,
    kind: 'text' | 'reasoning',
    delta: string,
    ordinal?: number
  ) {
    const key = `${sessionId}|${messageId}|${kind}|${ordinal ?? ''}`;
    const pending = this.pending.get(key);
    if (pending) pending.text += delta;
    else this.pending.set(key, { sessionId, messageId, kind, text: delta, ordinal });

    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => this.flushPending(), 56);
  }

  private flushPending() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pending.size === 0) return;

    const batch = [...this.pending.values()];
    this.pending.clear();
    const store = useAppStore.getState();

    for (const item of batch) {
      store.appendPart(item.sessionId, item.messageId, item.kind, item.text, item.ordinal);
    }
  }

  private scheduleReconnect() {
    if (!this.pairedSession) return;

    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      useAppStore.getState().setConnectionStatus('error');
      return;
    }

    const delay = RECONNECT_BASE_DELAY * Math.pow(2, this.reconnectAttempts);
    this.reconnectAttempts += 1;

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.pairedSession) {
        void this.connect(this.pairedSession);
      }
    }, delay);
  }

  private async request(
    path: string,
    init?: RequestInit,
    quiet = false,
    timeoutMs = REQUEST_TIMEOUT
  ): Promise<any | null> {
    const auth = this.pairedSession ? getAuthInfo(this.pairedSession) : null;
    if (!auth) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    this.lastErrorBody = '';

    try {
      const response = await fetch(`${auth.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          ...(init?.headers as Record<string, string> | undefined),
          Authorization: auth.authorization,
        },
      });

      this.statusByPath.set(path, response.status);
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        this.lastErrorBody = detail;
        if (!quiet) {
          console.error(`[opencode] ${init?.method ?? 'GET'} ${path} → ${response.status}`, detail.slice(0, 200));
        }
        return null;
      }

      if (response.status === 204) return {};
      const body = await response.text();
      if (!body) return {};
      try {
        return JSON.parse(body);
      } catch {
        return {};
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const aborted = controller.signal.aborted || /abort/i.test(message);
      console.error(
        `[opencode] ${init?.method ?? 'GET'} ${path} falhou:`,
        aborted ? `tempo esgotado (${timeoutMs}ms)` : error
      );
      this.statusByPath.set(path, 0);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Envia o prompt para uma sessão específica com prazo maior. */
  private async postPrompt(target: string, body: Record<string, unknown>): Promise<any | null> {
    return this.request(
      `/api/session/${target}/prompt`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      false,
      SEND_TIMEOUT
    );
  }

  /**
   * Lista os modelos que o OpenCode do PC tem.
   * O servidor novo publica o catálogo em /api/model ({ data: Model.Info[] })
   * e os nomes dos provedores em /api/provider. Versões antigas trazem os
   * modelos dentro de /api/config/providers ou /api/provider.
   */
  async fetchModels(): Promise<ModelOption[]> {
    const state = useAppStore.getState();
    const directory = state.sessions.find((item) => item.id === state.activeSessionId)?.workingDirectory ?? '';
    const usable = Boolean(directory) && !deadLocations.has(directory);
    const suffix = usable ? `?location[directory]=${encodeURIComponent(directory)}` : '';

    // Catálogo da pasta da sessão e catálogo global em paralelo. Antes o
    // global só vinha depois de três tentativas na pasta: uma pasta apagada
    // no PC (404) deixava a lista vazia e o app travado por segundos.
    const requests: Promise<any>[] = [
      this.request('/api/provider', undefined, true),
      this.request('/api/model', undefined, true),
      this.request('/api/model/default', undefined, true),
    ];
    if (suffix) {
      requests.push(
        this.request(`/api/provider${suffix}`, undefined, true),
        this.request(`/api/model${suffix}`, undefined, true),
        this.request(`/api/model/default${suffix}`, undefined, true)
      );
    }

    const [globalProviders, globalModels, globalDefault, scopedProviders, scopedModels, scopedDefault] =
      await Promise.all(requests);

    const providerNames = new Map<string, string>();
    for (const payload of [globalProviders, scopedProviders]) {
      for (const provider of Array.isArray(payload?.data) ? payload.data : []) {
        if (provider?.id) providerNames.set(String(provider.id), String(provider.name ?? provider.id));
      }
    }

    const scopedStatus = suffix ? this.statusByPath.get(`/api/model${suffix}`) ?? 0 : 0;
    if (suffix && (scopedStatus === 404 || scopedStatus === 410)) deadLocations.add(directory);

    const scoped = normalizeModels(scopedModels, providerNames);
    applyDefaultModel(scoped.length > 0 ? scopedDefault?.data : globalDefault?.data, providerNames);

    let models = mergeModels(scoped, normalizeModels(globalModels, providerNames));
    if (models.length > 0) {
      modelProbe = scoped.length > 0
        ? `${models.length} modelos em /api/model (${directory})`
        : `${models.length} modelos em /api/model (global)`;
      return models;
    }

    // Servidores antigos publicam o catálogo dentro da config.
    for (const path of ['/api/config/providers', '/api/config']) {
      const [scopedPayload, globalPayload] = await Promise.all([
        suffix ? this.request(`${path}${suffix}`, undefined, true) : Promise.resolve(null),
        this.request(path, undefined, true),
      ]);
      models = mergeModels(
        normalizeModels(scopedPayload, providerNames),
        normalizeModels(globalPayload, providerNames)
      );
      if (models.length > 0) {
        modelProbe = `${models.length} modelos em ${path}`;
        return models;
      }
    }

    modelProbe = [
      `/api/model → ${this.statusByPath.get(`/api/model${suffix}`) ?? this.statusByPath.get('/api/model') ?? 0}`,
      `/api/provider → ${this.statusByPath.get(`/api/provider${suffix}`) ?? this.statusByPath.get('/api/provider') ?? 0}`,
    ].join(' · ');
    return [];
  }
  /** Lista as sessões do servidor e ativa a mais recente. */
  async fetchSessions(): Promise<void> {
    const payload = await this.request('/api/session');
    if (!payload) return;

    const raw = Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : [];

    const sessions: OpenCodeSession[] = raw
      .filter((item: any) => item && typeof item.id === 'string')
      .map((item: any) => ({
        id: item.id as string,
        name: sessionTitle(item.title, 'Sessão sem título'),
        status: 'idle' as const,
        workingDirectory: item.location?.directory ?? '',
        lastActivity: item.time?.updated ?? Date.now(),
        agent: typeof item.agent === 'string' ? item.agent : undefined,
        model: item.model?.id
          ? `${[item.model.providerID, item.model.id].filter(Boolean).join('/')}${
              item.model.variant ? `#${item.model.variant}` : ''
            }`
          : undefined,
      }))
      .sort((a: OpenCodeSession, b: OpenCodeSession) => b.lastActivity - a.lastActivity);

    const store = useAppStore.getState();
    store.setSessions(sessions);

    const current = store.activeSessionId;
    const stillExists = current ? sessions.some((item) => item.id === current) : false;

    if (!stillExists && sessions.length > 0) {
      store.setActiveSession(sessions[0].id);
      void this.fetchMessages(sessions[0].id);
    } else if (stillExists && current) {
      void this.fetchMessages(current);
    }
  }

  /** Carrega o histórico real: { data: [{ type: 'user' | 'assistant' | 'idle' }] }. */
  async fetchMessages(sessionId: string): Promise<void> {
    const payload = await this.request(`/api/session/${sessionId}/message`);
    if (!payload) return;

    const raw: any[] = Array.isArray(payload.data) ? payload.data : [];
    const messages: OpenCodeMessage[] = [];

    for (const item of raw) {
      if (!item || typeof item.id !== 'string' || item.type === 'idle') continue;
      const timestamp: number = item.time?.created ?? Date.now();

      if (item.type === 'user') {
        const text = typeof item.text === 'string' ? item.text : '';
        if (!text) continue;
        messages.push({
          id: item.id,
          sessionId,
          role: 'user',
          content: text,
          timestamp,
          parts: [{ type: 'text', text }],
        });
        continue;
      }

      if (item.type === 'skill') {
        messages.push({
          id: item.id,
          sessionId,
          role: 'assistant',
          content: '',
          timestamp,
          parts: [{
            type: 'skill',
            id: item.skill ? String(item.skill) : undefined,
            name: prettyValue(item.name ?? item.skill ?? 'Skill'),
            text: typeof item.text === 'string' ? item.text : '',
          }],
        });
        continue;
      }

      if (item.type === 'shell') {
        const command = typeof item.command === 'string' ? item.command : '';
        const output = toolContentText(item.output ?? item.text ?? '');
        messages.push({
          id: item.id,
          sessionId,
          role: 'assistant',
          content: '',
          timestamp,
          parts: [{
            type: 'tool',
            name: 'shell',
            title: command ? truncate(command, 150) : 'Comando do shell',
            status: output ? 'done' : 'running',
            input: command,
            output,
            startedAt: timestamp,
            endedAt: output ? timestamp : undefined,
          }],
        });
        continue;
      }

      if (item.type !== 'assistant') continue;

      const parts: MessagePart[] = [];
      for (const part of Array.isArray(item.content) ? item.content : []) {
        if (!part) continue;
        const ordinal = typeof part.ordinal === 'number' ? part.ordinal : undefined;
        if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          parts.push({ type: 'text', text: part.text, ordinal });
        } else if (part.type === 'reasoning' && typeof part.text === 'string' && part.text.trim()) {
          parts.push({ type: 'reasoning', text: part.text, ordinal });
        } else if (part.type === 'skill') {
          parts.push({
            type: 'skill',
            id: part.id ? String(part.id) : part.skill ? String(part.skill) : undefined,
            name: prettyValue(part.name ?? part.skill ?? 'Skill'),
            text: toolContentText(part.text ?? part.content ?? ''),
            ordinal,
          });
        } else if (part.type === 'tool') {
          const state = part.state ?? {};
          const status =
            state.status === 'error'
              ? 'error'
              : state.status === 'completed'
                ? 'done'
                : state.status === 'streaming'
                  ? 'streaming'
                  : part.state
                    ? 'running'
                    : 'done';
          const contentValue = state.content ?? state.output;
          const metadata =
            state.metadata && typeof state.metadata === 'object'
              ? (state.metadata as Record<string, unknown>)
              : undefined;
          const titleValue = state.title ?? metadata?.title;
          parts.push({
            type: 'tool',
            id: part.id ? String(part.id) : part.callID ? String(part.callID) : undefined,
            name: prettyValue(part.tool ?? part.name ?? 'ferramenta'),
            title: typeof titleValue === 'string' ? titleValue : undefined,
            status,
            input: state.input !== undefined ? prettyValue(state.input) : undefined,
            output: contentValue !== undefined ? toolContentText(contentValue) : undefined,
            metadata,
            error: state.error ? toolErrorText(state.error) : undefined,
            startedAt: typeof state.time?.start === 'number' ? state.time.start : undefined,
            endedAt: typeof state.time?.end === 'number' ? state.time.end : undefined,
            ordinal,
          });
        }
      }

      const content = parts
        .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
        .map((part) => part.text)
        .join('\n\n');

      messages.push({
        id: item.id,
        sessionId,
        role: 'assistant',
        content,
        timestamp,
        parts,
        streaming: false,
        model: item.model?.id,
        agent: item.agent,
        cost: item.cost,
        tokens: item.tokens,
        error: item.error?.message,
      });
    }

    messages.sort((a, b) => a.timestamp - b.timestamp);
    useAppStore.getState().setMessages(sessionId, messages);
  }

  /**
   * Interrompe a tarefa em execução no PC. Devolve null quando o servidor
   * não respondeu e false quando não havia nada rodando.
   */
  async interruptSession(sessionId: string): Promise<boolean | null> {
    if (!sessionId) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const payload = await this.request(`/api/session/${sessionId}/interrupt`, {
      method: 'POST',
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (payload === null) return null;
    if (payload.interrupted === true) {
      this.markSessionInterrupted(sessionId);
      return true;
    }
    return false;
  }

  /** Para o agente e fecha o streaming local sem esperar o próximo evento. */
  private markSessionInterrupted(sessionId: string) {
    const store = useAppStore.getState();
    store.updateSession(sessionId, { status: 'idle', lastActivity: Date.now() });
    const permission = store.pendingPermission;
    if (permission && (!permission.sessionID || permission.sessionID === sessionId)) {
      store.setPendingPermission(null);
    }
    for (const message of store.messages[sessionId] ?? []) {
      if (message.streaming) {
        store.patchMessage(sessionId, message.id, () => ({ streaming: false, interrupted: true }));
      }
    }
  }

  /**
   * Sobe os arquivos direto do armazenamento do celular para o PC usando
   * upload binário nativo (sem base64 gigante na memória). Devolve refs
   * media:<hash> prontas para o prompt, ou null se o servidor não aceitar.
   */
  async uploadAttachments(
    attachments: ChatAttachment[],
    sessionId: string
  ): Promise<PromptFile[] | null> {
    if (!sessionId || attachments.length === 0) return null;
    const auth = this.pairedSession ? getAuthInfo(this.pairedSession) : null;
    if (!auth) return null;

    const uploaded = await Promise.all(
      attachments.map(async (attachment): Promise<PromptFile | null> => {
        try {
          const file = await resolveLocalFile(attachment);
          const mime = attachment.mimeType || guessMimeType(attachment.name);
          const query = new URLSearchParams({
            sessionID: sessionId,
            name: attachment.name || 'anexo',
          });
          const response = await file.upload(
            `${auth.baseUrl}/api/experimental/blob?${query.toString()}`,
            {
              httpMethod: 'POST',
              uploadType: UploadType.BINARY_CONTENT,
              sessionType: 'foreground',
              headers: {
                Authorization: auth.authorization,
                'Content-Type': mime,
              },
              mimeType: mime,
            }
          );
          if (response.status < 200 || response.status >= 300) {
            console.error(`[opencode] upload ${attachment.name} → ${response.status}`);
            return null;
          }
          const payload = JSON.parse(response.body || '{}');
          const id = String(payload?.data?.id ?? '');
          if (!id) return null;
          return { uri: `media:${id}`, name: attachment.name };
        } catch (error) {
          console.error(`[opencode] upload ${attachment.name} falhou:`, error);
          return null;
        }
      })
    );
    return uploaded.every((item): item is PromptFile => item !== null) ? uploaded : null;
  }

  /**
   * Sobe o conteúdo bruto para o PC e devolve uma referência media:<hash>.
   * É o caminho que realmente grava os bytes do celular no servidor;
   * o data: URL fica como fallback para servidores antigos.
   */
  private async uploadBlobAttachment(file: PromptFile, sessionId: string): Promise<PromptFile | null> {
    const auth = this.pairedSession ? getAuthInfo(this.pairedSession) : null;
    if (!auth) return null;
    const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(file.uri);
    if (!match) return null;
    const mime = match[1] || 'application/octet-stream';
    const bytes = base64Bytes(match[2]);
    if (!bytes || bytes.length === 0) return null;

    const query = new URLSearchParams({
      sessionID: sessionId,
      name: file.name || 'anexo',
    });
    try {
      const response = await fetch(`${auth.baseUrl}/api/experimental/blob?${query.toString()}`, {
        method: 'POST',
        headers: {
          Authorization: auth.authorization,
          'Content-Type': mime,
        },
        // O fetch do React Native envia Uint8Array como corpo binário; a
        // tipagem do RequestInit é que só declara string/Blob.
        body: bytes as unknown as Blob,
      });
      if (!response.ok) {
        console.error(`[opencode] upload ${file.name} → ${response.status}`);
        return null;
      }
      const payload = await response.json().catch(() => null);
      const id = String(payload?.data?.id ?? '');
      if (!id) return null;
      return { uri: `media:${id}`, name: file.name };
    } catch (error) {
      console.error(`[opencode] upload ${file.name} falhou:`, error);
      return null;
    }
  }

  /**
   * Send a prompt/message to a session via HTTP POST.
   * Uses /api/session/:sessionID/prompt endpoint (body: { text }).
   */
  async sendCommand(
    command: string,
    sessionId: string,
    files?: PromptFile[],
    attachmentSources?: ChatAttachment[]
  ): Promise<boolean> {
    if (!sessionId) return false;

    const text = typeof command === 'string' ? command : '';
    lastSendError = null;

    const inlineBody: Record<string, unknown> = { text };
    if (files && files.length > 0) inlineBody.files = files;

    // Para anexos, primeiro grava os bytes no PC (blob). Além de tirar o base64
    // gigante do corpo do prompt, isso garante que o arquivo exista do lado do
    // servidor. Se o PC não tiver o endpoint, cai no envio inline.
    let blobFiles: PromptFile[] | null = null;
    if (files && files.length > 0) {
      const uploaded = await Promise.all(
        files.map((file) => this.uploadBlobAttachment(file, sessionId))
      );
      if (uploaded.every((item): item is PromptFile => item !== null)) blobFiles = uploaded;
    }
    const body: Record<string, unknown> = blobFiles
      ? { ...inlineBody, files: blobFiles }
      : inlineBody;

    let target = sessionId;
    let payload = await this.postPrompt(target, body);
    let status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;

    // Sessão apagada/reiniciada no PC: uma segunda tentativa na mesma sessão
    // e, se continuar 404/410, reenvia para outra sessão válida ou cria uma.
    if (payload === null && (status === 404 || status === 410)) {
      payload = await this.postPrompt(target, body);
      status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;
    }

    if (payload === null && (status === 404 || status === 410)) {
      const previous = target;
      await this.fetchSessions();
      const store = useAppStore.getState();
      let nextId = store.activeSessionId;
      if (!nextId || nextId === previous) {
        nextId = store.sessions.find((session) => session.id !== previous)?.id ?? null;
      }
      if (nextId === previous) nextId = null;
      if (!nextId) nextId = await this.createSession();
      if (!nextId) {
        lastSendError = 'A sessão atual foi apagada no PC e não consegui criar outra.';
        return false;
      }

      target = nextId;

      // Refs media: só valem para a sessão antiga — reenvia os bytes inline.
      let switchedBody: Record<string, unknown> = { text };
      if (files && files.length > 0 && attachmentSources?.length) {
        try {
          switchedBody = { ...inlineBody, files: await Promise.all(attachmentSources.map(toPromptFile)) };
        } catch (error) {
          console.error('[opencode] anexo inline ao trocar de sessão falhou:', error);
        }
      }

      payload = await this.postPrompt(target, switchedBody);
      status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;
      if (payload === null) {
        payload = await this.postPrompt(target, switchedBody);
        status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;
      }

      const app = useAppStore.getState();
      app.setActiveSession(target);
      void this.fetchMessages(target);
    }

    // Se o envio com refs de blob falhou, tenta os bytes inline (servidores
    // que ainda não aceitam media:) e, por último, o endpoint legado.
    if (payload === null && blobFiles) {
      payload = await this.postPrompt(target, inlineBody);
      status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;
    }

    // Servidor recusou as referências media:<hash>: converte para data: URL
    // e tenta de novo antes de cair no endpoint legado.
    if (payload === null && files && files.length > 0 && attachmentSources?.length) {
      const allMedia = files.every((file) => file.uri.startsWith('media:'));
      if (allMedia) {
        try {
          const inline = await Promise.all(attachmentSources.map(toPromptFile));
          payload = await this.postPrompt(target, { ...inlineBody, files: inline });
          status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;
        } catch (error) {
          console.error('[opencode] fallback inline do anexo falhou:', error);
        }
      }
    }

    // Último recurso: o texto sozinho não pode se perder por causa do anexo.
    if (payload === null && status === 400 && files && files.length > 0) {
      payload = await this.postPrompt(target, { text });
      status = this.statusByPath.get(`/api/session/${target}/prompt`) ?? 0;
    }

    // Compatibilidade com servidores antigos: o endpoint /message recebe
    // `parts`. Inclui os anexos — antes o fallback mandava só o texto, e os
    // arquivos escolhidos no celular nunca chegavam ao PC.
    if (
      payload === null &&
      (status === 404 || status === 405 || (status === 400 && files && files.length > 0))
    ) {
      const parts: Record<string, unknown>[] = [{ type: 'text', text }];
      for (const file of files ?? []) {
        parts.push({
          type: 'file',
          mime: dataUriMime(file.uri) ?? 'application/octet-stream',
          url: file.uri,
          filename: file.name,
        });
      }
      payload = await this.request(`/api/session/${target}/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parts }),
      });
      status = this.statusByPath.get(`/api/session/${target}/message`) ?? 0;
    }

    if (payload === null) {
      lastSendError =
        status === 0
          ? 'O PC não respondeu a tempo. Verifique se o OpenCode está aberto.'
          : httpErrorDetail(status, this.lastErrorBody);
      return false;
    }

    lastSendError = null;

    // Se o SSE ficar mudo, busca o histórico para o texto não desaparecer.
    const sentAt = Date.now();
    const resync = () => {
      if ((this.lastContentAt.get(target) ?? 0) >= sentAt) return;
      void this.fetchMessages(target);
    };
    setTimeout(resync, 1400);
    setTimeout(resync, 4200);
    return true;
  }

  /**
   * Troca o modelo da sessão no PC. Vale para os próximos prompts e é o único
   * jeito de escolher o modelo: /prompt não aceita o campo "model".
   */
  async setSessionModel(
    sessionId: string,
    model: Pick<ModelOption, 'value' | 'providerID' | 'modelID'> & { variant?: string }
  ): Promise<boolean> {
    if (!sessionId || !model.value) return false;
    const slash = model.value.indexOf('/');
    const providerID = model.providerID ?? (slash > 0 ? model.value.slice(0, slash) : '');
    const raw = model.modelID ?? (slash > 0 ? model.value.slice(slash + 1) : model.value);
    const id = raw.split('#')[0];
    const variant = model.variant ?? (raw.includes('#') ? raw.split('#')[1] : undefined);
    if (!providerID || !id) return false;

    const ref: Record<string, string> = { providerID, id };
    if (variant) ref.variant = variant;

    const payload = await this.request(`/api/session/${sessionId}/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: ref }),
    });

    return payload !== null;
  }

  /** Responde um pedido de permissão (rodar comando, editar arquivo...). */
  async replyPermission(
    sessionId: string,
    requestId: string,
    decision: 'once' | 'always' | 'reject'
  ): Promise<boolean> {
    if (!sessionId || !requestId) return false;

    const payload = await this.request(`/api/session/${sessionId}/permission/${requestId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    });
    if (payload !== null) return true;
    // Servidores antigos usam outro caminho e o campo "response".
    const legacy = await this.request(`/api/session/${sessionId}/permissions/${requestId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ response: decision }),
    });
    return legacy !== null;
  }

  getDefaultModel(): ModelOption | null {
    return defaultModel;
  }

  /** Skills disponíveis no PC (projeto + globais). */
  async fetchSkills(): Promise<SkillInfo[]> {
    const payload = await this.request('/api/skill', undefined, true);
    return normalizeSkills(payload);
  }

  /** Plugins instalados no OpenCode do PC. */
  async fetchPlugins(): Promise<PluginInfo[]> {
    const payload = await this.request('/api/plugin', undefined, true);
    return normalizePlugins(payload);
  }

  /** Descobre onde ficam os arquivos de configuração (para criar agentes). */
  async fetchConfigEntries(): Promise<ConfigEntry[]> {
    const payload = await this.request('/api/config', undefined, true);
    return configEntries(payload);
  }

  /** Cria um subagente em agent/<nome>.md ao lado da configuração do PC. */
  async createSubagent(input: {
    name: string;
    description: string;
    instructions: string;
  }): Promise<{ ok: boolean; path?: string; error?: string }> {
    const entries = await this.fetchConfigEntries();
    const directory = agentDirectory(entries);
    if (!directory) {
      return { ok: false, error: 'Não achei a pasta de configuração do OpenCode no PC' };
    }
    const slug = agentSlug(input.name);
    if (!slug) return { ok: false, error: 'Escolha um nome com letras ou números' };
    const path = joinPath(directory, `${slug}.md`);
    const encoded = encodeURIComponent(path);
    const existing = await this.request(`/api/fs/read/${encoded}`, undefined, true);
    if (existing !== null) {
      return { ok: false, error: `Já existe um subagente em ${path}. Escolha outro nome.` };
    }
    const payload = await this.request(`/api/experimental/fs/write?path=${encoded}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: agentMarkdown(input),
    });
    if (payload === null) {
      return { ok: false, error: 'O PC não deixou escrever na pasta de agentes' };
    }
    return { ok: true, path };
  }

  /** Todos os agentes, inclusive subagentes (para a biblioteca). */
  async fetchAllAgents(): Promise<AgentOption[]> {
    const payload = await this.request('/api/agent', undefined, true);
    const list: any[] = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
    return list
      .filter((agent) => agent?.id)
      .map((agent) => ({
        id: String(agent.id),
        label: String(agent.name ?? agent.id),
        description: agent.description ? String(agent.description) : undefined,
        mode: agent.mode === 'subagent' || agent.mode === 'primary' || agent.mode === 'all' ? agent.mode : undefined,
      }));
  }

  /** Agentes principais do PC (build tem ferramentas, plan só lê). */
  async fetchAgents(): Promise<AgentOption[]> {
    const payload = await this.request('/api/agent', undefined, true);
    const list: any[] = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];

    return list
      .filter((agent) => agent?.id && agent.hidden !== true && agent.mode !== 'subagent')
      .map((agent) => ({
        id: String(agent.id),
        label: String(agent.name ?? agent.id),
        description: typeof agent.description === 'string' ? agent.description : undefined,
      }))
      .sort((first, second) => first.label.localeCompare(second.label));
  }

  /** Permissão que está esperando resposta agora (o agente fica parado até isso). */
  getPendingPermission() {
    return useAppStore.getState().pendingPermission;
  }

  /** Recupera um pedido que já estava aberto quando o app entrou na sessão. */
  async fetchPendingPermission(sessionId: string): Promise<void> {
    if (!sessionId) return;
    const payload = await this.request(`/api/session/${sessionId}/permission`, undefined, true);
    const list: any[] = Array.isArray(payload?.data) ? payload.data : [];
    const request = list.find((item) => item?.id);
    if (request) useAppStore.getState().setPendingPermission(toPendingPermission(request, sessionId));
  }

  /** Troca o agente ativo da sessão (ex.: 'rafael'). */
  async setSessionAgent(sessionId: string, agent: string): Promise<boolean> {
    if (!sessionId) return false;
    const payload = await this.request(`/api/session/${sessionId}/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent }),
    });
    return payload !== null;
  }

  /**
   * Cria a sessão já com o modelo escolhido. O servidor aceita `model` no
   * create; aplicar depois deixava o primeiro prompt cair no padrão do PC.
   */
  async createSession(
    model?: Pick<ModelOption, 'value' | 'providerID' | 'modelID'> & { variant?: string }
  ): Promise<string | null> {
    let modelRef: { id: string; providerID: string; variant?: string } | null = null;
    if (model?.value) {
      const slash = model.value.indexOf('/');
      const providerID = model.providerID ?? (slash > 0 ? model.value.slice(0, slash) : '');
      const raw = model.modelID ?? (slash > 0 ? model.value.slice(slash + 1) : model.value);
      const hash = raw.indexOf('#');
      const id = hash >= 0 ? raw.slice(0, hash) : raw;
      const variant = model.variant ?? (hash >= 0 ? raw.slice(hash + 1) : undefined);
      if (providerID && id) {
        modelRef = { providerID, id, ...(variant ? { variant } : {}) };
      }
    }

    const body: Record<string, unknown> = { agent: 'build' };
    if (modelRef) body.model = modelRef;

    let payload = await this.request('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    // Compatibilidade: servidores antigos podem recusar model/agent no create.
    if (!payload) {
      payload = await this.request('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
    }

    const created = payload?.data;
    if (!created || typeof created.id !== 'string') return null;

    let appliedModel = refValue(created.model);
    if (!created.model?.id && model) {
      const ok = await this.setSessionModel(created.id, model);
      if (ok) appliedModel = refValue(modelRef);
    }

    const store = useAppStore.getState();
    store.addSession({
      id: created.id,
      name: sessionTitle(created.title),
      status: 'idle',
      workingDirectory: created.location?.directory ?? '',
      lastActivity: created.time?.updated ?? Date.now(),
      agent: typeof created.agent === 'string' ? created.agent : 'build',
      model: appliedModel,
    });
    store.setActiveSession(created.id);
    store.setMessages(created.id, []);
    void this.fetchSessions();
    return created.id;
  }

  /**
   * Get file tree via HTTP GET.
   * Uses /api/fs/list endpoint.
   */
  async getFileTree(path: string): Promise<void> {
    const payload = await this.request(`/api/fs/list?path=${encodeURIComponent(path)}`);
    if (payload?.data) {
      useAppStore.getState().setFileTree(payload.data);
    }
  }

  // Legacy methods for compatibility - now use HTTP
  send(_data: any) {
    console.warn('send() is deprecated, use specific methods');
  }

  onMessage(handler: MessageHandler) {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  disconnect() {
    this.pairedSession = null;
    this.reconnectAttempts = 0;
    this.close();
    const store = useAppStore.getState();
    store.setConnectionError(null);
    store.setConnectionStatus('disconnected');
  }

  private closeStream() {
    const xhr = this.xhr;
    this.xhr = null;
    this.buffer = '';

    if (!xhr) return;

    xhr.onreadystatechange = null;
    xhr.onprogress = null;
    xhr.onload = null;
    xhr.onerror = null;
    xhr.ontimeout = null;

    try {
      xhr.abort();
    } catch {
      // ignore
    }
  }

  private close() {
    this.generation += 1;
    this.closeStream();
    this.pending.clear();
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  get readyState() {
    return this.xhr ? 1 : 3; // OPEN : CLOSED
  }
}


/** Converte um Permission.Request do servidor no formato que guardamos. */
function toPendingPermission(request: any, fallbackSessionId: string): PendingPermission {
  return {
    id: String(request.id),
    sessionID: String(request.sessionID ?? fallbackSessionId),
    action: String(request.action ?? request.title ?? 'usar uma ferramenta'),
    resources: Array.isArray(request.resources)
      ? request.resources.map((item: any) => prettyValue(item))
      : Array.isArray(request.patterns)
        ? request.patterns.map((item: any) => prettyValue(item))
        : [],
    message: typeof request.message === 'string' ? request.message : undefined,
    save: Array.isArray(request.save) ? request.save.map((item: any) => prettyValue(item)) : undefined,
  };
}

function dataUriMime(uri: string): string | null {
  const match = /^data:([^;,]+)[;,]/.exec(uri);
  return match?.[1] ? match[1] : null;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodifica o data: URL sem depender de atob/Buffer (Hermes nem sempre tem). */
function base64Bytes(value: string): Uint8Array | null {
  const clean = value.replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean || clean.length % 4 !== 0) return null;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((clean.length / 4) * 3 - padding);
  let offset = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = BASE64_ALPHABET.indexOf(clean[i]);
    const b = BASE64_ALPHABET.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : BASE64_ALPHABET.indexOf(clean[i + 3]);
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const chunk = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < bytes.length) bytes[offset++] = (chunk >> 16) & 0xff;
    if (offset < bytes.length) bytes[offset++] = (chunk >> 8) & 0xff;
    if (offset < bytes.length) bytes[offset++] = chunk & 0xff;
  }
  return bytes;
}

let modelProbe = '';
let defaultModel: ModelOption | null = null;

/** De onde veio a última lista de modelos (para o aviso da folha de modelos). */
export function getModelProbe(): string {
  return modelProbe;
}

/** Modelo padrão do servidor (para voltar ao padrão sem adivinhar). */
export function getDefaultModel(): ModelOption | null {
  return defaultModel;
}

function applyDefaultModel(info: any, providerNames: Map<string, string>) {
  const defaultId = info?.modelID ?? info?.id;
  if (!info?.providerID || !defaultId) return;
  defaultModel = {
    value: `${info.providerID}/${defaultId}`,
    label: String(info.name ?? defaultId),
    provider: providerNames.get(String(info.providerID)) ?? String(info.providerID),
    providerID: String(info.providerID),
    modelID: String(defaultId),
    isDefault: true,
  };
}

/** Aceita /api/model (Model.Info[]), /api/provider e /api/config/providers. */
function normalizeModels(payload: any, providerNames?: Map<string, string>): ModelOption[] {
  const data = payload?.data ?? payload;
  const out: ModelOption[] = [];
  const seen = new Set<string>();

  // Servidor novo: /api/model → { data: Model.Info[] }.
  const modelInfos: any[] = Array.isArray(data) ? data : Array.isArray(data?.models) ? data.models : [];
  for (const model of modelInfos) {
    if (!model || typeof model !== 'object') continue;
    const providerID = String(model.providerID ?? model.canonical ?? '');
    // Model.Info tem `id` (identificador do catálogo) e `modelID` (id real do
    // modelo). O segundo é o que o PC espera em providerID/modelID.
    const id = String(model.modelID ?? model.id ?? '');
    if (!id || !providerID) continue;
    const value = `${providerID}/${id}`;
    if (seen.has(value)) continue;
    seen.add(value);
    const variants = Array.isArray(model.variants)
      ? model.variants
          .map((variant: any) => String(variant?.id ?? variant ?? ''))
          .filter((variant: string) => variant.length > 0)
      : undefined;

    out.push({
      value,
      label: prettyValue(model.name ?? id),
      provider: providerNames?.get(providerID) ?? providerID,
      providerID,
      modelID: id,
      variants: variants && variants.length > 0 ? variants : undefined,
    });
  }

  if (out.length > 0) {
    return out.sort((a, b) => a.provider.localeCompare(b.provider) || a.label.localeCompare(b.label));
  }

  const addProvider = (providerId: string, providerName: string, models: any) => {
    if (!models) return;
    const entries: [string, any][] = Array.isArray(models)
      ? models.map((model: any) =>
          typeof model === 'string'
            ? ([model, model] as [string, any])
            : ([prettyValue(model?.id ?? model?.name ?? ''), model] as [string, any])
        )
      : Object.entries(models);

    for (const [rawId, model] of entries) {
      if (!rawId) continue;
      const id = rawId.includes('/') || !providerId ? rawId : `${providerId}/${rawId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        value: id,
        label: String(typeof model === 'string' ? model : model?.name ?? model?.title ?? rawId),
        provider: providerName || providerId || 'openCode',
      });
    }
  };

  const providers = data?.providers ?? data?.all ?? data?.provider ?? data;

  if (Array.isArray(providers)) {
    for (const provider of providers) {
      if (!provider) continue;
      if (typeof provider === 'string') {
        // formato ["anthropic/claude", ...]
        if (!seen.has(provider)) {
          seen.add(provider);
          out.push({ value: provider, label: provider, provider: 'openCode' });
        }
        continue;
      }
      addProvider(
        String(provider.id ?? provider.name ?? ''),
        String(provider.name ?? provider.id ?? ''),
        provider.models
      );
    }
  } else if (providers && typeof providers === 'object') {
    for (const [providerId, provider] of Object.entries<any>(providers)) {
      addProvider(providerId, String(provider?.name ?? providerId), provider?.models ?? provider);
    }
  }

  if (out.length === 0 && Array.isArray(data?.models)) {
    for (const model of data.models) {
      if (!model) continue;
      const id = String(model.id ?? model.value ?? '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ value: id, label: prettyValue(model.name ?? model.label ?? id), provider: String(model.provider ?? 'openCode') });
    }
  }

  return out.sort((a, b) => a.provider.localeCompare(b.provider) || a.label.localeCompare(b.label));
}

/** Junta catálogos sem duplicar; o primeiro da lista tem prioridade. */
function mergeModels(...lists: ModelOption[][]): ModelOption[] {
  const seen = new Set<string>();
  const merged: ModelOption[] = [];
  for (const list of lists) {
    for (const model of list) {
      if (seen.has(model.value)) continue;
      seen.add(model.value);
      merged.push(model);
    }
  }
  return merged;
}

export const websocket = new OpenCodeSSE();
