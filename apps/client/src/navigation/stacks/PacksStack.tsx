import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { isServerless } from '@/src/utils/platform/clientFlavor';
import PackBrowseScreen from '@/src/screens/packs/PackBrowseScreen';
import PackFormScreen from '@/src/screens/packs/PackFormScreen';
import PackListScreen from '@/src/screens/packs/PackListScreen';
import ShippedPacksScreen from '@/src/screens/packs/ShippedPacksScreen';

/**
 * The packs stack.
 *
 * A stack rather than four flat drawer entries, for the same reason servers and friendships are
 * one: the form and the two catalogues are reached *from* the list and belong behind it. Registered
 * flat they had no back arrow - the drawer only draws one for a nested destination - and `goBack`
 * walked the drawer's own history, landing wherever the user happened to be before rather than on
 * the list.
 */
export type PacksStackParamList = {
  PackList: undefined;
  PackForm: { packId?: string } | undefined;
  PackBrowse: undefined;
  ShippedPacks: undefined;
};

const PacksStack = createNativeStackNavigator<PacksStackParamList>();

export const PacksStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <PacksStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <PacksStack.Screen
        name="PackList"
        component={PackListScreen}
        options={{ headerTitle: t('packs_title') }}
      />
      <PacksStack.Screen
        name="PackForm"
        component={PackFormScreen}
        options={({ route }) => ({
          headerTitle: route.params?.packId ? t('packs_reextract') : t('packs_create'),
        })}
      />
      {/* Browsing lists other people's packs on a server; a serverless build has none. */}
      {isServerless() ? null : (
        <PacksStack.Screen
          name="PackBrowse"
          component={PackBrowseScreen}
          options={{ headerTitle: t('packs_browse_title') }}
        />
      )}
      <PacksStack.Screen
        name="ShippedPacks"
        component={ShippedPacksScreen}
        options={{ headerTitle: t('shipped_packs_title') }}
      />
    </PacksStack.Navigator>
  );
};
