import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import SettingsScreen from '@/src/screens/enter-stack/account/AppSettingsScreen';
import CreditsScreen from '@/src/screens/enter-stack/account/CreditsScreen';

/**
 * The settings stack: the credits screen is reached *from* Settings (tapping the Keres emblem)
 * and belongs behind it, so it gets a back arrow instead of a hamburger.
 */
export type SettingsStackParamList = {
  SettingsHome: undefined;
  Credits: undefined;
};

const SettingsStack = createNativeStackNavigator<SettingsStackParamList>();

export const SettingsStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <SettingsStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <SettingsStack.Screen
        name="SettingsHome"
        component={SettingsScreen}
        options={{ headerTitle: t('settings_title') }}
      />
      <SettingsStack.Screen
        name="Credits"
        component={CreditsScreen}
        options={{ headerTitle: t('credits_title') }}
      />
    </SettingsStack.Navigator>
  );
};
