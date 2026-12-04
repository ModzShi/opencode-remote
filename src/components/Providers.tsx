import React from 'react';
import { useKeepAwake } from 'expo-keep-awake';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ConnectionManager } from '@/hooks/useWebSocket';
import { useOtaBootstrap } from '@/hooks/useOtaBootstrap';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function Providers({ children }: { children: React.ReactNode }) {
  // Enquanto o app estiver aberto, a tela não apaga sozinha.
  useKeepAwake('opencode-remote-open');
  useOtaBootstrap();

  return (
    <QueryClientProvider client={queryClient}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ConnectionManager />
        {children}
      </GestureHandlerRootView>
    </QueryClientProvider>
  );
}
