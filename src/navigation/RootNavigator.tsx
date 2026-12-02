import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useDeviceStore } from '../data/DeviceRepository';
import { MainTabParamList, RootStackParamList } from './types';
import HomeScreen from '../screens/HomeScreen';
import PetScreen from '../screens/PetScreen';
import GesturesScreen from '../screens/GesturesScreen';
import SettingsScreen from '../screens/SettingsScreen';
import ConnectCompanionScreen from '../screens/ConnectCompanionScreen';
import DeviceDashboardScreen from '../screens/DeviceDashboardScreen';
import { colors } from '../theme/colors';

const Tab = createBottomTabNavigator<MainTabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.divider },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
      }}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Pet" component={PetScreen} />
      <Tab.Screen name="Gestures" component={GesturesScreen} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

export function RootNavigator() {
  const hydrate = useDeviceStore((s) => s.hydrate);
  const onAppForeground = useDeviceStore((s) => s.onAppForeground);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void onAppForeground();
      }
    });
    return () => sub.remove();
  }, [onAppForeground]);

  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="MainTabs"
        screenOptions={{
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen
          name="MainTabs"
          component={MainTabs}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="ConnectCompanion"
          component={ConnectCompanionScreen}
          options={{ title: 'Connect Companion' }}
        />
        <Stack.Screen
          name="DeviceDashboard"
          component={DeviceDashboardScreen}
          options={{ title: 'Device Dashboard' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
