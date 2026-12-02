export type MainTabParamList = {
  Home: undefined;
  Pet: undefined;
  Gestures: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  MainTabs: undefined;
  ConnectCompanion: undefined;
  DeviceDashboard: { deviceId: string };
};
