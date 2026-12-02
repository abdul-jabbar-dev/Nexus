import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useDeviceStore } from './src/data/DeviceRepository';
import { RootNavigator } from './src/navigation/RootNavigator';

export default function App() {
  const onAppForeground = useDeviceStore((state) => state.onAppForeground);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void onAppForeground();
      }
    });
    return () => subscription.remove();
  }, [onAppForeground]);

  return (
    <SafeAreaProvider>
      <RootNavigator />
    </SafeAreaProvider>
  );
}
