import React, { useRef, useState } from 'react';
import {
  Alert,
  Clipboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/hooks/useTheme';
import { useAppStore } from '@/store';
import { Button, Card, Input } from '@/components/ui';
import { QRScanner } from '@/components/QRScanner';
import { connectionKey, normalizeEndpoint, parsePairingPayload } from '@/utils/pairing';
import { refreshModels, resetModels } from '@/rafael/models';
import { websocket } from '@/utils/websocket';
import { PairingData } from '@/types';
import {
  Camera,
  Check,
  Clipboard as ClipboardIcon,
  Copy,
  QrCode,
  Settings as SettingsIcon,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react-native';
import { fonts, radius } from '@/theme';

function connectionHost(endpoint: string): string {
  return endpoint
    .split('?')[0]
    .split('/api/event')[0]
    .replace(/^(https?|wss?):\/\//i, '')
    .replace(/\/+$/, '');
}

function connectionModeLabel(connection: PairingData): string {
  return connection.authMode === 'deepai' ? 'Deep IA' : 'OpenCode';
}

const STATUS_LABEL: Record<string, string> = {
  connected: 'Conectado',
  connecting: 'Conectando…',
  reconnecting: 'Reconectando…',
  disconnected: 'Desconectado',
  error: 'Falha na conexão',
};

export default function PairingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();

  const pairedSession = useAppStore((state) => state.pairedSession);
  const connectionStatus = useAppStore((state) => state.connectionStatus);
  const connectionError = useAppStore((state) => state.connectionError);
  const setPairedSession = useAppStore((state) => state.setPairedSession);
  const settings = useAppStore((state) => state.settings);
  const clearPairing = useAppStore((state) => state.clearPairing);
  const savedConnections = useAppStore((state) => state.savedConnections ?? []);
  const forgetConnection = useAppStore((state) => state.forgetConnection);
  const setActiveSession = useAppStore((state) => state.setActiveSession);

  const [mode, setMode] = useState<'scan' | 'manual'>('scan');
  const [protocol, setProtocol] = useState<'opencode' | 'deepai'>(
    pairedSession?.authMode === 'deepai' ? 'deepai' : 'opencode'
  );
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [copied, setCopied] = useState(false);

  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyPairing = async (data: PairingData) => {
    try {
      // Catálogo de modelos é por PC: nunca reaproveite o cache de outro pareamento.
      resetModels();
      const current = useAppStore.getState().pairedSession;
      if (!current || connectionKey(current) !== connectionKey(data)) {
        setActiveSession(null);
      }
      // Guarda o pareamento antes de conectar para o ConnectionManager não derrubar a conexão.
      setPairedSession(data);
      const connected = await websocket.connect(data);

      if (!connected) {
        const err = useAppStore.getState().connectionError;
        Alert.alert('Falha no pareamento', err ?? 'Não foi possível conectar ao PC.');
        return;
      }

      void refreshModels(true);
      if (settings.hapticsEnabled) Vibration.vibrate(40);
      router.replace('/(tabs)/terminal');
    } catch (error: any) {
      Alert.alert('Erro ao parear', error?.message ?? 'Erro desconhecido');
    }
  };

  const switchConnection = async (target: PairingData) => {
    const current = useAppStore.getState().pairedSession;
    if (current && connectionKey(current) === connectionKey(target)) return;

    try {
      resetModels();
      if (target.authMode) setProtocol(target.authMode);
      setActiveSession(null);
      setPairedSession(target);
      const connected = await websocket.connect(target);

      if (!connected) {
        const err = useAppStore.getState().connectionError;
        Alert.alert('Falha ao trocar de servidor', err ?? 'Não foi possível conectar.');
        return;
      }

      void refreshModels(true);
      if (settings.hapticsEnabled) Vibration.vibrate(40);
      router.replace('/(tabs)/terminal');
    } catch (error: any) {
      Alert.alert('Erro ao trocar de servidor', error?.message ?? 'Erro desconhecido');
    }
  };

  const confirmForgetConnection = (connection: PairingData) => {
    const modeLabel = connection.authMode === 'deepai' ? 'Deep IA' : 'OpenCode';
    const host = connectionHost(connection.endpoint);

    Alert.alert(
      'Remover conexão?',
      `O pareamento ${modeLabel} • ${host} será apagado das conexões salvas. O histórico de conversas não é afetado.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Remover',
          style: 'destructive',
          onPress: () => {
            const active = useAppStore.getState().pairedSession;
            if (active && connectionKey(active) === connectionKey(connection)) {
              websocket.disconnect();
            }
            forgetConnection(connection);
            if (settings.hapticsEnabled) Vibration.vibrate(20);
          },
        },
      ]
    );
  };

  const handleScan = (raw: string): boolean => {
    const parsed = parsePairingPayload(raw);
    if (!parsed) {
      Alert.alert(
        'QR Code não reconhecido',
        'Use o QR Code gerado por "opencode pair --remote" ou o link /pair#token= do DeepAI Code.'
      );
      return false;
    }

    setScannerOpen(false);
    if (parsed.authMode) setProtocol(parsed.authMode);
    applyPairing(parsed);
    return true;
  };

  const handleManualPair = async () => {
    const parsed = parsePairingPayload(manualUrl);

    if (parsed?.publicKey) {
      if (parsed.authMode) setProtocol(parsed.authMode);
      await applyPairing(parsed);
      return;
    }

    if (!manualUrl.trim() || !manualToken.trim()) {
      Alert.alert(
        'Dados incompletos',
        protocol === 'deepai'
          ? 'Informe o link do DeepAI Code e o token que aparece depois de #token=.'
          : 'Informe o endereço do PC e o token de pareamento.'
      );
      return;
    }

    const endpoint = normalizeEndpoint(manualUrl);
    const token = manualToken.trim();

    await applyPairing({
      endpoint,
      publicKey: token,
      sessionId: `manual-${Date.now()}`,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      ...(protocol === 'deepai'
        ? {
            authMode: 'deepai' as const,
            // websocket.connect() troca o token de uso único por um Bearer.
            token: `${endpoint}|${token}`,
          }
        : {}),
    });
  };

  const copyCommand = () => {
    try {
      Clipboard.setString('opencode pair --remote');
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1600);
      if (settings.hapticsEnabled) Vibration.vibrate(20);
    } catch {
      // Clipboard indisponível: ignora silenciosamente.
    }
  };

  const pasteIntoUrl = async () => {
    try {
      const text = await Clipboard.getString();
      if (text) {
        const parsed = parsePairingPayload(text);
        if (parsed) {
          setManualUrl(parsed.endpoint);
          if (parsed.authMode) setProtocol(parsed.authMode);
          if (parsed.publicKey) setManualToken(parsed.publicKey);
          if (settings.hapticsEnabled) Vibration.vibrate(20);
          return;
        }
        // Se não parseou como pareamento, tenta extrair URL
        const urlMatch = text.match(/wss?:\/\/[^\s]+/);
        if (urlMatch) {
          setManualUrl(urlMatch[0]);
          if (settings.hapticsEnabled) Vibration.vibrate(20);
        }
      }
    } catch {
      // Clipboard indisponível
    }
  };

  const pasteIntoToken = async () => {
    try {
      const text = await Clipboard.getString();
      if (text) {
        const parsed = parsePairingPayload(text);
        if (parsed?.publicKey) {
          if (parsed.authMode) setProtocol(parsed.authMode);
          setManualToken(parsed.publicKey);
          if (settings.hapticsEnabled) Vibration.vibrate(20);
        } else if (text.length >= 20) {
          // Assume que é o token direto
          setManualToken(text.trim());
          if (settings.hapticsEnabled) Vibration.vibrate(20);
        }
      }
    } catch {
      // Clipboard indisponível
    }
  };

  const pasteFullPairing = async () => {
    try {
      const text = await Clipboard.getString();
      if (!text) return;

      const parsed = parsePairingPayload(text);
      if (parsed) {
        if (parsed.authMode) setProtocol(parsed.authMode);
        await applyPairing(parsed);
        return;
      }

      Alert.alert(
        'Formato não reconhecido',
        'Copie o JSON do pareamento, a URL completa ou o token.'
      );
    } catch {
      // Clipboard indisponível
    }
  };

  const connected = connectionStatus === 'connected';
  const statusColor =
    connectionStatus === 'connected'
      ? colors.success
      : connectionStatus === 'error'
        ? colors.destructive
        : colors.warning;

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 28 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Svg pointerEvents="none" style={styles.glow} width="100%" height={300}>
          <Defs>
            <RadialGradient id="pairGlow" cx="50%" cy="0%" rx="75%" ry="90%">
              <Stop offset="0%" stopColor={colors.primary} stopOpacity={isDark ? 0.20 : 0.12} />
              <Stop offset="100%" stopColor={colors.primary} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="300" fill="url(#pairGlow)" />
        </Svg>

        <View style={styles.hero}>
          <View
            style={[
              styles.logo,
              { backgroundColor: colors.primaryMuted, borderColor: colors.primary + '33' },
            ]}
          >
            <Wifi size={24} color={colors.primary} strokeWidth={2.2} />
          </View>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>PAREAMENTO SEGURO</Text>
          <Text style={[styles.title, { color: colors.foreground }]}>OpenCode Remote</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            {protocol === 'deepai'
              ? 'Conecte-se ao DeepAI Code pelo link de pareamento.'
              : 'Seu PC no bolso. Sem nuvem, sem intermediários.'}
          </Text>
        </View>

        <View style={styles.protocolBlock}>
          <Text style={[styles.protocolLabel, { color: colors.mutedForeground }]}>
            MODO DE CONEXÃO
          </Text>
          <View
            style={[
              styles.protocolRow,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <Pressable
              onPress={() => setProtocol('opencode')}
              style={[
                styles.protocolOption,
                protocol === 'opencode' && {
                  backgroundColor: colors.primaryMuted,
                  borderColor: colors.primary + '55',
                },
              ]}
            >
              <Text
                style={[
                  styles.protocolTitle,
                  { color: protocol === 'opencode' ? colors.primary : colors.foreground },
                ]}
              >
                OpenCode
              </Text>
              <Text style={[styles.protocolHint, { color: colors.mutedForeground }]}>
                Basic • opencode pair
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setProtocol('deepai')}
              style={[
                styles.protocolOption,
                protocol === 'deepai' && {
                  backgroundColor: colors.primaryMuted,
                  borderColor: colors.primary + '55',
                },
              ]}
            >
              <Text
                style={[
                  styles.protocolTitle,
                  { color: protocol === 'deepai' ? colors.primary : colors.foreground },
                ]}
              >
                Deep IA
              </Text>
              <Text style={[styles.protocolHint, { color: colors.mutedForeground }]}>
                Bearer • link /pair
              </Text>
            </Pressable>
          </View>
        </View>

        <View
          style={[
            styles.segment,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Pressable
            style={[
              styles.segmentItem,
              mode === 'scan' && {
                backgroundColor: colors.primaryMuted,
                borderColor: 'transparent',
              },
            ]}
            onPress={() => setMode('scan')}
          >
            <QrCode
              size={15}
              color={mode === 'scan' ? colors.primary : colors.mutedForeground}
            />
            <Text
              style={[
                styles.segmentText,
                { color: mode === 'scan' ? colors.primary : colors.mutedForeground },
              ]}
            >
              QR Code
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.segmentItem,
              mode === 'manual' && {
                backgroundColor: colors.primaryMuted,
                borderColor: 'transparent',
              },
            ]}
            onPress={() => setMode('manual')}
          >
            <SettingsIcon
              size={15}
              color={mode === 'manual' ? colors.primary : colors.mutedForeground}
            />
            <Text
              style={[
                styles.segmentText,
                { color: mode === 'manual' ? colors.primary : colors.mutedForeground },
              ]}
            >
              Manual
            </Text>
          </Pressable>
        </View>

        {mode === 'scan' ? (
          <Card variant="elevated" style={[styles.card, { shadowColor: colors.shadow }]}>
            <View
              style={[
                styles.scanIcon,
                { backgroundColor: colors.primaryMuted, borderColor: colors.primary + '33' },
              ]}
            >
              <QrCode size={28} color={colors.primary} strokeWidth={2} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>
              {protocol === 'deepai' ? 'Parear com o DeepAI Code' : 'Parear com o PC'}
            </Text>
            <Text style={[styles.cardText, { color: colors.mutedForeground }]}>
              {protocol === 'deepai'
                ? 'No DeepAI Code, abra o painel de acesso remoto, gere o link de pareamento e escaneie o QR Code.'
                : 'No terminal do computador, rode o comando abaixo e escaneie o QR Code que aparecer.'}
            </Text>

            {protocol === 'deepai' ? (
              <View
                style={[
                  styles.command,
                  { backgroundColor: colors.muted, borderColor: colors.border },
                ]}
              >
                <Text
                  style={[styles.commandText, { color: colors.foreground }]}
                  numberOfLines={1}
                >
                  http://SEU-PC:3773/pair#token=…
                </Text>
              </View>
            ) : (
              <Pressable
                onPress={copyCommand}
                style={[
                  styles.command,
                  { backgroundColor: colors.muted, borderColor: colors.border },
                ]}
              >
                <Text
                  style={[styles.commandText, { color: colors.foreground }]}
                  numberOfLines={1}
                >
                  opencode pair --remote
                </Text>
                {copied ? (
                  <Check size={15} color={colors.success} />
                ) : (
                  <Copy size={15} color={colors.mutedForeground} />
                )}
              </Pressable>
            )}

            <Button
              size="lg"
              fullWidth
              leftIcon={<Camera size={18} color={colors.primaryForeground} />}
              onPress={() => setScannerOpen(true)}
            >
              Abrir câmera
            </Button>
          </Card>
        ) : (
          <Card style={styles.card}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>
              {protocol === 'deepai' ? 'Conexão manual (Deep IA)' : 'Conexão manual'}
            </Text>
            <Text style={[styles.cardText, { color: colors.mutedForeground }]}>
              {protocol === 'deepai' ? (
                <>Cole o link <Text style={styles.inlineMono}>/pair#token=…</Text> do DeepAI Code. O token do link é de uso único.</>
              ) : (
                <>Use o link de <Text style={styles.inlineMono}>opencode pair --remote</Text> ou dados de pareamento.</>
              )}
            </Text>

            <View style={styles.fieldRow}>
              <Input
                label={protocol === 'deepai' ? 'Servidor DeepAI' : 'Endereço do PC'}
                placeholder={
                  protocol === 'deepai'
                    ? 'http://192.168.0.10:3773'
                    : 'ws://192.168.0.10:4096'
                }
                value={manualUrl}
                onChangeText={setManualUrl}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              <Pressable
                onPress={pasteIntoUrl}
                style={[styles.pasteButton, { backgroundColor: colors.muted }]}
                hitSlop={8}
                accessibilityLabel="Colar endereço da área de transferência"
              >
                <ClipboardIcon size={16} color={colors.mutedForeground} />
              </Pressable>
            </View>

            <View style={styles.fieldRow}>
              <Input
                label="Token de pareamento"
                placeholder={
                  protocol === 'deepai'
                    ? 'Cole o token depois de #token='
                    : 'Cole a chave gerada pelo OpenCode'
                }
                value={manualToken}
                onChangeText={setManualToken}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                onPress={pasteIntoToken}
                style={[styles.pasteButton, { backgroundColor: colors.muted }]}
                hitSlop={8}
                accessibilityLabel="Colar token da área de transferência"
              >
                <ClipboardIcon size={16} color={colors.mutedForeground} />
              </Pressable>
            </View>

            <Pressable
              onPress={pasteFullPairing}
              style={[
                styles.pasteFull,
                { backgroundColor: colors.muted, borderColor: colors.border },
              ]}
            >
              <ClipboardIcon size={15} color={colors.mutedForeground} />
              <Text style={[styles.pasteFullText, { color: colors.mutedForeground }]}>
                Colar pareamento completo (JSON ou URL)
              </Text>
            </Pressable>

            <Button size="lg" fullWidth onPress={handleManualPair}>
              Conectar
            </Button>
          </Card>
        )}

        <View style={styles.tips}>
          {protocol === 'deepai' ? (
            <>
              <Tip text="Na mesma rede Wi-Fi, use o endereço local do DeepAI (ex.: 192.168.x.x:3773)." />
              <Tip text="Fora do Wi-Fi, use o endereço do Tailscale/túnel do seu PC — 192.168.x.x não funciona em outra rede." />
              <Tip text="O link /pair#token=… expira rápido e só pode ser usado uma vez." />
            </>
          ) : (
            <>
              <Tip text="O celular e o PC precisam estar na mesma rede Wi-Fi." />
              <Tip text="O QR Code expira rápido. Gere um novo se necessário." />
            </>
          )}
        </View>

        {savedConnections.length > 1 ? (
          <Card style={styles.savedCard}>
            <View style={styles.savedHeader}>
              <Text style={[styles.savedTitle, { color: colors.mutedForeground }]}>
                CONEXÕES SALVAS
              </Text>
              <Text style={[styles.savedHint, { color: colors.mutedForeground }]}>
                Troque de servidor sem apagar o pareamento do outro.
              </Text>
            </View>

            {savedConnections.map((connection) => {
              const isActive =
                pairedSession !== null &&
                connectionKey(pairedSession) === connectionKey(connection);

              return (
                <View
                  key={connectionKey(connection)}
                  style={[
                    styles.savedRow,
                    { borderColor: colors.border },
                    isActive && { backgroundColor: colors.primaryMuted },
                  ]}
                >
                  <Pressable
                    style={styles.savedMain}
                    onPress={() => void switchConnection(connection)}
                    disabled={isActive}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isActive
                        ? `${connectionModeLabel(connection)} em uso`
                        : `Conectar em ${connectionModeLabel(connection)}`
                    }
                  >
                    <View style={styles.savedInfo}>
                      <View style={styles.savedTop}>
                        <View
                          style={[
                            styles.savedBadge,
                            {
                              backgroundColor: isActive ? colors.success + '1A' : colors.card,
                              borderColor: isActive ? colors.success + '55' : colors.border,
                            },
                          ]}
                        >
                          {isActive ? (
                            <Check size={11} color={colors.success} />
                          ) : (
                            <Wifi size={11} color={colors.mutedForeground} />
                          )}
                          <Text
                            style={[
                              styles.savedBadgeText,
                              { color: isActive ? colors.success : colors.mutedForeground },
                            ]}
                          >
                            {connectionModeLabel(connection)}
                          </Text>
                        </View>
                        {isActive ? (
                          <Text style={[styles.savedActiveLabel, { color: colors.success }]}>
                            Em uso
                          </Text>
                        ) : (
                          <Text style={[styles.savedActiveLabel, { color: colors.primary }]}>
                            Conectar
                          </Text>
                        )}
                      </View>
                      <Text
                        style={[styles.savedEndpoint, { color: colors.foreground }]}
                        numberOfLines={1}
                      >
                        {connectionHost(connection.endpoint)}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    style={styles.savedRemove}
                    onPress={() => confirmForgetConnection(connection)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Remover ${connectionModeLabel(connection)} ${connectionHost(
                      connection.endpoint
                    )}`}
                  >
                    <Trash2 size={16} color={colors.mutedForeground} />
                  </Pressable>
                </View>
              );
            })}
          </Card>
        ) : null}

        {pairedSession ? (
          <Card style={styles.statusCard}>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <View style={styles.statusInfo}>
                <Text style={[styles.statusLabel, { color: colors.foreground }]}>
                  {STATUS_LABEL[connectionStatus] ?? connectionStatus}
                </Text>
                <Text
                  style={[styles.statusValue, { color: colors.mutedForeground }]}
                  numberOfLines={1}
                >
                  {pairedSession.endpoint}
                </Text>
              </View>
              {connected ? (
                <Wifi size={18} color={colors.success} />
              ) : (
                <WifiOff size={18} color={colors.mutedForeground} />
              )}
            </View>
            {connectionError ? (
              <Text style={[styles.errorText, { color: colors.destructive }]}>
                {connectionError}
              </Text>
            ) : null}
            {!connected ? (
              <Button
                size="sm"
                fullWidth
                onPress={() => websocket.connect(pairedSession)}
                style={styles.retry}
              >
                Reconectar
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                websocket.disconnect();
                clearPairing();
              }}
              textStyle={{ color: colors.destructive }}
              style={styles.disconnect}
            >
              Desconectar
            </Button>
          </Card>
        ) : null}
      </ScrollView>

      <QRScanner
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={handleScan}
        hapticsEnabled={settings.hapticsEnabled}
      />
    </KeyboardAvoidingView>
  );
}

