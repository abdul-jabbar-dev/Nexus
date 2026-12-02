import React, { useEffect, useMemo } from 'react';
import { Text } from 'react-native';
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
import { ThemeProvider, useAppTheme } from '../theme/ThemeProvider';

const Tab = createBottomTabNavigator<MainTabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function MainTabs() {
  const { colors } = useAppTheme();
  const tabBarStyle = useMemo(() => ({
    backgroundColor: colors.tabBar,
    borderTopColor: colors.divider,
    height: 62,
    paddingTop: 6,
    paddingBottom: 6,
  }), [colors]);
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          ...tabBarStyle,
        },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.tabInactive,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Companion', tabBarIcon: ({ color }) => <TabIcon icon="◉" color={color} /> }} />
      <Tab.Screen name="Pet" component={PetScreen} options={{ title: 'Expressions', tabBarIcon: ({ color }) => <TabIcon icon="♡" color={color} /> }} />
      <Tab.Screen name="Gestures" component={GesturesScreen} options={{ title: 'Gestures', tabBarIcon: ({ color }) => <TabIcon icon="⌁" color={color} /> }} />
      <Tab.Screen name="Settings" component={SettingsScreen} options={{ title: 'More', tabBarIcon: ({ color }) => <TabIcon icon="▦" color={color} /> }} />
    </Tab.Navigator>
  );
}

function TabIcon({ icon, color }: { icon: string; color: string }) {
  return <Text style={{ color, fontSize: 20, fontWeight: '600' }}>{icon}</Text>;
}

export function RootNavigator() {
  return (
    <ThemeProvider>
      <ThemedRootNavigator />
    </ThemeProvider>
  );
}

function ThemedRootNavigator() {
  const hydrate = useDeviceStore((s) => s.hydrate);
  const { colors } = useAppTheme();
  const screenOptions = useMemo(() => ({
    headerStyle: { backgroundColor: colors.surface },
    headerTintColor: colors.text,
    contentStyle: { backgroundColor: colors.background },
  }), [colors]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="MainTabs"
        screenOptions={screenOptions}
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
