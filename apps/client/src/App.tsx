import AppAlertHost from '@/src/components/common/feedback/AppAlertHost/AppAlertHost';
import GuideHost from '@/src/components/common/feedback/GuideHost/GuideHost';
import ExportFormatHost from '@/src/components/features/export/ExportFormatHost';
import SvgRasterHost from '@/src/components/features/export/SvgRasterHost';
import NotificationPopup from '@/src/components/common/feedback/NotificationPopup/NotificationPopup';
import DocumentTitleSync from '@/src/components/features/app/DocumentTitleSync';
import WebScrollbarTheme from '@/src/components/features/app/WebScrollbarTheme';
import { NavigationBar } from 'expo-navigation-bar';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LoadingState } from '@/src/components/common/feedback/LoadingIndicator/LoadingIndicator';
import { getPlatformOS, isServerless, isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AppDrizzleClient } from './db';
import { DrizzleContext, initializeDrizzle, useDrizzle } from './db';
import { migrate } from './db/migrate';
import AppNavigator from './navigation/AppNavigator';
import apiClient from './services/api/apiClient';
import { authTokenManager, setAuthDb } from './services/auth/AuthTokenManager';
import { setEditorDraftDb } from './services/drafts/EditorDraftService';
import { restoreHostedCookieSession } from './services/auth/HostedCookieSession';
import { hydrate as hydrateWebMediaStore } from './services/platform-web/webMediaStore';
import { useUserSettingsStore } from './state/app/userSettingsStore';
import {
  runSqliteWebSmokeProbe,
  shouldRunSqliteWebSmokeProbe,
} from './testing/sqliteWebSmokeProbe';
import { themes, useTheme } from './theme';
import { isColorLight } from '@keres/shared';
import { ThemeProvider } from './theme/ThemeProvider';
import i18n from './utils/format/i18n';
import { keepPageOutOfBackForwardCache } from './utils/ui/pageLifecycle';
import { logger } from '@/src/utils/logging/logger';
import { fireAndLog } from '@/src/utils/logging/fireAndLog';

// Boot failures render before the theme provider exists, so the error screen uses the default
// light palette rather than guesses at the app's saved theme.
const BOOT_COLORS = themes.default.lightColors;

const SafeAreaWrapper = ({ children }: { children: React.ReactNode }) => {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const statusBarStyle = isColorLight(colors.background) ? 'dark' : 'light';

  // The native window's background shows for an instant during stack and Modal transitions. Keeping it
  // in sync with the palette avoids revealing the default white outside the React tree.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch((error) =>
      logger.debug('Setting the system background failed.', error),
    );
  }, [colors.background]);

  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        backgroundColor: colors.background,
      }}
    >
      <StatusBar style={statusBarStyle} />
      {/* The system's back/home buttons: their tint follows the app's palette, not the phone's scheme. */}
      {getPlatformOS() === 'android' ? <NavigationBar style={statusBarStyle} /> : null}
      <WebScrollbarTheme />
      {children}
      <DocumentTitleSync />
      <NotificationPopup />
      {/* AppAlert.alert() must be callable from any screen, so the Modal that renders it
          lives here, not in each screen. */}
      <AppAlertHost />
      {/* The first-open guided tours follow the same pattern: a single store-driven Modal. */}
      <GuideHost />
      {/* Every export's PNG is rasterized by this hidden canvas, so it also
          lives here, next to AppAlertHost. */}
      <SvgRasterHost />
      {/* Every canvas export asks SVG or PNG through this one chooser. */}
      <ExportFormatHost />
    </View>
  );
};

const ThemeInitializer = ({ children }: { children: React.ReactNode }) => {
  const drizzleClient = useDrizzle();

  // The navigation theme mapping lives with the navigator itself
  // (see navigation/navigationTheme.ts), which hands it to its NavigationContainer.
  return (
    <ThemeProvider drizzleClient={drizzleClient}>
      <SafeAreaWrapper>{children}</SafeAreaWrapper>
    </ThemeProvider>
  );
};

