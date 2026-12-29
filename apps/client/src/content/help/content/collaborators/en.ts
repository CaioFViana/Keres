import type { HelpPage } from '@/src/content/help/types';
const page: HelpPage = {
  id: 'collaborators',
  title: 'Writing together',
  summary: 'Invite friends to read or edit a synchronized story.',
  keywords: ['collaborator', 'owner', 'writer', 'reader', 'custom role'],
  blocks: [
    { type: 'heading', level: 2, text: 'What it is' },
    {
      type: 'paragraph',
      text: 'Collaborators are friends who accepted an invitation to a story sent to a server. The owner controls access; writers edit; readers view. Nothing reaches the friend’s devices until they accept.',
    },
    { type: 'heading', level: 2, text: 'What it is for' },
    {
      type: 'example',
      title: 'Example',
      text: 'You remain the owner, invite Joana as a writer to fill scenes, and Leo as a reader to follow the review.',
    },
    { type: 'heading', level: 2, text: 'How to do it' },
    {
      type: 'steps',
      items: [
        'Send the story to a server and become friends with the person on that same server.',
        'Open Story menu › Story settings.',
        'In the collaborators area, choose a friend and the wanted role, then tap Invite.',
        'The friend accepts or declines in Manage Friendships; until then the invitation shows as pending, where you can change the offered role or withdraw it.',
        'For readers, turn on Allow reader comments if you want them to comment on fields.',
        'Change the role or remove the collaborator at any time. Removing takes the access away: the collaborator is told, and the copy of the story on their devices is removed - at once if they are connected, otherwise the next time they sync.',
        'A collaborator can leave on their own: in Story settings of a story someone else owns, tap Leave this story. They lose access, the copy on this device is removed, and the owner can invite them again.',
      ],
    },
    { type: 'heading', level: 2, text: 'Custom roles' },
    {
      type: 'paragraph',
      text: 'Instead of the plain writer and reader tiers, the owner can define custom roles in Story settings › Custom roles: for each kind of content, whether people with the role can edit it, only view it, or not see it at all. A custom role is then assigned to a collaborator like any other role. Links and parts follow the rows they point at - a character-scene link is only as visible as its character and scene - so they need no setting of their own. Changes apply on each person’s next sync; content they already downloaded stays on their device until then.',
    },
    { type: 'heading', level: 2, text: 'What it affects elsewhere' },
    {
      type: 'paragraph',
      text: 'Writers can change content according to story access; readers cannot edit. Comments, public favorites, and synchronization show collaborator data when their corresponding features are active. A plan may cap how many collaborators a story has, readers and writers alike, the owner not counted: an invitation past that cap waits for the owner to raise it or for someone to leave.',
    },
    {
      type: 'callout',
      tone: 'warning',
      text: 'A writer who is removed, or who leaves, loses the copy on their devices together with any edit that had not reached the server yet. Ending a friendship does the same to every story the two of you shared.',
    },
    {
      type: 'paragraph',
      text: 'You do not need to refresh anything: on all your devices the collaborators list updates by itself when someone accepts, leaves, is removed, or has their role changed.',
    },
    { type: 'seeAlso', pages: ['friends', 'comments', 'sync-basics', 'story-settings'] },
  ],
};
export default page;
