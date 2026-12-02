import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { useTheme } from '@/hooks/useTheme';
import { useAppStore } from '@/store';
import { ACCENT_PRESETS } from '@/theme/accents';
import { Avatar } from '@/components/Avatar';
import { Button, Card } from '@/components/ui';
import { VoicePicker } from '@/components/VoicePicker';
import { stopNarration } from '@/rafael/narrator';
import { FISH_VOICES, voiceLabel } from '@/rafael/voices';
import { findOrbStyle, ORB_STYLES, Orb, type OrbStyle } from '@/rafael/Orb';
import { OrbPicker } from '@/components/OrbPicker';
import { ColorSheet } from '@/components/ColorSheet';
import {
  Check,
  ChevronRight,
  Copy,
  Globe,
  Info,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Sun,
  Trash2,
} from 'lucide-react-native';
import { radius } from '@/theme';
import {
  installedVersion,
  otaEnabled,
  otaInfo,
  reloadForUpdate,
  syncOtaUpdate,
} from '@/utils/updates';

type ThemeOption = 'system' | 'light' | 'dark';

const THEMES: { value: ThemeOption; label: string; icon: typeof Monitor }[] = [
  { value: 'system', label: 'Sistema', icon: Monitor },
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
];

const STATUS_LABEL: Record<string, string> = {
  connected: 'Conectado',
  connecting: 'Conectando…',
  reconnecting: 'Reconectando…',
  disconnected: 'Desconectado',
  error: 'Falha na conexão',
};

const TTS_MODELS = ['s2.1-pro-free', 's2-pro', 's1'];
const SUMMARY_MODES: { value: 'auto' | 'full' | 'off'; label: string }[] = [
  { value: 'auto', label: 'Resumo' },
  { value: 'full', label: 'Completo' },
  { value: 'off', label: 'Sem voz' },
];

const VOICE_SPEEDS = [
  { value: '1', label: '1x' },
  { value: '1.12', label: '1,12x' },
  { value: '1.25', label: '1,25x' },
  { value: '1.4', label: '1,4x' },
  { value: '1.55', label: '1,55x' },
];

