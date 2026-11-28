import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { fonts, radius, space } from '@/theme';
import { CopyButton } from './CopyButton';
import { normalizeUrl, openExternalUrl } from '@/utils/links';

type Block =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'p'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: { marker: string; text: string }[] }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'hr' };

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|~~[^~]+~~|\[[^\]]+\]\([^)]+\)|(?:https?:\/\/|www\.)[^\s<>"']+)/gi;

function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function cleanLine(line: string): string {
  return line
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<((?:https?|mailto):[^>]+)>/gi, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  const paragraph: string[] = [];
  const lines = source.split('\n');
  let inCode = false;
  let lang = '';
  let code: string[] = [];

  const flush = () => {
    if (paragraph.length) {
      blocks.push({ kind: 'p', text: paragraph.join('\n').trimEnd() });
      paragraph.length = 0;
    }
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLine = lines[lineIndex];
    if (rawLine.trimStart().startsWith('```')) {
      if (!inCode) {
        flush();
        inCode = true;
        lang = rawLine.trim().slice(3).trim();
        code = [];
      } else {
        inCode = false;
        blocks.push({ kind: 'code', lang, code: code.join('\n') });
      }
      continue;
    }

    if (inCode) {
      code.push(rawLine);
      continue;
    }

    if (!rawLine.trim()) {
      flush();
      continue;
    }

    const line = cleanLine(rawLine);

    // Tabela markdown: cabeçalho | separador | linhas.
    if (line.includes('|') && lineIndex + 1 < lines.length) {
      const header = splitCells(line);
      const separator = splitCells(cleanLine(lines[lineIndex + 1]));
      if (
        header.length > 1 &&
        separator.length === header.length &&
        separator.every((cell) => /^:?-{3,}:?$/.test(cell))
      ) {
        flush();
        const rows: string[][] = [];
        let cursor = lineIndex + 2;
        while (cursor < lines.length && lines[cursor].trim() && lines[cursor].includes('|')) {
          rows.push(splitCells(cleanLine(lines[cursor])));
          cursor += 1;
        }
        blocks.push({ kind: 'table', header, rows });
        lineIndex = cursor - 1;
        continue;
      }
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'h', level: heading[1].length, text: heading[2] });
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      blocks.push({ kind: 'quote', text: quote[1] });
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flush();
      blocks.push({ kind: 'hr' });
      continue;
    }

    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const task = /^\[([ xX])\]\s*(.*)$/.exec(item[2]);
      const ordered = /\d/.test(item[1]);
      const entry = task
        ? { marker: task[1].toLowerCase() === 'x' ? '✓' : '☐', text: task[2] }
        : {
            marker: ordered ? item[1].replace(/[.)]$/, '') : '•',
            text: item[2],
          };
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'list' && last.ordered === ordered) {
        last.items.push(entry);
      } else {
        blocks.push({ kind: 'list', ordered, items: [entry] });
      }
      continue;
    }

    paragraph.push(line);
  }

  if (inCode) blocks.push({ kind: 'code', lang, code: code.join('\n') });
  flush();
  return blocks;
}

interface MarkdownProps {
  text: string;
  fontSize?: number;
  color?: string;
}

