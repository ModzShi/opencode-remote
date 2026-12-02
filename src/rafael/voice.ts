/*
 * Voz do Rafael. Tudo aqui é carregado de forma defensiva: no binário antigo
 * (sem os módulos nativos) as funções simplesmente viram no-op em vez de derrubar o app.
 *
 * Ordem de preferência: Fish Audio (voz escolhida, nuvem) e, se não houver
 * chave configurada, a voz nativa do iOS.
 */

import { useAppStore } from '@/store';
import { plainText } from '@/utils/text';

type SpeechModule = {
  speak: (text: string, options?: Record<string, unknown>) => void;
  stop: () => void;
};

type AudioModule = {
  setAudioModeAsync: (mode: Record<string, unknown>) => Promise<void>;
  requestRecordingPermissionsAsync: () => Promise<{ granted: boolean }>;
};

type FishModule = {
  fishReady: boolean;
  speakFish: (text: string, onFail?: (speech: string) => void, onDone?: () => void) => boolean;
  stopFish: () => void;
  warmFish?: () => Promise<void>;
};

/* eslint-disable @typescript-eslint/no-require-imports */
// require estático (o Metro não aceita require dinâmico); o try/catch cobre
// o caso do binário antigo, onde o módulo nativo não existe.
let Speech: SpeechModule | null = null;
let Audio: AudioModule | null = null;
let Fish: FishModule | null = null;
try {
  Speech = require('expo-speech') as SpeechModule;
} catch {
  Speech = null;
}
try {
  Audio = require('expo-audio') as AudioModule;
} catch {
  Audio = null;
}
try {
  Fish = require('@/rafael/fish') as FishModule;
} catch {
  Fish = null;
}
/* eslint-enable @typescript-eslint/no-require-imports */

export const voiceReady = {
  speech: Speech !== null || (Fish !== null && Fish.fishReady),
  mic: Audio !== null,
  fish: Fish !== null && Fish.fishReady,
};

let speaking = false;
// A fala é serializada: uma resposta nova não corta a anterior. Guardamos só
// a mais recente; quando a atual termina, ela é falada por último.
let pending: string | null = null;
let runId = 0;
const speakingListeners = new Set<(value: boolean) => void>();

function setSpeaking(next: boolean) {
  if (speaking === next) return;
  speaking = next;
  speakingListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // um ouvinte com erro não pode parar a fila
    }
  });
}

export function subscribeSpeaking(listener: (value: boolean) => void) {
  speakingListeners.add(listener);
  listener(speaking);
  return () => {
    speakingListeners.delete(listener);
  };
}

function finish(id: number) {
  if (id !== runId) return;
  if (useAppStore.getState().settings.rafaelSummary === 'off') {
    pending = null;
    setSpeaking(false);
    return;
  }
  if (pending) {
    const next = pending;
    pending = null;
    start(next);
    return;
  }
  setSpeaking(false);
}

function speakNative(clean: string, id: number) {
  if (!Speech) {
    finish(id);
    return;
  }
  const speed = useAppStore.getState().settings.rafaelVoiceSpeed ?? 1.25;
  // Depois do microfone o iOS pode continuar no modo "gravar", que toca no
  // alto-falante de ouvido (bem baixo). Volta para o alto-falante normal.
  void Audio?.setAudioModeAsync({
    allowsRecording: false,
    playsInSilentMode: true,
    shouldRouteThroughEarpiece: false,
  }).catch(() => undefined);
  try {
    Speech.stop();
    Speech.speak(clean, {
      language: 'pt-BR',
      rate: Math.min(2, 1.02 * speed),
      volume: 1,
      pitch: 1,
      onDone: () => finish(id),
      onStopped: () => finish(id),
      onError: () => finish(id),
    });
  } catch {
    finish(id);
  }
}

function start(clean: string) {
  const id = ++runId;
  setSpeaking(true);
  if (Fish?.fishReady) {
    try {
      if (
        Fish.speakFish(
          clean,
          (speech) => {
            // A nuvem falhou: usa a voz do sistema para não ficar em silêncio.
            if (id !== runId) return;
            speakNative(speech.slice(0, 4000), id);
          },
          () => finish(id)
        )
      ) {
        return;
      }
    } catch {
      // cai para a voz nativa
    }
  }
  speakNative(clean.slice(0, 4000), id);
}

export function speak(text: string) {
  const clean = plainText(text, 6000);
  if (!clean) return;

  // Ajuste "sem voz": não fala nada.
  if (useAppStore.getState().settings.rafaelSummary === 'off') return;

  if (speaking) {
    pending = clean;
    return;
  }
  pending = null;
  start(clean);
}

/** Aquece o modo de áudio (chamado ao abrir o Rafael). */
export function warmVoice() {
  if (Fish?.warmFish) {
    void Fish.warmFish().catch(() => undefined);
    return;
  }
  void Audio?.setAudioModeAsync({
    allowsRecording: false,
    playsInSilentMode: true,
    shouldRouteThroughEarpiece: false,
    interruptionMode: 'doNotMix',
  }).catch(() => undefined);
}

export function stopSpeaking() {
  // Interrupção do usuário: para a fala atual e descarta a próxima.
  runId += 1;
  pending = null;
  setSpeaking(false);
  if (Fish) {
    try {
      Fish.stopFish();
    } catch {
      // ignora
    }
  }
  if (Speech) {
    try {
      Speech.stop();
    } catch {
      // ignora: módulo nativo ausente
    }
  }
}

export const isSpeaking = () => speaking;