const DatabaseInitializer = () => {
  const db = useSQLiteContext();
  const [dbInitialized, setDbInitialized] = useState(false);
  const [drizzleClient, setDrizzleClient] = useState<AppDrizzleClient | null>(null);
  const [userSettingsLoaded, setUserSettingsLoaded] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const initializeUserSettings = useUserSettingsStore((state) => state.initializeSettings);

  // The serverless web build (GitHub Pages) only: its database file is held open by a worker until
  // the page is gone (see `keepPageOutOfBackForwardCache`). A page brought back from that cache anyway
  // - a browser that ignores both signals - had its worker suspended, so it starts over instead of
  // limping on. The web client the API serves and the desktop shell are left as they were.
  useEffect(() => {
    if (!isServerless() || !isWebPlatform()) return;
    if (typeof globalThis.addEventListener !== 'function') return;
    const leaveCache = keepPageOutOfBackForwardCache();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) globalThis.location.reload();
    };
    globalThis.addEventListener('pageshow', restore);
    return () => {
      leaveCache();
      globalThis.removeEventListener('pageshow', restore);
    };
  }, []);

  useEffect(() => {
    // Boot order is load-bearing: the web media cache must exist before anything calls
    // `exists()`, auth tokens hydrate before the first API use, and the language applies
    // only after settings load. Screens mount only once all three are done (see below).
    const initialize = async () => {
      logger.debug('DatabaseInitializer: Starting database initialization...');
      setInitError(null);
      try {
        if (isWebPlatform()) {
          // It populates mediaFileService's synchronous "what already exists" cache (see webMediaStore.ts)
          // before any screen/sync that depends on `exists()` runs.
          await hydrateWebMediaStore();
        }
        await migrate(db);
        if (shouldRunSqliteWebSmokeProbe) {
          await runSqliteWebSmokeProbe(db);
        }
        const initializedDrizzle = initializeDrizzle(db);
        setDrizzleClient(initializedDrizzle);
        setDbInitialized(true);
        logger.debug('DatabaseInitializer: Database initialized successfully.');

        setAuthDb(initializedDrizzle);
        setEditorDraftDb(initializedDrizzle);
        await authTokenManager.hydrateTokens();
        apiClient.setTokenProvider(authTokenManager);
        await restoreHostedCookieSession(initializedDrizzle);

        const settings = await initializeUserSettings(initializedDrizzle);
        if (settings?.language) {
          fireAndLog(i18n.changeLanguage(settings.language), 'changeLanguage');
          logger.debug(`DatabaseInitializer: Language set to ${settings.language}`);
        }
        setUserSettingsLoaded(true);
        logger.debug('DatabaseInitializer: User settings loaded and language applied.');
      } catch (e) {
        // Surface boot failures instead of leaving the loading screen up forever (e.g. a WebView
        // without SharedArrayBuffer, or a migration error): the person sees what happened and
        // can retry without having to force-close and relaunch the app.
        logger.error('DatabaseInitializer: Failed to initialize database or load settings', e);
        setInitError(e instanceof Error ? e.message : String(e));
      }
    };

    if (db) {
      fireAndLog(initialize(), 'initialize');
    } else {
      logger.debug('DatabaseInitializer: db context is null, waiting...');
    }
  }, [db, initializeUserSettings, attempt]);

  if (initError) {
    return (
      <View style={[styles.container, styles.errorContainer]}>
        <Text style={styles.errorTitle}>{i18n.t('app_startup_failed_title')}</Text>
        <Text style={styles.errorMessage}>{i18n.t('app_startup_failed_message')}</Text>
        <Text style={styles.errorDetails}>{initError}</Text>
        <Pressable
          accessibilityRole="button"
          testID="app-startup-retry"
          onPress={() => {
            setDbInitialized(false);
            setDrizzleClient(null);
            setUserSettingsLoaded(false);
            setAttempt((value) => value + 1);
          }}
          style={styles.retryButton}
        >
          <Text style={styles.retryLabel}>{i18n.t('app_startup_retry')}</Text>
        </Pressable>
      </View>
    );
  }

  if (!dbInitialized || !drizzleClient || !userSettingsLoaded) {
    return (
      <LoadingState
        message={i18n.t('loading_application') || 'Loading...'}
        style={styles.container}
      />
    );
  }

  return (
    <DrizzleContext.Provider value={drizzleClient}>
      <ThemeInitializer>
        <AppNavigator dbInitialized={dbInitialized} />
      </ThemeInitializer>
    </DrizzleContext.Provider>
  );
};

export default function App() {
  // SafeAreaWrapper (and form hooks deep in the tree) read insets via useSafeAreaInsets(),
  // which throws without this provider. expo-router/entry used to supply it implicitly;
  // with the entry registering <App /> directly, it lives here explicitly.
  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName={'keres.db'}>
        <I18nextProvider i18n={i18n}>
          <DatabaseInitializer />
        </I18nextProvider>
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorContainer: {
    gap: 12,
    paddingHorizontal: 24,
    backgroundColor: BOOT_COLORS.background,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '600',
    textAlign: 'center',
    color: BOOT_COLORS.text,
  },
  errorMessage: {
    fontSize: 16,
    textAlign: 'center',
    color: BOOT_COLORS.text,
  },
  errorDetails: {
    fontSize: 13,
    textAlign: 'center',
    color: BOOT_COLORS.textSecondary,
  },
  retryButton: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: BOOT_COLORS.primary,
  },
  retryLabel: {
    color: BOOT_COLORS.onPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
});
