import { useNavigation } from '@react-navigation/native';
import React from 'react';
import { useTranslation } from 'react-i18next';
import ServerActionRow from './ServerActionRow';

/**
 * The way from a server's page to what is published: the showcase, read inside the app. The
 * catalogue aggregates every readable server now, so the server is not passed along - this
 * server's works are in it, under its own name with the rest.
 */
const ServerShowcaseAction: React.FC<{ serverId: string }> = () => {
  const { t } = useTranslation();
  const navigation = useNavigation();

  return (
    <ServerActionRow
      icon="storefront-outline"
      title={t('server_action_showcase')}
      description={t('server_action_showcase_hint')}
      onPress={() =>
        // To the showcase's own lists (its root), so back from a work goes there, not out of the section.
        navigation.getParent()?.navigate('ShowcaseDrawer', {
          screen: 'ShowcaseBrowse',
          params: { tab: 'stories' },
          initial: false,
        })
      }
      testID="server-action-showcase"
    />
  );
};

export default ServerShowcaseAction;
