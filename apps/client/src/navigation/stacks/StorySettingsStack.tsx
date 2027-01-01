import type { StorySchemaEntityType } from '@keres/shared';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import StorySettingsAppearanceScreen from '@/src/screens/story-settings/StorySettingsAppearanceScreen';
import StorySettingsCollaborationScreen from '@/src/screens/story-settings/StorySettingsCollaborationScreen';
import StorySettingsGeneralScreen from '@/src/screens/story-settings/StorySettingsGeneralScreen';
import StorySettingsIndexScreen from '@/src/screens/story-settings/StorySettingsIndexScreen';
import StorySettingsRolesScreen from '@/src/screens/story-settings/StorySettingsRolesScreen';
import StoryRoleDetailScreen from '@/src/screens/story-settings/StoryRoleDetailScreen';
import StoryRoleFormScreen from '@/src/screens/story-settings/StoryRoleFormScreen';
import StorySchemaFieldFormScreen from '@/src/screens/story-schema/StorySchemaFieldFormScreen';
import StorySchemaListScreen from '@/src/screens/story-schema/StorySchemaListScreen';
import LoadingPreviewScreen from '@/src/screens/story-settings/LoadingPreviewScreen';
import SuggestionsScreen from '@/src/screens/suggestions/SuggestionsScreen';
import SuggestionUsageScreen from '@/src/screens/suggestions/SuggestionUsageScreen';
import VocabularyScreen from '@/src/screens/customization/VocabularyScreen';
import { useBackButtonHandler } from '@/src/hooks/nav/useBackButtonHandler';

export type StorySettingsStackParamList = {
  StorySettingsIndex: undefined;
  StorySettingsGeneral: undefined;
  StorySettingsAppearance: undefined;
  StorySettingsCollaboration: undefined;
  StorySettingsRoles: undefined;
  StoryRoleDetail: { roleId: string };
  StoryRoleForm: { roleId?: string };
  Vocabulary: undefined;
  StorySchemaList: undefined;
  StorySchemaFieldForm: { entityType: StorySchemaEntityType; fieldId?: string };
  Suggestions: undefined;
  SuggestionUsage: { type: string; value: string };
  LoadingPreview: undefined;
};
const Stack = createNativeStackNavigator<StorySettingsStackParamList>();

/** The story's settings: a list of sections, each its own screen with its own save. */
export default function StorySettingsStackNavigator() {
  useBackButtonHandler();
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="StorySettingsIndex" component={StorySettingsIndexScreen} />
      <Stack.Screen name="StorySettingsGeneral" component={StorySettingsGeneralScreen} />
      <Stack.Screen name="StorySettingsAppearance" component={StorySettingsAppearanceScreen} />
      <Stack.Screen
        name="StorySettingsCollaboration"
        component={StorySettingsCollaborationScreen}
      />
      <Stack.Screen name="StorySettingsRoles" component={StorySettingsRolesScreen} />
      <Stack.Screen name="StoryRoleDetail" component={StoryRoleDetailScreen} />
      <Stack.Screen name="StoryRoleForm" component={StoryRoleFormScreen} />
      <Stack.Screen name="Vocabulary" component={VocabularyScreen} />
      <Stack.Screen name="StorySchemaList" component={StorySchemaListScreen} />
      <Stack.Screen name="StorySchemaFieldForm" component={StorySchemaFieldFormScreen} />
      <Stack.Screen name="Suggestions" component={SuggestionsScreen} />
      <Stack.Screen name="SuggestionUsage" component={SuggestionUsageScreen} />
      <Stack.Screen name="LoadingPreview" component={LoadingPreviewScreen} />
    </Stack.Navigator>
  );
}
