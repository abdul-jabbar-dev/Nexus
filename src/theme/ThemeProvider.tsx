import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import { darkTheme } from './darkTheme';
import { lightTheme } from './lightTheme';

const THEME_STORAGE_KEY = '@nexus/theme_preference_v1';

export type ThemeMode = 'dark' | 'light' | 'system';
export type ThemeColors = { [Key in keyof typeof darkTheme]: string };

interface ThemeContextValue {
  mode: ThemeMode;
  colors: ThemeColors;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  colors: darkTheme,
  setMode: () => undefined,
});

export function ThemeProvider({ children }: React.PropsWithChildren) {
  const systemColorScheme = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('dark');

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY).then(async (savedMode) => {
      if (!active) return;
      if (savedMode === 'dark' || savedMode === 'light' || savedMode === 'system') {
        setModeState(savedMode);
      } else {
        await AsyncStorage.setItem(THEME_STORAGE_KEY, 'dark');
      }
    }).catch((error: unknown) => {
      console.warn('Could not load theme preference.', error);
    });
    return () => {
      active = false;
    };
  }, []);

  const setMode = useCallback((nextMode: ThemeMode) => {
    setModeState(nextMode);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, nextMode).catch((error: unknown) => {
      console.warn('Could not save theme preference.', error);
    });
  }, []);

  const colors = mode === 'system'
    ? systemColorScheme === 'light' ? lightTheme : darkTheme
    : mode === 'light' ? lightTheme : darkTheme;
  const value = useMemo(() => ({ mode, colors, setMode }), [mode, colors, setMode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
