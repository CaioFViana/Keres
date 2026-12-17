import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import ShowcaseAuthorScreen from '@/src/screens/showcase/ShowcaseAuthorScreen';
import ShowcaseBrowseScreen from '@/src/screens/showcase/ShowcaseBrowseScreen';
import ShowcasePostScreen from '@/src/screens/showcase/ShowcasePostScreen';
import ShowcaseHomeScreen from '@/src/screens/showcase/ShowcaseHomeScreen';
import ShowcasePackScreen from '@/src/screens/showcase/ShowcasePackScreen';
import ShowcaseStoryScreen from '@/src/screens/showcase/ShowcaseStoryScreen';
import ShowcaseDocumentReaderScreen from '@/src/screens/showcase/ShowcaseDocumentReaderScreen';

/** Whose public site a showcase screen shows: a server the person registered, or the origin of one they only have a link to. */
export type ShowcaseSourceParams = { serverId?: string; guestOrigin?: string };

/**
 * The showcase stack: the public sites of servers, read from inside the app. Stories open *from* the home (where
 * a link is pasted) and belong behind it, for the same reason as the packs' screens.
 */
export type ShowcaseTab = 'stories' | 'authors' | 'packs';

export type ShowcaseStackParamList = {
  ShowcaseHome: undefined;
  /** The lists of one server's public site: its stories, its authors and its packs. */
  ShowcaseBrowse: ShowcaseSourceParams & { tab?: ShowcaseTab };
  ShowcaseStory: ShowcaseSourceParams & { storyId: string };
  ShowcaseDocumentReader: ShowcaseSourceParams & {
    storyId: string;
    publicationId: string;
    unlockToken?: string | null;
  };
  ShowcaseAuthor: ShowcaseSourceParams & { username: string };
  ShowcasePack: ShowcaseSourceParams & { packId: string };
  ShowcasePostDetail: ShowcaseSourceParams & {
    kind: import('@keres/shared').NewsPostKind;
    postId: string;
  };
};

const ShowcaseStack = createNativeStackNavigator<ShowcaseStackParamList>();

export const ShowcaseStackNavigator = () => {
  const { t } = useTranslation();

  return (
    <ShowcaseStack.Navigator
      screenOptions={{
        headerShown: false, // Header is managed by the Drawer Navigator
      }}
    >
      <ShowcaseStack.Screen
        name="ShowcaseHome"
        component={ShowcaseHomeScreen}
        options={{ headerTitle: t('showcase_title') }}
      />
      <ShowcaseStack.Screen
        name="ShowcaseBrowse"
        component={ShowcaseBrowseScreen}
        options={{ headerTitle: t('showcase_title') }}
      />
      <ShowcaseStack.Screen
        name="ShowcaseAuthor"
        component={ShowcaseAuthorScreen}
        options={{ headerTitle: t('showcase_author_title') }}
      />
      <ShowcaseStack.Screen
        name="ShowcasePack"
        component={ShowcasePackScreen}
        options={{ headerTitle: t('showcase_pack_title') }}
      />
      <ShowcaseStack.Screen
        name="ShowcaseStory"
        component={ShowcaseStoryScreen}
        options={{ headerTitle: t('showcase_story_title') }}
      />
      <ShowcaseStack.Screen
        name="ShowcaseDocumentReader"
        component={ShowcaseDocumentReaderScreen}
        options={{ headerTitle: t('showcase_document_title') }}
      />
      <ShowcaseStack.Screen
        name="ShowcasePostDetail"
        component={ShowcasePostScreen}
        options={{ headerTitle: t('news_post_title') }}
      />
    </ShowcaseStack.Navigator>
  );
};
