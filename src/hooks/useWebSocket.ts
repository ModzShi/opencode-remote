import { useEffect } from 'react';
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

  return null;
}