function Tip({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.tipRow}>
      <View style={[styles.tipDot, { backgroundColor: colors.border }]} />
      <Text style={[styles.tipText, { color: colors.mutedForeground }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    gap: 16,
  },
  glow: { position: 'absolute', top: -30, left: 0, right: 0 },
  hero: {
    alignItems: 'center',
    paddingTop: 18,
    gap: 6,
  },
  logo: {
    width: 58,
    height: 58,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  eyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 2.2,
    marginBottom: 2,
  },
  title: {
    fontSize: 29,
    fontWeight: '700',
    letterSpacing: -0.9,
  },
  subtitle: {
    fontSize: 13.5,
    lineHeight: 19,
    marginTop: 2,
    textAlign: 'center',
    maxWidth: 290,
  },
  protocolBlock: {
    gap: 8,
  },
  protocolLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.8,
    paddingHorizontal: 4,
  },
  protocolRow: {
    flexDirection: 'row',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
  },
  protocolOption: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: radius.sm + 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  protocolTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  protocolHint: {
    fontSize: 10.5,
    fontWeight: '500',
  },
  segment: {
    flexDirection: 'row',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: radius.sm + 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
  },
  card: {
    padding: 20,
    alignItems: 'stretch',
    borderWidth: 0,
    borderRadius: 24,
    shadowOpacity: 0.22,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  scanIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 14,
  },
  cardTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    textAlign: 'center',
  },
  cardText: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 5,
    marginBottom: 14,
  },
  command: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  commandText: {
    fontSize: 12.5,
    fontWeight: '600',
    fontFamily: fonts.mono,
    flex: 1,
  },
  inlineMono: {
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  field: {
    marginBottom: 12,
  },
  tips: {
    gap: 6,
    paddingHorizontal: 4,
  },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tipDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  tipText: {
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
  },
  savedCard: {
    padding: 14,
    gap: 8,
  },
  savedHeader: {
    gap: 2,
    paddingHorizontal: 4,
  },
  savedTitle: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.8,
  },
  savedHint: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 9,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: radius.sm,
  },
  savedMain: {
    flex: 1,
    minWidth: 0,
  },
  savedInfo: {
    gap: 3,
  },
  savedTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  savedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  savedBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  savedActiveLabel: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  savedEndpoint: {
    fontSize: 12.5,
    fontFamily: fonts.mono,
  },
  savedRemove: {
    padding: 8,
    borderRadius: radius.sm,
  },
  statusCard: {
    padding: 14,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusInfo: {
    flex: 1,
  },
  statusLabel: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  statusValue: {
    fontSize: 11.5,
    marginTop: 1,
    fontFamily: fonts.mono,
  },
  disconnect: {
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 10,
  },
  retry: {
    marginTop: 10,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pasteButton: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pasteFull: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingVertical: 10,
    marginTop: 8,
  },
  pasteFullText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
});
