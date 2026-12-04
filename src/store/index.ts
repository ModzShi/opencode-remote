import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AppSettings,
  OpenCodeSession,
  OpenCodeMessage,
  ConnectionStatus,
  PairingData,
  TerminalOutput,
  FileNode,
  MessagePart,
  TextPart,
  PendingPermission,
} from '@/types';
import { connectionKey } from '@/utils/pairing';
import type { UpdateInfo } from '@/utils/updates';

interface AppState {
  // Settings
  settings: AppSettings;
  setSettings: (settings: Partial<AppSettings>) => void;
  resetSettings: () => void;

  // Connection
  connectionStatus: ConnectionStatus;
  setConnectionStatus: (status: ConnectionStatus) => void;
  connectionError: string | null;
  setConnectionError: (error: string | null) => void;
  pairedSession: PairingData | null;
  setPairedSession: (session: PairingData | null) => void;
  clearPairing: () => void;
  savedConnections: PairingData[];
  forgetConnection: (session: PairingData) => void;

  // Sessions
  sessions: OpenCodeSession[];
  activeSessionId: string | null;
  setSessions: (sessions: OpenCodeSession[]) => void;
  addSession: (session: OpenCodeSession) => void;
  updateSession: (id: string, updates: Partial<OpenCodeSession>) => void;
  removeSession: (id: string) => void;
  setActiveSession: (id: string | null) => void;

  // Messages
  messages: Record<string, OpenCodeMessage[]>;
  addMessage: (sessionId: string, message: OpenCodeMessage) => void;
  setMessages: (sessionId: string, messages: OpenCodeMessage[]) => void;
  clearMessages: (sessionId: string) => void;
  updateMessage: (sessionId: string, messageId: string, updates: Partial<OpenCodeMessage>) => void;
  upsertMessage: (sessionId: string, message: OpenCodeMessage) => void;
  patchMessage: (
    sessionId: string,
    messageId: string,
    patch: (message: OpenCodeMessage) => Partial<OpenCodeMessage>
  ) => void;
  appendPart: (
    sessionId: string,
    messageId: string,
    kind: 'text' | 'reasoning',
    delta: string,
    ordinal?: number
  ) => void;

  // Terminal
  terminalOutput: TerminalOutput[];
  addTerminalOutput: (output: TerminalOutput) => void;
  clearTerminal: () => void;

  // File tree
  fileTree: FileNode[];
  setFileTree: (tree: FileNode[]) => void;
  expandPath: (path: string) => void;
  collapsePath: (path: string) => void;

  // UI State
  isSidebarOpen: boolean;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;

  // Input
  pendingInput: string;
  setPendingInput: (input: string) => void;

  // Atualizações
  updateInfo: UpdateInfo | null;
  setUpdateInfo: (info: UpdateInfo | null) => void;

  // Permissão pendente do agente (executar comando, editar arquivo...)
  pendingPermission: PendingPermission | null;
  setPendingPermission: (permission: PendingPermission | null) => void;
}

