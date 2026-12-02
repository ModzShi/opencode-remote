import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { useAppStore } from '@/store';
import { DEFAULT_VOICE_ID } from './voices';
import { isSiel } from './persona';
import { plainText } from '@/utils/text';

/*
 * Voz do Fish Audio (TTS na nuvem). A chave vem do ambiente do build
 * (EXPO_PUBLIC_FISH_API_KEY) e nunca é escrita no repositório.
 */
const ENDPOINT = 'https://api.fish.audio/v1/tts';
const ENV_KEY = process.env.EXPO_PUBLIC_FISH_API_KEY || '';
const ENV_VOICE = process.env.EXPO_PUBLIC_FISH_VOICE_ID || DEFAULT_VOICE_ID;

export const fishReady = ENV_KEY.length > 0;

let player: AudioPlayer | null = null;
let controller: AbortController | null = null;
let generation = 0;

interface FishConfig {
  voice: string;
  model: string;
  summary: 'auto' | 'full' | 'off';
  speed: number;
  volume: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function config(): FishConfig {
  const settings = useAppStore.getState().settings;
  return {
    voice: settings.rafaelVoiceId || ENV_VOICE,
    model: settings.rafaelTtsModel || 's2.1-pro-free',
    summary: settings.rafaelSummary ?? 'auto',
    // Voz um pouco mais rápida e mais alta: o padrão do Fish sai baixo e lento
    // no alto-falante do iPhone.
    speed: clamp(settings.rafaelVoiceSpeed ?? 1.25, 0.5, 2),
    volume: clamp(settings.rafaelVoiceVolume ?? 10, -10, 15),
  };
}

/** Limpa marcação e corta o texto que não faz sentido ouvir. */
export function spokenText(input: string, summary: FishConfig['summary']): string {
  const text = plainText(input);

  if (!text) return '';
  if (summary === 'off') return '';
  if (summary === 'full' || text.length <= 700) return text;

  // Resposta longa: fala as primeiras frases e avisa que o resto está na tela.
  const sentences = text.split(/(?<=[.!?…])\s+/);
  let out = '';
  for (const sentence of sentences) {
    if ((out + ' ' + sentence).trim().length > 680) break;
    out = (out + ' ' + sentence).trim();
  }
  if (!out) out = text.slice(0, 680);
  return `${out} Os detalhes estão na tela.`;
}

/**
 * A Siel fala com pausa e convicção; as tags entre colchetes são a sintaxe de
 * expressão do Fish S2. Elas nunca chegam à tela nem ao texto puro.
 */
function withExpression(piece: string, index: number, total: number, cfg: FishConfig): string {
  // As tags de expressão são específicas da Siel; as outras vozes seguem
  // com o texto limpo para não mudarem de timbre.
  if (!isSiel(cfg.voice)) return piece.trim();
  const text = piece.replace(/\n+/g, ' [break] ').trim();
  if (!text) return '';
  const first = index === 0;
  const cue = first ? '[calm][confident]' : '[calm]';
  const breath = total > 1 && index === total - 1 && text.length > 90 ? '[breath] ' : '';
  return `${cue} ${breath}${text}`.trim();
}

function chunk(text: string): string[] {
  const pieces = text.match(/[^.!?…,\n]+[.!?…,\n]*/g) ?? [text];
  const out: string[] = [];
  let buffer = '';
  for (const piece of pieces) {
    if (buffer.length > 0 && (buffer + piece).length > 150) {
      out.push(buffer.trim());
      buffer = '';
    }
    buffer += piece;
    // O primeiro pedaço é curto (áudio começa antes); os outros são maiores
    // para reduzir o número de requisições e os intervalos entre frases.
    const limit = out.length === 0 ? 70 : 150;
    if (buffer.trim().length >= limit && /[.!?…,]$/.test(buffer.trim())) {
      out.push(buffer.trim());
      buffer = '';
    }
  }
  if (buffer.trim()) out.push(buffer.trim());
  return out.filter((item) => item.length > 0);
}

async function synthesize(text: string, cfg: FishConfig, signal: AbortSignal): Promise<string> {
  // Se o Fish demorar demais, aborta: a voz nativa entra no lugar do silêncio.
  const local = new AbortController();
  const onAbort = () => local.abort();
  signal.addEventListener('abort', onAbort);
  const timeout = setTimeout(() => local.abort(), 15000);
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ENV_KEY}`,
        'Content-Type': 'application/json',
        model: cfg.model,
      },
      body: JSON.stringify({
        text,
        reference_id: cfg.voice,
        format: 'mp3',
        mp3_bitrate: 128,
        sample_rate: 44100,
        normalize: true,
        chunk_length: 100,
        latency: 'low',
        prosody: {
          speed: cfg.speed,
          volume: cfg.volume,
          normalize_loudness: true,
        },
      }),
      signal: local.signal,
    });

    if (!response.ok) throw new Error(`fish ${response.status}`);

    const bytes = new Uint8Array(await response.arrayBuffer());
    const file = new File(Paths.cache, `rafael-${Date.now()}-${Math.round(Math.random() * 1e5)}.mp3`);
    file.write(bytes);
    return file.uri;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', onAbort);
  }
}

function play(uri: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    let guard: ReturnType<typeof setTimeout> | null = null;
    let subscription: { remove: () => void } | null = null;
    let onAbort: () => void = () => undefined;

    const finish = () => {
      if (done) return;
      done = true;
      if (guard) clearTimeout(guard);
      try {
        subscription?.remove();
      } catch {
        // já removido
      }
      signal.removeEventListener('abort', onAbort);
      resolve();
    };

    const next = createAudioPlayer({ uri });
    try {
      next.volume = 1;
    } catch {
      // player antigo sem volume
    }
    player = next;
    subscription = next.addListener('playbackStatusUpdate', (status) => {
      if (status.didJustFinish || status.error) finish();
    });

    // Se o player travar (arquivo corrompido, interrupção do sistema), não
    // deixa a fila de frases parada para sempre.
    guard = setTimeout(finish, 30000);

    onAbort = () => {
      try {
        next.pause();
      } catch {
        // já parou
      }
      finish();
    };
    signal.addEventListener('abort', onAbort);
    if (signal.aborted) {
      onAbort();
      return;
    }

    try {
      next.play();
    } catch {
      finish();
    }
  });
}

/** Prepara a sessão de áudio antes do primeiro toque (menos atraso). */
export async function warmFish(): Promise<void> {
  try {
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
      interruptionMode: 'doNotMix',
    });
  } catch {
    // segue com o modo atual
  }
}

export function stopFish(): void {
  generation += 1;
  try {
    controller?.abort();
  } catch {
    // ignorado
  }
  controller = null;
  try {
    player?.pause();
    player?.remove();
  } catch {
    // ignorado
  }
  player = null;
}

/**
 * Fala com a voz do Fish. Retorna false quando não há chave configurada.
 * Se a nuvem falhar logo no primeiro pedaço, chama onFail para o app usar a
 * voz nativa — melhor uma voz diferente do que silêncio.
 */
export function speakFish(
  text: string,
  onFail?: (speech: string) => void,
  onDone?: () => void,
  voiceOverride?: string,
  force = false
): boolean {
  if (!fishReady) return false;
  const cfg = config();
  if (voiceOverride) cfg.voice = voiceOverride;
  // A prévia da voz é uma ação explícita: toca mesmo com o resumo desligado.
  const speech = force ? text.trim() : spokenText(text, cfg.summary);
  if (!speech) return false;

  const rawParts = chunk(speech);
  const parts = rawParts
    .map((part, index) => withExpression(part, index, rawParts.length, cfg))
    .filter((part) => part.length > 0);
  if (parts.length === 0) return false;

  stopFish();
  const mine = generation;
  const ac = new AbortController();
  controller = ac;

  void (async () => {
    // Mantém dois pedaços em voo: o próximo já chega pronto enquanto o atual toca.
    const jobs: (Promise<string> | null)[] = parts.map(() => null);
    const startJob = (index: number) => {
      if (index >= parts.length || jobs[index]) return;
      const job = synthesize(parts[index], cfg, ac.signal);
      job.catch(() => undefined);
      jobs[index] = job;
    };
    startJob(0);
    startJob(1);
    await warmFish();

    for (let index = 0; index < parts.length; index += 1) {
      if (generation !== mine || ac.signal.aborted) return;
      try {
        const job = jobs[index];
        if (!job) {
          startJob(index);
          if (!jobs[index]) return;
        }
        const uri = await jobs[index]!;
        if (generation !== mine || ac.signal.aborted) return;
        startJob(index + 2);
        await play(uri, ac.signal);
      } catch {
        if (ac.signal.aborted || generation !== mine) return;
        if (index === 0) {
          stopFish();
          onFail?.(speech);
          return;
        }
        // uma frase falhou: tenta a próxima
      }
    }
    if (generation === mine && !ac.signal.aborted) {
      controller = null;
      try {
        onDone?.();
      } catch {
        // a próxima fala não pode quebrar a fila
      }
    }
  })();

  return true;
}
