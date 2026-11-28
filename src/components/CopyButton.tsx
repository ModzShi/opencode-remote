import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clipboard, Pressable, StyleSheet, Text } from 'react-native';
import { Check, Copy } from 'lucide-react-native';
import { useTheme } from '@/hooks/useTheme';
import { haptic } from '@/utils/haptics';

interface CopyButtonProps {
  value: string;
  label?: string;
  compact?: boolean;
}

export function CopyButton({ value, label = 'Copiar', compact = false }: CopyButtonProps) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const copy = useCallback(() => {
    if (!value) return;
    try {
      Clipboard.setString(value);
    } catch {
      return;
    }
    haptic('light');
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  }, [value]);

  const Icon = copied ? Check : Copy;
  return (
    <Pressable
      onPress={copy}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={copied ? 'Copiado' : label}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.compact : styles.withLabel,
        { opacity: pressed ? 0.55 : 1 },
      ]}
    >
      <Icon
        size={compact ? 13 : 14}
        color={copied ? colors.success : colors.mutedForeground}
        strokeWidth={2.1}
      />
      {compact ? null : (
        <Text style={[styles.label, { color: copied ? colors.success : colors.mutedForeground }]}>
          {copied ? 'Copiado' : label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  compact: { width: 26, height: 26, justifyContent: 'center', alignItems: 'center' },
  withLabel: { paddingVertical: 3, paddingHorizontal: 2 },
  label: { fontSize: 10.5, fontWeight: '600', letterSpacing: 0.1 },
});