const defaultSettings: AppSettings = {
  theme: 'system',
  accentPreset: 'neon',
  autoConnect: true,
  autoUpdates: true,
  hapticsEnabled: true,
  backgroundNotifications: true,
  fontSize: 14,
  showLineNumbers: true,
  compactMode: false,
  autoScroll: true,
  keepAlive: true,
  rafaelVoiceId: undefined,
  rafaelVoiceName: undefined,
  rafaelTtsModel: 's2.1-pro-free',
  rafaelOrb: 'particles',
  rafaelColorFrom: '#67E8F9',
  rafaelColorTo: '#A78BFA',
  rafaelColorCycle: true,
  rafaelSummary: 'auto',
  rafaelVoiceSpeed: 1.25,
  rafaelVoiceVolume: 10,
  rafaelAgentModel: '',
  rafaelAgentVariant: '',
};

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      // Settings
      settings: defaultSettings,
      setSettings: (newSettings) =>
        set((state) => ({
          settings: { ...state.settings, ...newSettings },
        })),
      resetSettings: () => set({ settings: defaultSettings }),

      // Connection
      connectionStatus: 'disconnected',
      setConnectionStatus: (status) => set({ connectionStatus: status }),
      connectionError: null,
      setConnectionError: (error) => set({ connectionError: error }),
      pairedSession: null,
      savedConnections: [],
      setPairedSession: (session) =>
        set((state) => {
          if (!session) return { pairedSession: null };
          const key = connectionKey(session);
          const savedConnections = [
            ...state.savedConnections.filter((item) => connectionKey(item) !== key),
            session,
          ];
          return { pairedSession: session, savedConnections };
        }),
      forgetConnection: (session) =>
        set((state) => {
          const key = connectionKey(session);
          const isActive =
            state.pairedSession !== null && connectionKey(state.pairedSession) === key;
          return {
            savedConnections: state.savedConnections.filter(
              (item) => connectionKey(item) !== key
            ),
            ...(isActive
              ? {
                  pairedSession: null,
                  connectionStatus: 'disconnected' as const,
                  connectionError: null,
                }
              : {}),
          };
        }),
      clearPairing: () =>
        set({ pairedSession: null, connectionStatus: 'disconnected', connectionError: null }),

      // Sessions
      sessions: [],
      activeSessionId: null,
      setSessions: (sessions) => set({ sessions }),
      addSession: (session) =>
        set((state) => {
          const existing = state.sessions.findIndex((item) => item.id === session.id);
          if (existing === -1) {
            return { sessions: [...state.sessions, session] };
          }
          const sessions = [...state.sessions];
          sessions[existing] = { ...sessions[existing], ...session };
          return { sessions };
        }),
      updateSession: (id, updates) =>
        set((state) => ({
          sessions: state.sessions.map((s) => (s.id === id ? { ...s, ...updates } : s)),
        })),
      removeSession: (id) =>
        set((state) => ({
          sessions: state.sessions.filter((s) => s.id !== id),
          activeSessionId: state.activeSessionId === id ? null : state.activeSessionId,
        })),
      setActiveSession: (id) => set({ activeSessionId: id }),

      // Messages
      messages: {},
      addMessage: (sessionId, message) =>
        set((state) => ({
          messages: {
            ...state.messages,
            [sessionId]: [...(state.messages[sessionId] || []), message],
          },
        })),
      setMessages: (sessionId, messages) =>
        set((state) => ({
          messages: { ...state.messages, [sessionId]: messages },
        })),
      clearMessages: (sessionId) =>
        set((state) => {
          const newMessages = { ...state.messages };
          delete newMessages[sessionId];
          return { messages: newMessages };
        }),
      updateMessage: (sessionId, messageId, updates) =>
        set((state) => ({
          messages: {
            ...state.messages,
            [sessionId]: state.messages[sessionId]?.map((m) =>
              m.id === messageId ? { ...m, ...updates } : m
            ) || [],
          },
        })),
      upsertMessage: (sessionId, message) =>
        set((state) => {
          const list = state.messages[sessionId] ?? [];
          const index = list.findIndex((item) => item.id === message.id);
          if (index === -1) {
            return { messages: { ...state.messages, [sessionId]: [...list, message] } };
          }
          const next = [...list];
          next[index] = { ...next[index], ...message };
          return { messages: { ...state.messages, [sessionId]: next } };
        }),
      patchMessage: (sessionId, messageId, patch) =>
        set((state) => {
          const list = state.messages[sessionId];
          if (!list) return {};
          let touched = false;
          const next = list.map((item) => {
            if (item.id !== messageId) return item;
            touched = true;
            return { ...item, ...patch(item) };
          });
          if (!touched) return {};
          return { messages: { ...state.messages, [sessionId]: next } };
        }),
      appendPart: (sessionId, messageId, kind, delta, ordinal) =>
        set((state) => {
          const list = state.messages[sessionId];
          if (!list) return {};
          const index = list.findIndex((item) => item.id === messageId);
          if (index === -1) return {};

          const message = list[index];
          const parts: MessagePart[] = message.parts
            ? [...message.parts]
            : [{ type: 'text', text: message.content }];

          // Cada bloco de texto/raciocínio tem um ordinal no OpenCode. Sem isso,
          // texto posterior a uma ferramenta era colado no primeiro bloco e a
          // ordem exibida no chat deixava de ser a ordem real da execução.
          let partIndex = -1;
          if (ordinal === undefined) {
            for (let i = parts.length - 1; i >= 0; i -= 1) {
              if (parts[i].type === kind) {
                partIndex = i;
                break;
              }
            }
          } else {
            partIndex = parts.findIndex((part) => part.type === kind && part.ordinal === ordinal);
          }
          if (partIndex === -1) {
            parts.push(
              kind === 'reasoning'
                ? { type: 'reasoning', text: delta, ordinal }
                : { type: 'text', text: delta, ordinal }
            );
          } else {
            const part = parts[partIndex];
            if (part.type === 'text' || part.type === 'reasoning') {
              parts[partIndex] = { ...part, text: part.text + delta, ordinal: part.ordinal ?? ordinal };
            }
          }

          const content = parts
            .filter((part): part is TextPart => part.type === 'text')
            .map((part) => part.text)
            .join('\n\n');

          const next = [...list];
          next[index] = {
            ...message,
            parts,
            content,
            streaming: message.interrupted ? false : true,
          };
          return { messages: { ...state.messages, [sessionId]: next } };
        }),

      // Terminal
      terminalOutput: [],
      addTerminalOutput: (output) =>
        set((state) => ({
          terminalOutput: [...state.terminalOutput.slice(-1000), output],
        })),
      clearTerminal: () => set({ terminalOutput: [] }),

      // File tree
      fileTree: [],
      setFileTree: (tree) => set({ fileTree: tree }),
      expandPath: (path) =>
        set((state) => ({
          fileTree: expandPathInTree(state.fileTree, path),
        })),
      collapsePath: (path) =>
        set((state) => ({
          fileTree: collapsePathInTree(state.fileTree, path),
        })),

      // UI
      isSidebarOpen: false,
      toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),
      setSidebarOpen: (open) => set({ isSidebarOpen: open }),

      // Input
      pendingInput: '',
      setPendingInput: (input) => set({ pendingInput: input }),

      // Atualizações
      updateInfo: null,
      setUpdateInfo: (info) => set({ updateInfo: info }),

      // Permissão pendente
      pendingPermission: null,
      setPendingPermission: (permission) => set({ pendingPermission: permission }),
    }),
    {
      name: 'opencode-remote-storage',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        settings: state.settings,
        pairedSession: state.pairedSession,
        savedConnections: state.savedConnections,
        sessions: state.sessions,
        activeSessionId: state.activeSessionId,
        fileTree: state.fileTree,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<AppState>;
        const savedConnections = [...(persisted.savedConnections ?? [])];
        const active = persisted.pairedSession;
        if (active) {
          const key = connectionKey(active);
          const index = savedConnections.findIndex((item) => connectionKey(item) === key);
          if (index === -1) savedConnections.push(active);
          else savedConnections[index] = active;
        }
        return { ...currentState, ...persisted, savedConnections };
      },
    }
  )
);

function expandPathInTree(tree: FileNode[], path: string): FileNode[] {
  return tree.map((node) => {
    if (path.startsWith(node.path)) {
      return { ...node, children: node.children ? expandPathInTree(node.children, path) : undefined };
    }
    return node;
  });
}

function collapsePathInTree(tree: FileNode[], path: string): FileNode[] {
  return tree.map((node) => {
    if (path.startsWith(node.path)) {
      return { ...node, children: node.children ? collapsePathInTree(node.children, path) : undefined };
    }
    return node;
  });
}
