import { useAppStore } from '@/store';
import { isSpeaking, speak, stopSpeaking, subscribeSpeaking } from '@/rafael/voice';

export type NarrationPriority = 'progress' | 'detail' | 'answer';

export interface NarrationState {
  busy: boolean;
  text: string;
  queued: number;
}

interface Request {
  id: number;
  text: string;
  priority: NarrationPriority;
  onDone?: () => void;
}

const PROGRESS_GAP = 12000;

let current: Request | null = null;
let pending: Request | null = null;
let sequence = 0;
let lastProgressAt = 0;
let lastPhrase = '';
let suppressIdle = false;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(state: NarrationState) => void>();
let state: NarrationState = { busy: false, text: '', queued: 0 };

function emit() {
  const next: NarrationState = {
    busy: Boolean(current || pending),
    text: current?.text ?? pending?.text ?? '',
    queued: pending ? 1 : 0,
  };
  if (next.busy === state.busy && next.text === state.text && next.queued === state.queued) return;
  state = next;
  listeners.forEach((listener) => {
    try {
      listener(state);
    } catch {
      // ouvinte com erro não pode parar a fala
    }
  });
}

export function subscribeNarration(listener: (state: NarrationState) => void) {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function getNarrationState(): NarrationState {
  return state;
}

function clearFallback() {
  if (fallbackTimer) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
}

/** Encerra a fala atual sem iniciar a próxima; o chamador decide o que tocar. */
function detachCurrent() {
  clearFallback();
  const finished = current;
  current = null;
  if (finished?.onDone) {
    try {
      finished.onDone();
    } catch {
      // não deixa um callback derrubar a fila
    }
  }
  return finished;
}

function play(request: Request) {
  current = request;
  lastPhrase = request.text;
  if (request.priority === 'progress') lastProgressAt = Date.now();
  emit();
  clearFallback();
  try {
    speak(request.text);
  } catch {
    finishCurrent();
    return;
  }
  // Watchdog: se o backend não começou a tocar em 6s, a fala falhou em
  // silêncio e a fila não pode ficar presa. Se está tocando, quem manda é o
  // evento de fim do áudio — nunca um relógio que possa cortar a resposta.
  fallbackTimer = setTimeout(() => {
    if (current?.id === request.id && !isSpeaking()) finishCurrent();
  }, 6000);
}

function finishCurrent() {
  if (!current) return;
  clearFallback();
  detachCurrent();
  const next = pending;
  pending = null;
  if (next) {
    play(next);
    return;
  }
  emit();
  // Dá um respiro curto para o backend emitir o fim do áudio antes de
  // considerar a voz livre (evita cortar o final de uma frase).
  setTimeout(() => {
    if (!current && !pending) {
      state = { ...state, busy: false, text: '' };
      emit();
    }
  }, 0);
}

subscribeSpeaking((speaking) => {
  if (suppressIdle || speaking) return;
  if (current) finishCurrent();
  else if (pending) {
    const next = pending;
    pending = null;
    play(next);
  }
});

function canSpeak(): boolean {
  return useAppStore.getState().settings.rafaelSummary !== 'off';
}

export function narrateProgress(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || !canSpeak()) return;
  if (current && current.priority !== 'progress') return;
  if (Date.now() - lastProgressAt < PROGRESS_GAP) return;
  if (clean === lastPhrase) return;

  const request: Request = { id: ++sequence, text: clean, priority: 'progress' };
  if (current?.priority === 'progress') {
    suppressIdle = true;
    detachCurrent();
    stopSpeaking();
    suppressIdle = false;
    pending = null;
    play(request);
    return;
  }
  if (isSpeaking()) {
    pending = request;
    emit();
    return;
  }
  play(request);
}

export function narrateAnswer(text: string, onDone?: () => void) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || !canSpeak()) return;
  const request: Request = { id: ++sequence, text: clean, priority: 'answer', onDone };

  // Uma resposta final nunca espera atrás de uma narração de progresso.
  if (current?.priority === 'progress') {
    suppressIdle = true;
    detachCurrent();
    stopSpeaking();
    suppressIdle = false;
    pending = null;
    play(request);
    return;
  }

  if (current) {
    // Se outra resposta ainda está tocando, termina ela e fala só a mais
    // recente; se for um detalhe curto, pode entrar na frente.
    pending = request;
    emit();
    return;
  }

  if (isSpeaking()) {
    pending = request;
    emit();
    return;
  }

  play(request);
}

export function narrateDetail(text: string, onDone?: () => void) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || !canSpeak()) return;
  if (current?.priority === 'progress') {
    suppressIdle = true;
    detachCurrent();
    stopSpeaking();
    suppressIdle = false;
    pending = null;
    play({ id: ++sequence, text: clean, priority: 'detail', onDone });
    return;
  }
  if (current) return;
  play({ id: ++sequence, text: clean, priority: 'detail', onDone });
}

export function stopNarration() {
  suppressIdle = true;
  clearFallback();
  current = null;
  pending = null;
  stopSpeaking();
  suppressIdle = false;
  lastPhrase = '';
  emit();
}

export function releaseNarration() {
  clearFallback();
  current = null;
  pending = null;
  if (fallbackTimer) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  emit();
}
