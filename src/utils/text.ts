import { stripPersona } from '@/rafael/persona';

/* Limpeza de texto vindo do modelo: markdown, ANSI, HTML e tags de emoção. */

const ANSI = /\u001B\[[0-?]*[ -/]*[@-~]/g;
const ZERO_WIDTH = /[\u200B-\u200D\uFEFF\u2060]/g;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;
const FISH_TAGS = /\[(?:happy|sad|angry|excited|calm|nervous|confident|surprised|satisfied|delighted|scared|worried|upset|frustrated|depressed|empathetic|embarrassed|disgusted|moved|proud|relaxed|grateful|curious|sarcastic|disdainful|unhappy|anxious|hysterical|indifferent|uncertain|doubtful|confused|disappointed|regretful|furious|terrified|ecstatic|interested|laughing|sighing|whispering|shouting|emphasis|break|breath|pausing|small laugh)\]/gi;

/** Remove sequências de terminal e caracteres invisíveis. */
export function cleanText(input: string): string {
  return String(input ?? '')
    .replace(ANSI, '')
    .replace(ZERO_WIDTH, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '');
}

/**
 * Texto puro para legenda, notificação e fala: sem markdown, sem bloco de
 * código, sem HTML e sem as tags de emoção que o Fish usa.
 */
export function plainText(input: string, maxLength?: number): string {
  let value = cleanText(stripPersona(input))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(FISH_TAGS, ' ')
    .replace(/^\s{0,3}(?:#{1,6}|>)\s*/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, ' ')
    .replace(/[|*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxLength && value.length > maxLength) {
    const cut = value.slice(0, Math.max(0, maxLength - 1));
    const boundary = cut.lastIndexOf(' ');
    value = `${(boundary > maxLength * 0.6 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
  }
  return value;
}

function collapseRepeated(value: string): string {
  if (value.length < 80) return value;
  const half = Math.floor(value.length / 2);
  const left = value.slice(0, half).trim();
  const right = value.slice(half).trim();
  if (left.length > 40 && left === right) return left;

  // Alguns streams repetem a resposta inteira em dois blocos separados.
  const sentences = value.split(/(?<=[.!?…])\s+/);
  if (sentences.length >= 4 && sentences.length % 2 === 0) {
    const middle = sentences.length / 2;
    if (sentences.slice(0, middle).join(' ') === sentences.slice(middle).join(' ')) {
      return sentences.slice(0, middle).join(' ');
    }
  }
  return value;
}

/** Texto puro sem emojis, para a legenda do orbe não ficar com símbolos soltos. */
export function captionText(input: string, maxLength = 260): string {
  return collapseRepeated(plainText(input.replace(EMOJI, ' '), maxLength));
}