const VOICE_VOLUMES = [
  { value: '0', label: 'Normal' },
  { value: '6', label: '+6 dB' },
  { value: '10', label: '+10 dB' },
  { value: '14', label: '+14 dB' },
];

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();

  const settings = useAppStore((state) => state.settings);
  const setSettings = useAppStore((state) => state.setSettings);
  const resetSettings = useAppStore((state) => state.resetSettings);
  const pairedSession = useAppStore((state) => state.pairedSession);
  const connectionStatus = useAppStore((state) => state.connectionStatus);
  const clearPairing = useAppStore((state) => state.clearPairing);
  const clearTerminal = useAppStore((state) => state.clearTerminal);
  const sessions = useAppStore((state) => state.sessions);
  const outputCount = useAppStore((state) => state.terminalOutput.length);

  const [copied, setCopied] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const orbStyle = findOrbStyle(settings.rafaelOrb);
  const colorFrom = settings.rafaelColorFrom ?? '#7EE7FF';
  const colorTo = settings.rafaelColorTo ?? '#9D8BFF';
  const cycle = settings.rafaelColorCycle ?? true;

  const [voicePicker, setVoicePicker] = useState(false);
  const [orbPicker, setOrbPicker] = useState(false);
  const [colorSheet, setColorSheet] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const changeFontSize = (delta: number) => {
    const next = Math.min(22, Math.max(11, settings.fontSize + delta));
    setSettings({ fontSize: next });
  };

  const copyDebugInfo = () => {
    const info = {
      app: 'OpenCode Remote',
      version: Constants.expoConfig?.version ?? '1.0.0',
      build: Constants.expoConfig?.ios?.buildNumber ?? '1',
      platform: Platform.OS,
      osVersion: String(Platform.Version),
      theme: settings.theme,
      paired: Boolean(pairedSession),
      endpoint: pairedSession?.endpoint ?? null,
      sessions: sessions.length,
      outputLines: outputCount,
    };

    try {
      Clipboard.setString(JSON.stringify(info, null, 2));
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      Alert.alert('Não foi possível copiar', JSON.stringify(info, null, 2));
    }
  };

  const checkUpdates = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    const result = await syncOtaUpdate(false);
    setCheckingUpdate(false);

    if (result === 'ready') {
      Alert.alert('Atualização pronta', 'O novo código já foi baixado. Reinicie para aplicar.', [
        { text: 'Depois', style: 'cancel' },
        { text: 'Reiniciar', onPress: () => void reloadForUpdate() },
      ]);
      return;
    }
    if (result === 'none') {
      Alert.alert('Tudo em dia', `Você está na versão ${installedVersion()}.`);
      return;
    }
    if (result === 'unavailable') {
      Alert.alert(
        'Atualização automática indisponível',
        'Este build ainda não inclui o OTA. Instale a versão 1.4.0 uma vez; depois as próximas chegam sozinhas.'
      );
      return;
    }
    Alert.alert('Não deu para verificar', 'Tente novamente em alguns instantes.');
  };

  const confirmResetSettings = () => {
    Alert.alert('Restaurar padrões', 'As preferências voltam ao padrão de fábrica.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Restaurar', style: 'destructive', onPress: resetSettings },
    ]);
  };

  const confirmClearData = () => {
    Alert.alert(
      'Limpar dados',
      'Remove o pareamento, as preferências e o histórico do terminal.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Limpar',
          style: 'destructive',
          onPress: () => {
            clearPairing();
            clearTerminal();
            resetSettings();
          },
        },
      ]
    );
  };

  const statusColor =
    connectionStatus === 'connected'
      ? colors.success
      : connectionStatus === 'error'
        ? colors.destructive
        : colors.warning;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 28 },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={[styles.pageTitle, { color: colors.foreground }]}>Ajustes</Text>

      <View style={[styles.profileRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Avatar size={54} style={{ borderWidth: 1, borderColor: colors.border }} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.profileName, { color: colors.foreground }]}>OpenCode Remote</Text>
          <Text style={[styles.profileHint, { color: colors.mutedForeground }]}>
            {connectionStatus === 'connected' ? 'conectado ao seu PC' : 'seu PC no bolso'}
          </Text>
        </View>
      </View>

      <Section title="Aparência">
        <View style={styles.themeRow}>
          {THEMES.map(({ value, label, icon: Icon }) => {
            const active = settings.theme === value;
            return (
              <Pressable
                key={value}
                onPress={() => setSettings({ theme: value })}
                style={[
                  styles.themeOption,
                  {
                    backgroundColor: active ? colors.primaryMuted : colors.muted,
                    borderColor: active ? colors.primary : 'transparent',
                  },
                ]}
              >
                <Icon
                  size={17}
                  color={active ? colors.primary : colors.mutedForeground}
                />
                <Text
                  style={[
                    styles.themeLabel,
                    { color: active ? colors.primary : colors.mutedForeground },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <View style={styles.paddedRow}>
          <Text style={[styles.rowLabel, { color: colors.foreground }]}>Cor de destaque</Text>
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>
            Sub-cores prontas: {ACCENT_PRESETS.find((item) => item.id === (settings.accentPreset ?? 'neon'))?.name ?? 'Neon'}
          </Text>
          <View style={styles.accentRow}>
            {ACCENT_PRESETS.map((preset) => {
              const active = (settings.accentPreset ?? 'neon') === preset.id;
              const tone = isDark ? preset.dark : preset.light;
              return (
                <Pressable
                  key={preset.id}
                  onPress={() => setSettings({ accentPreset: preset.id })}
                  style={styles.accentItem}
                  accessibilityRole="button"
                  accessibilityLabel={`Cor ${preset.name}`}
                >
                  <View
                    style={[
                      styles.accentDot,
                      {
                        backgroundColor: tone.primary,
                        borderColor: active ? colors.foreground : 'transparent',
                      },
                    ]}
                  >
                    {active ? (
                      <Check size={14} color={isDark ? '#00131A' : '#FFFFFF'} strokeWidth={3} />
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.accentLabel,
                      { color: active ? colors.foreground : colors.mutedForeground },
                    ]}
                  >
                    {preset.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={[styles.rowLabel, { color: colors.foreground }]}>
              Tamanho da fonte
            </Text>
            <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>
              Texto do terminal
            </Text>
          </View>
          <View style={[styles.stepper, { backgroundColor: colors.muted }]}>
            <Pressable
              onPress={() => changeFontSize(-1)}
              style={styles.stepperButton}
              hitSlop={8}
            >
              <Text style={[styles.stepperSymbol, { color: colors.foreground }]}>−</Text>
            </Pressable>
            <Text style={[styles.stepperValue, { color: colors.foreground }]}>
              {settings.fontSize}px
            </Text>
            <Pressable
              onPress={() => changeFontSize(1)}
              style={styles.stepperButton}
              hitSlop={8}
            >
              <Text style={[styles.stepperSymbol, { color: colors.foreground }]}>+</Text>
            </Pressable>
          </View>
        </View>
      </Section>

      <Section title="Terminal">
        <ToggleRow
          label="Números de linha"
          hint="Mostra a numeração à esquerda"
          value={settings.showLineNumbers}
          onChange={(value) => setSettings({ showLineNumbers: value })}
        />
        <ToggleRow
          label="Modo compacto"
          hint="Menos espaço entre as linhas"
          value={settings.compactMode}
          onChange={(value) => setSettings({ compactMode: value })}
        />
        <ToggleRow
          label="Rolagem automática"
          hint="Acompanha a saída mais recente"
          value={settings.autoScroll}
          onChange={(value) => setSettings({ autoScroll: value })}
          last
        />
      </Section>

      <Section title="Comportamento">
        <ToggleRow
          label="Auto-conectar"
          hint="Reconecta ao abrir o app"
          value={settings.autoConnect}
          onChange={(value) => setSettings({ autoConnect: value })}
        />
        <ToggleRow
          label="Vibração"
          hint="Feedback tátil nas ações"
          value={settings.hapticsEnabled}
          onChange={(value) => setSettings({ hapticsEnabled: value })}
        />
        <ToggleRow
          label="Avisos em segundo plano"
          hint="Notifica quando a tarefa termina ou pede permissão"
          value={settings.backgroundNotifications ?? true}
          onChange={(value) => setSettings({ backgroundNotifications: value })}
          last
        />
      </Section>

      <Section title="Rafael">
        <Row
          label="Voz"
          hint={`${FISH_VOICES.length} vozes do Fish Audio`}
          onPress={() => setVoicePicker(true)}
          right={
            <Text style={[styles.valueText, { color: colors.primary }]}>
              {voiceLabel(settings.rafaelVoiceId)}
            </Text>
          }
        />

        <View style={styles.paddedRow}>
          <Text style={[styles.rowLabel, { color: colors.foreground }]}>Modelo de voz</Text>
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>
            s2.1-pro-free fala sem gastar crédito
          </Text>
          <Chips
            options={TTS_MODELS.map((model) => ({ value: model, label: model }))}
            value={settings.rafaelTtsModel ?? 's2.1-pro-free'}
            onChange={(value) => setSettings({ rafaelTtsModel: value })}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <View style={styles.paddedRow}>
          <Text style={[styles.rowLabel, { color: colors.foreground }]}>Resposta falada</Text>
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>
            Completa, resumida ou sem voz
          </Text>
          <Chips
            options={SUMMARY_MODES}
            value={settings.rafaelSummary ?? 'auto'}
            onChange={(value) => {
              if (value === 'off') stopNarration();
              setSettings({ rafaelSummary: value as 'auto' | 'full' | 'off' });
            }}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <View style={styles.paddedRow}>
          <Text style={[styles.rowLabel, { color: colors.foreground }]}>Velocidade da voz</Text>
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>
            Mais rápido sem embolar (Fish e voz do iOS)
          </Text>
          <Chips
            options={VOICE_SPEEDS}
            value={String(settings.rafaelVoiceSpeed ?? 1.25)}
            onChange={(value) => setSettings({ rafaelVoiceSpeed: Number(value) })}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <View style={styles.paddedRow}>
          <Text style={[styles.rowLabel, { color: colors.foreground }]}>Volume da voz</Text>
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>
            Ganho em dB aplicado na fala do Fish Audio
          </Text>
          <Chips
            options={VOICE_VOLUMES}
            value={String(settings.rafaelVoiceVolume ?? 10)}
            onChange={(value) => setSettings({ rafaelVoiceVolume: Number(value) })}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <Row
          label="Orbe"
          hint={ORB_STYLES.find((item) => item.id === orbStyle)?.name ?? 'Partículas'}
          onPress={() => setOrbPicker(true)}
          right={
            <View style={styles.valueRow}>
              <Orb
                size={34}
                state="speaking"
                style={orbStyle}
                colorFrom={colorFrom}
                colorTo={colorTo}
                cycle={cycle}
                animate={false}
              />
              <ChevronRight size={16} color={colors.mutedForeground} />
            </View>
          }
        />

        <Row
          label="Cores do orbe"
          hint={cycle ? 'Paleta viva (troca sozinha)' : 'Duas cores fixas'}
          onPress={() => setColorSheet(true)}
          right={
            <View style={styles.valueRow}>
              <View style={[styles.colorDot, { backgroundColor: colorFrom }]} />
              <View style={[styles.colorDot, { backgroundColor: colorTo, marginLeft: -5 }]} />
              <ChevronRight size={16} color={colors.mutedForeground} />
            </View>
          }
          last
        />
      </Section>

      <Section title="Conexão">
        {pairedSession ? (
          <>
            <View style={styles.row}>
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: colors.foreground }]}>
                  {STATUS_LABEL[connectionStatus] ?? connectionStatus}
                </Text>
                <Text
                  style={[styles.rowHint, { color: colors.mutedForeground }]}
                  numberOfLines={1}
                >
                  {pairedSession.endpoint}
                </Text>
              </View>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <View style={styles.paddedRow}>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Trash2 size={15} color={colors.destructive} />}
                onPress={() =>
                  Alert.alert(
                    'Desconectar',
                    'Você precisará escanear o QR Code novamente.',
                    [
                      { text: 'Cancelar', style: 'cancel' },
                      { text: 'Desconectar', style: 'destructive', onPress: clearPairing },
                    ]
                  )
                }
                textStyle={{ color: colors.destructive }}
              >
                Desconectar
              </Button>
            </View>
          </>
        ) : (
          <View style={styles.paddedRow}>
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
              Nenhum PC pareado ainda.
            </Text>
          </View>
        )}
      </Section>

      <Section title="Atualizações">
        <ToggleRow
          label="Atualizações automáticas"
          hint="Baixa e aplica o código novo sem reinstalar o app"
          value={settings.autoUpdates ?? true}
          onChange={(value) => setSettings({ autoUpdates: value })}
        />
        <Row
          label="Versão instalada"
          hint={otaEnabled() ? 'OTA ativo neste build' : 'Somente release nativa'}
          right={
            <Text style={[styles.valueText, { color: colors.mutedForeground }]}>
              v{installedVersion()}
            </Text>
          }
        />
        <Row
          label={checkingUpdate ? 'Verificando…' : 'Procurar atualização'}
          hint={
            otaEnabled()
              ? otaInfo().embedded
                ? 'Este é o pacote embutido no app'
                : `Pacote OTA ${(otaInfo().updateId ?? '').slice(0, 8)}`
              : 'Disponível a partir da 1.4.0'
          }
          onPress={checkUpdates}
          right={
            checkingUpdate ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <RefreshCw size={17} color={colors.mutedForeground} />
            )
          }
          last
        />
      </Section>

      <Section title="Dados e suporte">
        <Row
          label="Copiar informações"
          hint="Versão, conexão e estado do app"
          onPress={copyDebugInfo}
          right={
            copied ? (
              <Check size={17} color={colors.success} />
            ) : (
              <Copy size={17} color={colors.mutedForeground} />
            )
          }
        />
        <Row
          label="OpenCode no GitHub"
          hint="Abrir repositório oficial"
          onPress={() => Linking.openURL('https://github.com/sst/opencode')}
          right={<Globe size={17} color={colors.mutedForeground} />}
        />
        <Row
          label="Restaurar padrões"
          hint="Voltar as preferências originais"
          onPress={confirmResetSettings}
          right={<RotateCcw size={17} color={colors.mutedForeground} />}
        />
        <Row
          label="Limpar dados"
          hint="Pareamento, preferências e histórico"
          onPress={confirmClearData}
          destructive
          right={<Trash2 size={17} color={colors.destructive} />}
          last
        />
      </Section>

      <OrbPicker
        visible={orbPicker}
        value={orbStyle}
        colorFrom={colorFrom}
        colorTo={colorTo}
        cycle={cycle}
        onSelect={(style: OrbStyle) => setSettings({ rafaelOrb: style })}
        onClose={() => setOrbPicker(false)}
      />

      <ColorSheet
        visible={colorSheet}
        orb={orbStyle}
        colorFrom={colorFrom}
        colorTo={colorTo}
        cycle={cycle}
        onChangeFrom={(color) => setSettings({ rafaelColorFrom: color })}
        onChangeTo={(color) => setSettings({ rafaelColorTo: color })}
        onChangeCycle={(value) => setSettings({ rafaelColorCycle: value })}
        onClose={() => setColorSheet(false)}
      />

      <VoicePicker
        visible={voicePicker}
        selectedId={settings.rafaelVoiceId}
        onSelect={(voice) => {
          setSettings({ rafaelVoiceId: voice.id, rafaelVoiceName: voice.name });
          setVoicePicker(false);
        }}
        onClose={() => setVoicePicker(false)}
      />

      <View style={styles.footer}>
        <Info size={13} color={colors.mutedForeground} />
        <Text style={[styles.footerText, { color: colors.mutedForeground }]}>
          OpenCode Remote v{Constants.expoConfig?.version ?? '1.0.0'} · build{' '}
          {Constants.expoConfig?.ios?.buildNumber ?? '1'}
        </Text>
      </View>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>
        {title.toUpperCase()}
      </Text>
      <Card padding="none">{children}</Card>
    </View>
  );
}

function Row({
  label,
  hint,
  right,
  onPress,
  destructive,
  last,
}: {
  label: string;
  hint?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  destructive?: boolean;
  last?: boolean;
}) {
  const { colors } = useTheme();

  const content = (
    <>
      <View style={styles.rowText}>
        <Text
          style={[
            styles.rowLabel,
            { color: destructive ? colors.destructive : colors.foreground },
          ]}
        >
          {label}
        </Text>
        {hint ? (
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>{hint}</Text>
        ) : null}
      </View>
      {right}
    </>
  );

  const rowStyle = [
    styles.row,
    !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  ];

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [rowStyle, pressed && { opacity: 0.65 }]}
      >
        {content}
      </Pressable>
    );
  }

  return <View style={rowStyle}>{content}</View>;
}

function Chips({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.chips}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            style={[
              styles.chip,
              {
                backgroundColor: active ? colors.primaryMuted : colors.muted,
                borderColor: active ? colors.primary : 'transparent',
              },
            ]}
          >
            <Text
              style={[
                styles.chipText,
                { color: active ? colors.primary : colors.mutedForeground },
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onChange,
  last,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  last?: boolean;
}) {
  const { colors, isDark } = useTheme();
  return (
    <View
      style={[
        styles.row,
        !last && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: colors.foreground }]}>{label}</Text>
        {hint ? (
          <Text style={[styles.rowHint, { color: colors.mutedForeground }]}>{hint}</Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.muted, true: colors.primary }}
        thumbColor={isDark ? '#F4F6FA' : '#FFFFFF'}
        ios_backgroundColor={colors.muted}
        style={styles.switch}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    gap: 16,
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
    marginBottom: 2,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    padding: 13,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  profileName: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  profileHint: {
    fontSize: 12,
  },
  accentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 12,
  },
  accentItem: {
    alignItems: 'center',
    gap: 5,
    width: 52,
  },
  accentDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accentLabel: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  section: {
    gap: 7,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginLeft: 4,
  },
  themeRow: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
  },
  themeOption: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 11,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  themeLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    minHeight: 52,
  },
  paddedRow: {
    padding: 14,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowLabel: {
    fontSize: 14.5,
    fontWeight: '500',
  },
  rowHint: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.sm,
    paddingHorizontal: 2,
  },
  stepperButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperSymbol: {
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 20,
  },
  stepperValue: {
    fontSize: 12.5,
    fontWeight: '700',
    minWidth: 34,
    textAlign: 'center',
  },
  switch: {
    transform: [{ scale: 0.9 }],
  },
  valueText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  colorDot: { width: 14, height: 14, borderRadius: 7, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.25)' },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: 2,
  },
  emptyText: {
    fontSize: 13,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 4,
  },
  footerText: {
    fontSize: 11,
  },
});