export const Markdown = React.memo(function Markdown({ text, fontSize = 15.5, color }: MarkdownProps) {
  const { colors } = useTheme();
  const blocks = React.useMemo(() => parseBlocks(text), [text]);
  const baseColor = color ?? colors.foreground;
  const lineHeight = Math.round(fontSize * 1.55);

  const renderInline = (value: string, keyPrefix: string) => {
    const nodes: React.ReactNode[] = [];
    let last = 0;
    let index = 0;
    let match: RegExpExecArray | null;
    INLINE.lastIndex = 0;

    while ((match = INLINE.exec(value)) !== null) {
      if (match.index > last) nodes.push(value.slice(last, match.index));
      const token = match[0];
      const key = `${keyPrefix}-i${index++}`;

      if (token.startsWith('`')) {
        nodes.push(
          <Text
            key={key}
            style={{
              fontFamily: fonts.mono,
              fontSize: fontSize - 1.5,
              color: colors.primary,
              backgroundColor: colors.muted,
            }}
          >
            {token.slice(1, -1)}
          </Text>
        );
      } else if (token.startsWith('**') || token.startsWith('__')) {
        nodes.push(
          <Text key={key} style={{ fontWeight: '700' }}>
            {token.slice(2, -2)}
          </Text>
        );
      } else if (token.startsWith('~~')) {
        nodes.push(
          <Text key={key} style={{ textDecorationLine: 'line-through', opacity: 0.7 }}>
            {token.slice(2, -2)}
          </Text>
        );
      } else if (token.startsWith('[')) {
        const link = /\[([^\]]+)\]\(([^)]+)\)/.exec(token);
        const href = link ? normalizeUrl(link[2]) : null;
        nodes.push(
          <Text
            key={key}
            suppressHighlighting
            accessibilityRole={href ? 'link' : undefined}
            onPress={href ? () => openExternalUrl(href) : undefined}
            style={{ color: colors.primary, textDecorationLine: 'underline' }}
          >
            {link ? link[1] : token}
          </Text>
        );
      } else if (/^(https?:\/\/|www\.)/i.test(token)) {
        const href = normalizeUrl(token);
        nodes.push(
          <Text
            key={key}
            suppressHighlighting
            accessibilityRole={href ? 'link' : undefined}
            onPress={href ? () => openExternalUrl(href) : undefined}
            style={{ color: colors.primary, textDecorationLine: 'underline' }}
          >
            {token.replace(/[.,;:!?…]+$/, '')}
          </Text>
        );
      } else {
        nodes.push(
          <Text key={key} style={{ fontStyle: 'italic', opacity: 0.92 }}>
            {token.slice(1, -1)}
          </Text>
        );
      }
      last = match.index + token.length;
    }

    if (last < value.length) nodes.push(value.slice(last));
    return nodes;
  };

  return (
    <View style={{ gap: 10 }}>
      {blocks.map((block, index) => {
        const key = `b${index}`;

        if (block.kind === 'code') {
          return (
            <View
              key={key}
              style={[
                styles.codeBlock,
                { backgroundColor: colors.codeBackground, borderColor: colors.codeBorder },
              ]}
            >
              <View style={styles.codeHeader}>
                <Text style={[styles.codeLang, { color: colors.mutedForeground }]}>
                  {block.lang || 'código'}
                </Text>
                <CopyButton compact value={block.code} label="Copiar código" />
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <Text
                  selectable
                  style={{
                    fontFamily: fonts.mono,
                    fontSize: fontSize - 1.5,
                    lineHeight: Math.round(fontSize * 1.5),
                    color: colors.foreground,
                  }}
                >
                  {block.code}
                </Text>
              </ScrollView>
            </View>
          );
        }

        if (block.kind === 'hr') {
          return <View key={key} style={[styles.hr, { backgroundColor: colors.border }]} />;
        }

        if (block.kind === 'quote') {
          return (
            <View key={key} style={[styles.quote, { borderLeftColor: colors.border }]}>
              <Text
                selectable
                style={{ color: colors.mutedForeground, fontSize, lineHeight, fontStyle: 'italic' }}
              >
                {renderInline(block.text, key)}
              </Text>
            </View>
          );
        }

        if (block.kind === 'table') {
          return (
            <ScrollView key={key} horizontal showsHorizontalScrollIndicator={false}>
              <View style={[styles.table, { borderColor: colors.border }]}>
                <View style={[styles.tr, { backgroundColor: colors.muted }]}>
                  {block.header.map((cell, cellIndex) => (
                    <View key={`h${cellIndex}`} style={[styles.td, { borderColor: colors.border }]}>
                      <Text style={{ color: baseColor, fontSize: fontSize - 1, fontWeight: '700' }}>
                        {renderInline(cell, `${key}-h${cellIndex}`)}
                      </Text>
                    </View>
                  ))}
                </View>
                {block.rows.map((row, rowIndex) => (
                  <View key={`r${rowIndex}`} style={styles.tr}>
                    {block.header.map((_, cellIndex) => (
                      <View key={`c${cellIndex}`} style={[styles.td, { borderColor: colors.border }]}>
                        <Text style={{ color: baseColor, fontSize: fontSize - 1, lineHeight }}>
                          {renderInline(row[cellIndex] ?? '', `${key}-r${rowIndex}-c${cellIndex}`)}
                        </Text>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          );
        }

        if (block.kind === 'list') {
          return (
            <View key={key} style={styles.listBlock}>
              {block.items.map((item, itemIndex) => (
                <View key={`${key}-${itemIndex}`} style={styles.liRow}>
                  <Text style={[styles.liMarker, { color: colors.mutedForeground, fontSize }]}>
                    {item.marker}
                  </Text>
                  <Text selectable style={{ flex: 1, color: baseColor, fontSize, lineHeight }}>
                    {renderInline(item.text, `${key}-${itemIndex}`)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }

        if (block.kind === 'h') {
          const size = block.level <= 2 ? fontSize + 3 : fontSize + 1;
          return (
            <Text
              key={key}
              selectable
              style={{
                color: baseColor,
                fontSize: size,
                lineHeight: Math.round(size * 1.4),
                fontWeight: '700',
                marginTop: 2,
              }}
            >
              {renderInline(block.text, key)}
            </Text>
          );
        }

        return (
          <Text key={key} selectable style={{ color: baseColor, fontSize, lineHeight }}>
            {renderInline(block.text, key)}
          </Text>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  codeBlock: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 6,
  },
  codeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 20,
    gap: 12,
  },
  codeLang: {
    flex: 1,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  hr: { height: StyleSheet.hairlineWidth },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, overflow: 'hidden' },
  tr: { flexDirection: 'row' },
  td: {
    minWidth: 108,
    maxWidth: 220,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  quote: { borderLeftWidth: 2, paddingLeft: space.md },
  listBlock: { gap: 5 },
  liRow: { flexDirection: 'row', gap: 8 },
  liMarker: { minWidth: 18, fontWeight: '600' },
});
