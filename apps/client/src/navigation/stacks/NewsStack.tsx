import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import ShowcaseNewsBrowseScreen from '@/src/screens/showcase/ShowcaseNewsBrowseScreen';
import ShowcaseNewsHomeScreen from '@/src/screens/showcase/ShowcaseNewsHomeScreen';
import ShowcasePostScreen from '@/src/screens/showcase/ShowcasePostScreen';
import type { ShowcaseSourceParams } from '@/src/navigation/stacks/ShowcaseStack';

/**
 * The News stack: its own drawer entry, outside the showcase's tabs. The home lists the servers;
 * the browse holds the two collections apart - official News and the authors' Timeline.
 */
export type NewsStackParamList = {
  NewsHome: undefined;
  NewsBrowse: ShowcaseSourceParams & { tab?: 'news' | 'timeline' };
  ShowcasePostDetail: ShowcaseSourceParams & {
    kind: import('@keres/shared').NewsPostKind;
    postId: string;
  };
};

const NewsStack = createNativeStackNavigator<NewsStackParamList>();

export const NewsStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <NewsStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <NewsStack.Screen
        name="NewsHome"
        component={ShowcaseNewsHomeScreen}
        options={{ headerTitle: t('news_title') }}
      />
      <NewsStack.Screen
        name="NewsBrowse"
        component={ShowcaseNewsBrowseScreen}
        options={{ headerTitle: t('news_title') }}
      />
      <NewsStack.Screen
        name="ShowcasePostDetail"
        component={ShowcasePostScreen}
        options={{ headerTitle: t('news_post_title') }}
      />
    </NewsStack.Navigator>
  );
};
