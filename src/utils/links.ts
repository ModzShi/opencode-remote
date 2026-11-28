import { Linking } from 'react-native';

const TRAILING = /[.,;:!?…]+$/;
const PAIRS: [string, string][] = [
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
];

function count(value: string, token: string): number {
  return value.split(token).length - 1;
}

/** Remove pontuação que veio junto do link no texto, preservando parênteses do próprio endereço. */
export function normalizeUrl(input: string): string | null {
  let value = String(input ?? '').trim();
  if (!value) return null;

  value = value.replace(TRAILING, '');
  for (const [open, close] of PAIRS) {
    while (value.endsWith(close) && count(value, close) > count(value, open)) {
      value = value.slice(0, -1);
    }
  }
  value = value.replace(TRAILING, '');

  if (/^www\./i.test(value)) value = `https://${value}`;
  if (!/^(https?:\/\/|mailto:)/i.test(value)) return null;
  return value;
}

export function openExternalUrl(input: string): void {
  const url = normalizeUrl(input);
  if (!url) return;
  void Linking.openURL(url).catch(() => {
    // O iOS pode recusar um endereço inválido; não vale derrubar o chat.
  });
}