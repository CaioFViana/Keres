import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import NewsPostEditorScreen from '@/src/screens/enter-stack/account/NewsPostEditorScreen';
import ShowcaseNewsBrowseScreen from '@/src/screens/showcase/ShowcaseNewsBrowseScreen';
import ShowcasePostScreen from '@/src/screens/showcase/ShowcasePostScreen';
import type { ShowcaseSourceParams } from '@/src/navigation/stacks/ShowcaseStack';

/**
 * The Timeline stack: its own drawer entry, outside the showcase's tabs. The browse is the root - one
 * aggregated feed over every readable server (Timeline first, then official News) - a post opens over
 * it, and the `+` on the Timeline tab opens the composer over it too.
 */
export type TimelineStackParamList = {
  TimelineBrowse: undefined;
  TimelinePostCreate: { serverId?: string } | undefined;
  ShowcasePostDetail: ShowcaseSourceParams & {
    kind: import('@keres/shared').NewsPostKind;
    postId: string;
  };
};

const TimelineStack = createNativeStackNavigator<TimelineStackParamList>();

export const TimelineStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <TimelineStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <TimelineStack.Screen
        name="TimelineBrowse"
        component={ShowcaseNewsBrowseScreen}
        options={{ headerTitle: t('timeline_title') }}
      />
      <TimelineStack.Screen
        name="TimelinePostCreate"
        component={NewsPostEditorScreen}
        options={{ headerTitle: t('news_editor_new_title') }}
      />
      <TimelineStack.Screen
        name="ShowcasePostDetail"
        component={ShowcasePostScreen}
        options={{ headerTitle: t('news_post_title') }}
      />
    </TimelineStack.Navigator>
  );
};
