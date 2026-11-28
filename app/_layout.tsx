import { Platform, Text } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Providers } from '@/components/Providers';
import { useTheme } from '@/hooks/useTheme';
import { fonts } from '@/theme';

// SF Pro em todo texto do iOS (o System é a fonte nativa; Menlo fica só no código).
if (Platform.OS === 'ios') {
  const AnyText = Text as unknown as {
    defaultProps?: { style?: unknown };
  };
  AnyText.defaultProps = {
    ...AnyText.defaultProps,
    style: [{ fontFamily: fonts.ui }, AnyText.defaultProps?.style],
  };
}

function RootNavigator() {
  const { isDark } = useTheme();

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade',
        }}
      />
    </>
  );
}

export default function RootLayout() {
  return (
    <Providers>
      <RootNavigator />
    </Providers>
  );
}
