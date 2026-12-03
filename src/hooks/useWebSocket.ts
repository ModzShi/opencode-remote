import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAppStore } from '@/store';
import { websocket } from '@/utils/websocket';
import { refreshModels } from '@/rafael/models';

export function useWebSocket() {
  const pairedSession = useAppStore((state) => state.pairedSession);
  const connectionStatus = useAppStore((state) => state.connectionStatus);

  useEffect(() => {
    if (!pairedSession) {
      // Não derruba uma conexão que está sendo aberta (troca de token em andamento).
      if (connectionStatus !== 'connecting') {
        websocket.disconnect();
      }
      return;
    }

    if (connectionStatus === 'disconnected') {
      websocket.connect(pairedSession);
    }
  }, [pairedSession, connectionStatus]);

  const sendCommand = (command: string) => {
    const { activeSessionId } = useAppStore.getState();
    if (activeSessionId) {
      websocket.sendCommand(command, activeSessionId);
    }
  };

  const createSession = () => websocket.createSession();

  return {
    sendCommand,
    createSession,
    isConnected: connectionStatus === 'connected',
    connectionStatus,
  };
}

/** Mantém o WebSocket vivo durante todo o ciclo de vida do app. */
export function ConnectionManager() {
  useWebSocket();
  const connectionStatus = useAppStore((state) => state.connectionStatus);

  // Aquece a lista de modelos assim que o PC conecta: quando o seletor abre,
  // ele já mostra os modelos em vez de piscar vazio e preencher depois.
  useEffect(() => {
    if (connectionStatus === 'connected') void refreshModels(false);
  }, [connectionStatus]);

  // O iOS suspende/pausa a rede em segundo plano. Ao voltar, reata o stream
  // e sincroniza o histórico para não perder textos que chegaram no meio.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const current = useAppStore.getState();
      if (!current.pairedSession) return;
      if (current.connectionStatus === 'connected') {
        void websocket.fetchSessions();
        if (current.activeSessionId) void websocket.fetchMessages(current.activeSessionId);
        void refreshModels(false);
      } else if (current.connectionStatus === 'disconnected' || current.connectionStatus === 'error') {
        void websocket.connect(current.pairedSession);
      }
    });
    return () => subscription.remove();
  }, []);

  return null;
}
