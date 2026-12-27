import type { StoryDevicePage } from '@/src/content/story-devices/types';
const page: StoryDevicePage = {
  id: 'kill-your-darlings',
  title: 'Kill your darlings',
  summary: 'Cut the passages you love most when the story does not need them.',
  keywords: [
    'kill your darlings',
    'matar os queridinhos',
    'matar seus queridinhos',
    'cutting',
    'deleting scenes',
    'revision',
    'faulkner',
  ],
  blocks: [
    { type: 'heading', level: 2, text: 'What it is' },
    {
      type: 'paragraph',
      text: 'The advice attributed to Faulkner: be ready to delete the passage you are proudest of when it does not serve the story. A darling is not bad writing - it is writing whose charm has replaced its job. If a beloved scene changes nothing for the character, the plot or the reader, its beauty is the only reason it is still there, and that is not a reason.',
    },
    { type: 'heading', level: 2, text: 'When to use it' },
    {
      type: 'list',
      items: [
        'A scene delights you but the story stays in the same place because of it.',
        'A character, joke or image survives several chapters without ever mattering.',
        'The pacing sags exactly where you were most pleased with the prose.',
        'You defend a passage by how it sounds, not by what it does.',
      ],
    },
    {
      type: 'example',
      title: 'Example',
      text: 'A storm at sea, written with love, opens the novel - and nothing in the plot needs weather again. The chapter is not cut because it is weak; it is cut because the story starts properly two chapters later, and the storm was only ever there to be admired.',
    },
    { type: 'heading', level: 2, text: 'Pitfalls' },
    {
      type: 'list',
      items: [
        'Cutting everything that merely risks being loved, and ending with a story nobody holds on to.',
        'Deleting the darling instead of giving it work to do.',
        'Mistaking a pacing problem for a darling: sometimes the passage is fine and what surrounds it is not.',
      ],
    },
    { type: 'seeAlso', pages: ['pacing', 'iceberg-theory', 'scene-and-sequel', 'show-dont-tell'] },
  ],
};
export default page;
