import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, Play, Search, Square, X } from 'lucide-react-native';
import { useTheme } from '@/hooks/useTheme';
import { fonts, radius } from '@/theme';
import { FISH_VOICES } from '@/rafael/voices';
import { fishReady, speakFish, stopFish } from '@/rafael/fish';
import { haptic } from '@/utils/haptics';

interface VoicePickerProps {
  visible: boolean;
  selectedId?: string;
  onSelect: (voice: { id: string; name: string }) => void;
  onClose: () => void;
}

const PREVIEW_TEXT = 'Olá, eu sou sua assistente. É assim que a minha voz soa quando falo com você.';

export function VoicePicker({ visible, selectedId, onSelect, onClose }: VoicePickerProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const previewingRef = useRef<string | null>(null);

  const voices = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return FISH_VOICES;
    return FISH_VOICES.filter(
      (voice) =>
        voice.name.toLowerCase().includes(term) || voice.lang.toLowerCase().includes(term)
    );
  }, [query]);

  const stopAudio = useCallback(() => {
    try {
      stopFish();
    } catch {
      // módulo de áudio ausente: nada para parar
    }
    previewingRef.current = null;
  }, []);

  const stopPreview = useCallback(() => {
    stopAudio();
    setPreviewing(null);
  }, [stopAudio]);

  const togglePreview = useCallback(
    (id: string) => {
      haptic('light');
      if (previewingRef.current === id) {
        stopPreview();
        return;
      }
      stopPreview();
      previewingRef.current = id;
      setPreviewing(id);
      const started = speakFish(
        PREVIEW_TEXT,
        undefined,
        () => {
          if (previewingRef.current === id) {
            previewingRef.current = null;
            setPreviewing(null);
          }
        },
        id,
        true
      );
      if (!started) {
        previewingRef.current = null;
        setPreviewing(null);
      }
    },
    [stopPreview]
  );

  const choose = useCallback(
    (id: string, name: string) => {
      stopPreview();
      haptic('success');
      onSelect({ id, name });
    },
    [onSelect, stopPreview]
  );

  const close = useCallback(() => {
    stopPreview();
    onClose();
  }, [onClose, stopPreview]);

  useEffect(() => {
    if (!visible) stopAudio();
  }, [stopAudio, visible]);

  useEffect(
    () => () => {
      stopAudio();
    },
    [stopAudio]
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={close}
      onShow={() => setPreviewing(null)}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: colors.border }]} />
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={[styles.title, { color: colors.foreground }]}>Voz do assistente</Text>
              <Text style={[styles.hint, { color: colors.mutedForeground }]}>
                {FISH_VOICES.length} vozes do Fish Audio · toque em ▶ para ouvir
              </Text>
            </View>
            <Pressable onPress={close} hitSlop={10} style={styles.close}>
              <X size={19} color={colors.mutedForeground} />
            </Pressable>
          </View>

          <View style={[styles.search, { backgroundColor: colors.muted, borderColor: colors.border }]}>
            <Search size={15} color={colors.mutedForeground} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar voz"
              placeholderTextColor={colors.mutedForeground}
              style={[styles.searchInput, { color: colors.foreground }]}
              autoCorrect={false}
              returnKeyType="search"
              clearButtonMode="while-editing"
            />
          </View>

          <FlatList
            data={voices}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.list}
            renderItem={({ item }) => {
              const active = item.id === selectedId;
              const playing = item.id === previewing;
              return (
                <View
                  style={[
                    styles.voiceRow,
                    {
                      backgroundColor: active ? colors.primaryMuted : colors.surface,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Pressable
                    onPress={() => choose(item.id, item.name)}
                    style={({ pressed }) => [styles.voiceMain, pressed && { opacity: 0.7 }]}
                  >
                    <View style={styles.voiceText}>
                      <Text style={[styles.voiceName, { color: colors.foreground }]} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={[styles.voiceLang, { color: colors.mutedForeground }]}>
                        {item.lang.toUpperCase()}
                      </Text>
                    </View>
                    {active ? <Check size={17} color={colors.primary} /> : null}
                  </Pressable>

                  <Pressable
                    onPress={() => togglePreview(item.id)}
                    disabled={!fishReady}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={playing ? 'Parar prévia da voz' : 'Ouvir prévia da voz'}
                    style={({ pressed }) => [
                      styles.previewButton,
                      {
                        backgroundColor: playing ? colors.primary : colors.muted,
                        borderColor: playing ? colors.primary : colors.border,
                        opacity: !fishReady ? 0.4 : pressed ? 0.6 : 1,
                      },
                    ]}
                  >
                    {playing ? (
                      <Square size={12} color={colors.primaryForeground} fill={colors.primaryForeground} />
                    ) : (
                      <Play size={13} color={colors.foreground} fill={colors.foreground} />
                    )}
                  </Pressable>
                </View>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    maxHeight: '82%',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  grabber: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 14 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  hint: {
    fontSize: 11.5,
  },
  close: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: fonts.ui,
    paddingVertical: 0,
  },
  list: {
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  voiceMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 2,
  },
  voiceText: {
    flex: 1,
    gap: 1,
  },
  voiceName: {
    fontSize: 14,
    fontWeight: '500',
  },
  voiceLang: {
    fontSize: 10,
    letterSpacing: 0.4,
  },
  previewButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
