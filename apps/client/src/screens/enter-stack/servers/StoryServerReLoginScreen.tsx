import ServerReLoginForm, {
  type ServerReLoginMode,
  type ServerReLoginResult,
} from '@/src/screens/enter-stack/servers/ServerReLoginForm';
import { ScreenError } from '@/src/components/common/feedback/ScreenState/ScreenState';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';
import { useScreenHeader } from '@/src/hooks/nav/useScreenHeader';
import type { DrawerNavigationProp } from '@react-navigation/drawer';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MainSystemDrawerParamList } from '@/src/navigation/drawer/MainSystemDrawer';
import type { ServerReLoginInStoryStackParamList } from '@/src/navigation/stacks/MainSystemStacks';
import { useStoryStore } from '@/src/state/story/storyStore';

type StoryServerReLoginScreenNavigationProp = NativeStackNavigationProp<
  ServerReLoginInStoryStackParamList,
  'StoryServerReLogin'
>;

/**
 * The re-login inside a story: no server to choose, because the story already knows its own -
 * the selected story's server is the one renewed, and only that one. A separate screen from the
 * story-selection stack's re-login on purpose: they share the form, never the navigation. This
 * stack has no list behind it and no verification screen in it, so a finished re-login lands on
 * the dashboard instead of replacing itself with a route that does not exist here; a pending
 * account is verified from outside a story, as it is today.
 *
 * Back, as outside: in `recover` mode it returns to `login` (hardware button and browser Back,
 * through `useBackButtonHandler`); at this root the header shows no arrow - there is nothing
 * behind the screen inside its stack - and hardware back falls through to the drawer's own
 * history, like every other root of the main drawer.
 */
const StoryServerReLoginScreen = () => {
  const [mode, setMode] = useState<ServerReLoginMode>('login');
  useBackButtonHandler({
    showWebBackButton: true,
    onBack: mode === 'recover' ? () => setMode('login') : undefined,
  });
  const { t } = useTranslation();
  const navigation = useNavigation<StoryServerReLoginScreenNavigationProp>();
  const storyServerId = useStoryStore((state) => state.selectedStory?.serverId ?? null);
  useScreenHeader({
    target: 'parent',
    title: t('server_relogin_title'),
  });

  const toDashboard = useCallback(() => {
    const parent = navigation.getParent<DrawerNavigationProp<MainSystemDrawerParamList>>();
    if (parent) parent.navigate('MainDashboard');
    else navigation.goBack();
  }, [navigation]);

  const onCompleted = useCallback(
    (_result: ServerReLoginResult) => {
      toDashboard();
    },
    [toDashboard],
  );

  if (!storyServerId) {
    return <ScreenError message={t('server_relogin_story_not_linked')} onGoBack={toDashboard} />;
  }

  return (
    <ServerReLoginForm
      serverId={storyServerId}
      mode={mode}
      onModeChange={setMode}
      onCompleted={onCompleted}
      onClose={toDashboard}
    />
  );
};

export default StoryServerReLoginScreen;
