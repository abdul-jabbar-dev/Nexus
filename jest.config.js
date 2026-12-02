module.exports = {
  preset: 'react-native',
  transformIgnorePatterns: [
    'node_modules/(?!(react-native|@react-native|@react-navigation|react-native-ble-plx|react-native-reanimated|react-native-gesture-handler|uuid)/)',
  ],
};
