import type { DrawerContentComponentProps } from '@react-navigation/drawer';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { GuideDrawerId } from '@/src/guides/types';
import type { MenuBadges } from '@/src/navigation/drawer/drawerMenuModel';
import { buildStorySelectionMenu } from '@/src/navigation/drawer/storySelectionMenu';
import {
  useHasUnseenAdminMessages,
  useHasUnseenMessages,
} from '@/src/state/ui/unseenMessagesStore';
import { isServerless } from '@/src/utils/platform/clientFlavor';
import GroupedDrawerMenu from '@/src/components/common/navigation/GroupedDrawerMenu/GroupedDrawerMenu';

interface SelectionDrawerMenuProps {
  state: DrawerContentComponentProps['state'];
  navigation: DrawerContentComponentProps['navigation'];
  drawerId: GuideDrawerId;
  /** A re-login entry with no registered server behind it would open an empty list. */
  hasServers: boolean;
}

/**
 * The menu outside a story. A message nobody has opened shows as a dot on the entry it is behind, and on the
 * group while that group is folded away.
 */
const SelectionDrawerMenu: React.FC<SelectionDrawerMenuProps> = ({
  state,
  navigation,
  drawerId,
  hasServers,
}) => {
  const { t } = useTranslation();
  const serverless = isServerless();
  const unseenAdmin = useHasUnseenAdminMessages();
  const unseenMessages = useHasUnseenMessages();

  const menu = useMemo(
    () => buildStorySelectionMenu({ t: (key) => t(key), serverless, hasServers }),
    [t, serverless, hasServers],
  );
  const badges = useMemo<MenuBadges>(
    () => ({
      ServerManagementDrawer: unseenAdmin ? { kind: 'dot' } : undefined,
      FriendshipDrawer: unseenMessages ? { kind: 'dot' } : undefined,
    }),
    [unseenAdmin, unseenMessages],
  );

  return (
    <GroupedDrawerMenu
      state={state}
      navigation={navigation}
      drawerId={drawerId}
      top={menu.top}
      groups={menu.groups}
      footer={menu.footer}
      badges={badges}
      storageKey="@keres/drawer-groups/story-selection"
    />
  );
};

export default SelectionDrawerMenu;
