import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { MD3LightTheme, PaperProvider } from 'react-native-paper';
import Toast from 'react-native-toast-message';
import { AuthProvider } from '../src/contexts/AuthContext';
import { HouseholdProvider } from '../src/contexts/HouseholdContext';

SplashScreen.preventAutoHideAsync();

const theme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: '#0F1F3D',
    secondary: '#F5A623',
  },
};

export default function RootLayout(): JSX.Element {
  useEffect(() => { SplashScreen.hideAsync(); }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <PaperProvider theme={theme}>
        <AuthProvider>
          <HouseholdProvider>
            <Stack screenOptions={{ headerShown: false }} />
            <Toast />
          </HouseholdProvider>
        </AuthProvider>
      </PaperProvider>
    </GestureHandlerRootView>
  );
}
