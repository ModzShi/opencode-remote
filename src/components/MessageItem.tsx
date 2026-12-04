import React, { useEffect, useMemo, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  AlertTriangle,
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  FileText,
  Globe,
  Search,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react-native';
import { useTheme } from '@/hooks/useTheme';
import { Avatar } from './Avatar';
import { ThinkingIndicator } from './ThinkingIndicator';
import { fonts, radius, space } from '@/theme';
import { MessagePart, OpenCodeMessage, SkillPart, ToolPart } from '@/types';
import { formatCount, formatDuration, toolLabel, toolSummary, truncate } from '@/utils/format';
import { Markdown } from './Markdown';
import { CopyButton } from './CopyButton';
import { stripPersona } from '@/rafael/persona';
import { cleanText } from '@/utils/text';

function FadeIn({ children, delay = 0 }: { children: React.ReactNode; delay?: number }) {
  const progress = useMemo(() => new Animated.Value(0), []);

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 260,
      delay,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, delay]);

  return (
    <Animated.View
      style={{
        opacity: progress,
        transform: [
          {
            translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }),
          },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}

function Caret() {
  const { colors } = useTheme();
  const pulse = useMemo(() => new Animated.Value(0.25), []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 520, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.25, duration: 520, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View
      style={{
        width: 8,
        height: 16,
        borderRadius: 2,
        backgroundColor: colors.primary,
        opacity: pulse,
        marginTop: 4,
      }}
    />
  );
}

function ToolGlyph({ name, color }: { name: string; color: string }) {
  const key = name.toLowerCase();
  if (/bash|shell|terminal/.test(key)) return <Terminal size={13} color={color} strokeWidth={2.2} />;
  if (/read|write|edit|patch|file/.test(key)) return <FileText size={13} color={color} strokeWidth={2.2} />;
  if (/grep|glob|search|list/.test(key)) return <Search size={13} color={color} strokeWidth={2.2} />;
  if (/web|fetch|http/.test(key)) return <Globe size={13} color={color} strokeWidth={2.2} />;
  if (/task|agent|subagent/.test(key)) return <Bot size={13} color={color} strokeWidth={2.2} />;
  return <Wrench size={13} color={color} strokeWidth={2.2} />;
}

function safeDetail(value: string | undefined): string {
  if (!value || value === '[object Object]') return '';
  return value;
}

function ToolRow({ part, compact }: { part: ToolPart; compact?: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(part.status === 'error' && !compact);
  const statusColor =
    part.status === 'error'
      ? colors.destructive
      : part.status === 'done'
        ? colors.success
        : colors.warning;
  const statusLabel =
    part.status === 'error'
      ? 'falhou'
      : part.status === 'done'
        ? 'concluído'
        : part.status === 'streaming'
          ? 'preparando'
          : 'executando';
  const input = safeDetail(part.input);
  const output = safeDetail(part.output);
  const error = safeDetail(part.error);
  const summary = toolSummary(input, part.title);
  const inputLabel = /bash|shell|terminal/.test(part.name.toLowerCase()) ? 'Comando' : 'Entrada';
  const metadataChips = useMemo(() => {
    if (!part.metadata) return [] as { key: string; value: string }[];
    return Object.entries(part.metadata)
      .filter(([key, value]) => {
        if (/^(title|time)$/i.test(key)) return false;
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
      })
      .map(([key, value]) => ({ key, value: truncate(String(value), 80) }))
      .filter((item) => item.value.length > 0)
      .slice(0, 4);
  }, [part.metadata]);
  const hasDetails = Boolean(input || output || error || metadataChips.length);
  const duration =
    part.startedAt && part.endedAt && part.endedAt >= part.startedAt
      ? formatDuration(part.endedAt - part.startedAt)
      : '';
  const detailPreview = error || output || input || summary;

  return (
    <View style={[styles.tool, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Pressable
        onPress={() => hasDetails && setOpen((value) => !value)}
        style={styles.toolHead}
        accessibilityRole="button"
        accessibilityLabel={`Ferramenta ${toolLabel(part.name)}, ${statusLabel}`}
      >
        <ToolGlyph name={part.name} color={colors.mutedForeground} />
        <Text style={[styles.toolName, { color: colors.foreground }]} numberOfLines={1}>
          {toolLabel(part.name)}
        </Text>
        {duration ? (
          <Text style={[styles.toolDuration, { color: colors.mutedForeground }]}>{duration}</Text>
        ) : null}
        <View style={[styles.toolDot, { backgroundColor: statusColor }]} />
        <Text style={[styles.toolStatus, { color: statusColor }]}>{statusLabel}</Text>
        {hasDetails ? (
          open ? (
            <ChevronDown size={14} color={colors.mutedForeground} />
          ) : (
            <ChevronRight size={14} color={colors.mutedForeground} />
          )
        ) : null}
      </Pressable>

      {!open && detailPreview && !compact ? (
        <Text style={[styles.toolPreview, { color: colors.mutedForeground }]} numberOfLines={1}>
          {truncate(detailPreview.replace(/\s+/g, ' ').trim(), 130)}
        </Text>
      ) : null}

      {open ? (
        <View style={[styles.toolBody, { borderTopColor: colors.border }]}>
          {summary ? (
            <Text selectable style={[styles.toolSummary, { color: colors.foreground }]}>
              {summary}
            </Text>
          ) : null}
          {metadataChips.length ? (
            <View style={styles.toolChips}>
              {metadataChips.map((chip) => (
                <View
                  key={chip.key}
                  style={[styles.toolChip, { backgroundColor: colors.codeBackground, borderColor: colors.codeBorder }]}
                >
                  <Text style={[styles.toolChipText, { color: colors.mutedForeground }]} numberOfLines={1}>
                    {chip.key}: {chip.value}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {input ? (
            <View style={styles.toolSection}>
              <Text style={[styles.toolSectionTitle, { color: colors.mutedForeground }]}>{inputLabel}</Text>
              <ScrollView
                style={[styles.toolCode, { backgroundColor: colors.codeBackground, borderColor: colors.codeBorder }]}
                contentContainerStyle={styles.toolCodeContent}
                nestedScrollEnabled
              >
                <Text selectable style={[styles.toolCodeText, { color: colors.foreground }]}>
                  {truncate(input, 12000)}
                </Text>
              </ScrollView>
            </View>
          ) : null}
          {output ? (
            <View style={styles.toolSection}>
              <View style={styles.toolSectionHead}>
                <Text style={[styles.toolSectionTitle, { color: colors.mutedForeground }]}>Saída</Text>
                <CopyButton value={output} compact />
              </View>
              <ScrollView
                style={[styles.toolCode, { backgroundColor: colors.codeBackground, borderColor: colors.codeBorder }]}
                contentContainerStyle={styles.toolCodeContent}
                nestedScrollEnabled
              >
                <Text selectable style={[styles.toolCodeText, { color: colors.foreground }]}>
                  {truncate(output, 24000)}
                </Text>
              </ScrollView>
            </View>
          ) : null}
          {error ? (
            <View style={[styles.toolError, { backgroundColor: colors.errorSurface, borderColor: colors.destructive }]}>
              <AlertTriangle size={13} color={colors.destructive} strokeWidth={2.2} />
              <Text selectable style={[styles.toolErrorText, { color: colors.destructive }]}>
                {truncate(error, 6000)}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function SkillRow({ part }: { part: SkillPart }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const detail = safeDetail(part.text);
  return (
    <View style={[styles.skill, { borderColor: colors.border, backgroundColor: colors.primaryMuted }]}>
      <Pressable
        onPress={() => detail && setOpen((value) => !value)}
        style={styles.toolHead}
        accessibilityRole="button"
        accessibilityLabel={`Skill ${part.name}`}
      >
        <Sparkles size={13} color={colors.primary} strokeWidth={2.2} />
        <Text style={[styles.toolName, { color: colors.foreground }]} numberOfLines={1}>
          {part.name}
        </Text>
        <Text style={[styles.toolStatus, { color: colors.primary }]}>skill</Text>
        {detail ? (
          open ? (
            <ChevronDown size={14} color={colors.mutedForeground} />
          ) : (
            <ChevronRight size={14} color={colors.mutedForeground} />
          )
        ) : null}
      </Pressable>
      {open && detail ? (
        <Text selectable style={[styles.toolPreview, { color: colors.mutedForeground }]}>
          {truncate(detail, 6000)}
        </Text>
      ) : null}
    </View>
  );
}

function Reasoning({ text }: { text: string }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);

  return (
    <View style={[styles.reasoning, { borderColor: colors.border }]}>
      <Pressable onPress={() => setOpen((value) => !value)} style={styles.reasoningHead}>
        <Brain size={13} color={colors.mutedForeground} strokeWidth={2.2} />
        <Text style={[styles.reasoningTitle, { color: colors.mutedForeground }]}>
          Raciocínio
        </Text>
        {open ? (
          <ChevronDown size={14} color={colors.mutedForeground} />
        ) : (
          <ChevronRight size={14} color={colors.mutedForeground} />
        )}
      </Pressable>
      {open ? (
        <Text selectable style={[styles.reasoningText, { color: colors.mutedForeground }]}>
          {text}
        </Text>
      ) : null}
    </View>
  );
}

/** Linha única que diz o que está rodando agora, sem poluir a conversa. */
function liveSummary(parts: MessagePart[]): string {
  const running = [...parts]
    .reverse()
    .find((part): part is ToolPart => part.type === 'tool' && part.status !== 'done' && part.status !== 'error');
  if (running) {
    const detail = toolSummary(safeDetail(running.input), running.title);
    const label = toolLabel(running.name);
    return detail ? `${label} · ${truncate(detail.replace(/\s+/g, ' ').trim(), 90)}` : label;
  }
  const skills = parts.filter((part): part is SkillPart => part.type === 'skill');
  if (skills.length > 0) return `usando skill ${skills[skills.length - 1].name}`;
  const reasoning = parts.some((part) => part.type === 'reasoning' && part.text.trim().length > 0);
  return reasoning ? 'analisando o contexto' : 'pensando';
}

interface ActivityGroupProps {
  tools: ToolPart[];
}

/** Durante a execução só aparece o estado atual; o histórico abre no toque. */
function ActivityGroup({ tools }: ActivityGroupProps) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const expanded = open;
  const errors = tools.filter((tool) => tool.status === 'error').length;
  const running = tools.filter((tool) => tool.status !== 'done' && tool.status !== 'error').length;
  const statusLabel = running > 0 ? `${running} em execução` : errors > 0 ? `${errors} com erro` : 'concluído';
  const statusColor = running > 0 ? colors.warning : errors > 0 ? colors.destructive : colors.success;

  return (
    <View style={styles.activity}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        style={[styles.activityHead, { borderColor: colors.border, backgroundColor: colors.surface }]}
        accessibilityRole="button"
        accessibilityLabel={`Ferramentas: ${statusLabel}`}
      >
        <Wrench size={12} color={colors.mutedForeground} strokeWidth={2.2} />
        <Text style={[styles.activityTitle, { color: colors.mutedForeground }]}>
          {tools.length === 1 ? 'ferramenta' : `${tools.length} ferramentas`}
        </Text>
        <View style={[styles.toolDot, { backgroundColor: statusColor }]} />
        <Text style={[styles.toolStatus, { color: statusColor }]}>{statusLabel}</Text>
        {expanded ? (
          <ChevronDown size={13} color={colors.mutedForeground} />
        ) : (
          <ChevronRight size={13} color={colors.mutedForeground} />
        )}
      </Pressable>
      {expanded ? (
        <View style={styles.activityBody}>
          {tools.map((tool, index) => (
            <ToolRow key={tool.id ?? `tool-${tool.name}-${index}`} part={tool} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

interface MessageItemProps {
  message: OpenCodeMessage;
  fontSize?: number;
  showAvatar?: boolean;
}

export const MessageItem = React.memo(function MessageItem({
  message,
  fontSize = 15.5,
  showAvatar = true,
}: MessageItemProps) {
  const { colors } = useTheme();
  const parts: MessagePart[] = message.parts ?? (message.content ? [{ type: 'text', text: message.content }] : []);
  const text = cleanText(
    stripPersona(
      parts
        .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
        .map((part) => part.text)
        .join('\n\n')
    )
  );
  const hasText = parts.some((part) => part.type === 'text' && part.text.trim().length > 0);
  const hasTimeline = parts.some((part) => {
    if (part.type === 'text' || part.type === 'reasoning') return part.text.trim().length > 0;
    return true;
  });

  if (message.role === 'user') {
    return (
      <FadeIn>
        <View style={styles.userRow}>
          <View
            style={[
              styles.userBubble,
              { backgroundColor: colors.bubbleUser, borderColor: colors.bubbleUserBorder },
            ]}
          >
            <Text selectable style={{ color: colors.foreground, fontSize, lineHeight: Math.round(fontSize * 1.45) }}>
              {cleanText(stripPersona(message.content))}
            </Text>
          </View>
        </View>
      </FadeIn>
    );
  }

  const model = message.model;
  const tokens = message.tokens;
  const meta = [
    model,
    tokens ? `${formatCount(tokens.output)} tok` : null,
    message.cost ? `$${message.cost.toFixed(4)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <FadeIn>
      <View style={styles.assistantRow}>
        <View style={styles.avatarColumn}>
          {showAvatar ? (
            <Avatar size={24} style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }} />
          ) : (
            <View style={styles.avatarSpacer} />
          )}
        </View>

        <View style={styles.assistantBody}>
          <View style={styles.timeline}>
            {message.streaming ? (
 <View style={styles.liveRow}>
 <View style={[styles.liveDot, { backgroundColor: colors.primary }]} />
 <Text numberOfLines={1} style={[styles.liveText, { color: colors.mutedForeground }]}>
 {liveSummary(parts)}
 </Text>
 </View>
 ) : null}
 {(() => {
 const nodes: React.ReactNode[] = [];
 // Fora do streaming as ferramentas vão para um bloco recolhível no fim:
 // o texto da resposta fica limpo em vez de intercalado com chamadas.
 const tools: ToolPart[] = [];
 if (!message.streaming) {
 parts.forEach((part) => {
 if (part.type === 'tool') tools.push(part);
 });
 }
 parts.forEach((part, index) => {
 if (part.type === 'reasoning' && part.text.trim()) {
 nodes.push(<Reasoning key={part.ordinal ?? `reasoning-${index}`} text={part.text} />);
 return;
 }
 if (part.type === 'text') {
 const rendered = cleanText(stripPersona(part.text));
 if (!rendered.trim()) return;
 nodes.push(
 <View key={part.ordinal ?? `text-${index}`}>
 <Markdown text={rendered} fontSize={fontSize} />
 </View>
 );
 return;
 }
 if (part.type === 'tool') {
 if (!message.streaming) return;
 // Durante a execução só a ação atual aparece, sem empilhar tudo.
 nodes.push(<ToolRow key={part.id ?? `tool-${part.name}-${index}`} part={part} compact />);
 return;
 }
 if (part.type === 'skill') {
 nodes.push(<SkillRow key={part.id ?? `skill-${part.name}-${index}`} part={part} />);
 }
 });
 if (tools.length > 0) {
 nodes.push(<ActivityGroup key="activity" tools={tools} />);
 }
 return nodes;
 })()}

            {message.streaming && !hasTimeline ? <ThinkingIndicator /> : null}
            {message.streaming && hasText ? <Caret /> : null}
          </View>

          {message.error ? (
            <View style={[styles.error, { backgroundColor: colors.errorSurface, borderColor: colors.destructive }]}>
              <AlertTriangle size={14} color={colors.destructive} strokeWidth={2.2} />
              <Text style={{ flex: 1, color: colors.destructive, fontSize: 12.5, lineHeight: 18 }}>
                {message.error}
              </Text>
            </View>
          ) : null}


          {!message.streaming && (text || meta) ? (
            <View style={styles.footer}>
              {text ? <CopyButton value={text} /> : null}
              {meta ? (
                <Text style={[styles.meta, { color: colors.mutedForeground }]}>{meta}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </FadeIn>
  );
});

const styles = StyleSheet.create({
  userRow: { alignItems: 'flex-end', paddingHorizontal: space.lg, marginVertical: 5 },
  userBubble: {
    maxWidth: '86%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    borderBottomRightRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  assistantRow: { flexDirection: 'row', paddingHorizontal: space.lg, marginVertical: 7 },
  avatarColumn: { width: 30, alignItems: 'flex-start', paddingTop: 2 },
  avatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSpacer: { width: 24 },
  assistantBody: { flex: 1, paddingLeft: 10 },
  timeline: { gap: 8 },
  skill: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  reasoning: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    alignSelf: 'flex-start',
    minWidth: 150,
  },
  reasoningHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reasoningTitle: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.2 },
  reasoningText: { marginTop: 6, fontSize: 12.5, lineHeight: 19 },
  tool: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  toolHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  toolName: { flex: 1, fontSize: 12.5, fontWeight: '600' },
  toolDot: { width: 6, height: 6, borderRadius: 3 },
  toolPreview: { fontSize: 11.5, marginTop: 4 },
 liveRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 1 },
 liveDot: {
 width: 7,
 height: 7,
 borderRadius: 4,
 opacity: 0.9,
 },
 liveText: { flex: 1, fontSize: 12, fontWeight: '600', letterSpacing: 0.1 },
 activity: { gap: 6 },
 activityHead: {
 flexDirection: 'row',
 alignItems: 'center',
 gap: 7,
 borderWidth: StyleSheet.hairlineWidth,
 borderRadius: radius.md,
 paddingHorizontal: 10,
 paddingVertical: 8,
 },
 activityTitle: { flex: 1, fontSize: 12, fontWeight: '600' },
 activityBody: { gap: 6, paddingLeft: 4 },
  toolDuration: { fontSize: 10.5, fontVariant: ['tabular-nums'] },
  toolStatus: { fontSize: 10.5, fontWeight: '600' },
  toolBody: { marginTop: 9, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, gap: 10 },
  toolSummary: { fontSize: 12, lineHeight: 18, fontWeight: '500' },
  toolChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  toolChip: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, maxWidth: '100%' },
  toolChipText: { fontSize: 10.5 },
  toolSection: { gap: 5 },
  toolSectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toolSectionTitle: { fontSize: 10, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  toolCode: { maxHeight: 280, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8 },
  toolCodeContent: { padding: 9 },
  toolCodeText: { fontSize: 11.5, lineHeight: 17, fontFamily: fonts.mono },
  toolError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 9,
  },
  toolErrorText: { flex: 1, fontSize: 11.5, lineHeight: 17 },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: 10,
    marginTop: 10,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
  },
  meta: { fontSize: 10.5, letterSpacing: 0.2 },
});
