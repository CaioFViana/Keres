import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import ShowcaseNewsBrowseScreen from '@/src/screens/showcase/ShowcaseNewsBrowseScreen';
import ShowcasePostScreen from '@/src/screens/showcase/ShowcasePostScreen';
import type { ShowcaseSourceParams } from '@/src/navigation/stacks/ShowcaseStack';

/**
 * The News stack: its own drawer entry, outside the showcase's tabs. The browse is the root - one
 * aggregated feed over every readable server (Timeline first, then official News) - and a post
 * opens over it.
 */
export type NewsStackParamList = {
  NewsBrowse: undefined;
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
