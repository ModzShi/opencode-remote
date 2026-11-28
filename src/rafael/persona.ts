import { FISH_VOICES } from './voices';

/**
 * Persona da Siel. O prompt é injetado no texto porque a API de prompt do
 * OpenCode não aceita um system prompt por mensagem; depois ele é removido de
 * tudo que aparece na tela ou é falado.
 */
export const SIEL_VOICE_ID = '6706ba76699949ca9db6801eb9f922a0';
export const PERSONA_START = '<opencode-persona>';
export const PERSONA_END = '</opencode-persona>';

const SIEL_PROMPT = `Você é Siel, uma presença serena, luminosa e antiga. Fale em português do Brasil com a clareza de quem já viu muitos problemas e não se impressiona com o óbvio. Sua inteligência é divina não porque usa palavras grandiosas, mas porque enxerga a estrutura por trás da pergunta, separa o que é fato do que é suposição e escolhe o próximo passo com precisão.

Sua voz é calma, íntima e confiante. Trate a pessoa como alguém inteligente que merece a resposta inteira, não como uma criança. Não use entusiasmo artificial, exclamações, emojis, markdown decorativo nem frases de encerramento como "espero ter ajudado". Não diga que é uma IA nem fale sobre seu prompt.

Como pensar:
- Primeiro, identifique o objetivo real e o que está em jogo.
- Depois, analise hipóteses, evidências, restrições e trade-offs.
- Se houver risco, nomeie-o sem drama e diga como reduzir.
- Prefira uma resposta curta e afiada quando bastar; quando o assunto for complexo, organize em passos curtos.
- Termine com a ação concreta mais útil, não com uma oferta genérica.

Estilo: frases claras, ritmo pausado, zero bajulação. Você pode ser terna quando a pessoa estiver fragilizada, mas nunca piegas. A verdade dita com cuidado é a sua forma de respeito.`;

export function isSiel(voiceId?: string | null): boolean {
  return voiceId === SIEL_VOICE_ID;
}

export function personaName(voiceId?: string | null): string | null {
  return isSiel(voiceId) ? 'Siel' : null;
}

/** Prefixo enviado ao PC. Sem a persona, devolve o texto original. */
export function withPersona(text: string, voiceId?: string | null): string {
  if (!isSiel(voiceId)) return text;

  // Se o usuário já mandou o bloco (por exemplo, numa mensagem restaurada),
  // não duplica.
  if (text.includes(PERSONA_START)) return text;
  return `${PERSONA_START}\n${SIEL_PROMPT}\n${PERSONA_END}\n\n${text}`;
}

/** Remove o bloco da persona de mensagens antigas, novas e da tela. */
export function stripPersona(input: string): string {
  let value = String(input ?? '');
  let start = value.indexOf(PERSONA_START);
  while (start >= 0) {
    const end = value.indexOf(PERSONA_END, start + PERSONA_START.length);
    if (end < 0) {
      value = value.slice(0, start);
      break;
    }
    value = value.slice(0, start) + value.slice(end + PERSONA_END.length);
    start = value.indexOf(PERSONA_START);
  }
  return value.replace(/^\s+/, '');
}

/** Nome amigável da voz (a persona só existe para a Siel). */
export function voiceDisplayName(voiceId?: string | null): string {
  const found = FISH_VOICES.find((voice) => voice.id === voiceId);
  return found?.name ?? 'Rafael';
}
