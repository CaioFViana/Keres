import type { HelpPage } from '@/src/content/help/types';
const page: HelpPage = {
  id: 'your-posts',
  title: 'Timeline, News and your posts',
  summary:
    'Read a server’s official news and authors’ posts, react to them, and write posts of your own.',
  keywords: ['news', 'post', 'timeline', 'teaser', 'announcement', 'reaction', 'draft', 'publish'],
  blocks: [
    { type: 'heading', level: 2, text: 'What it is' },
    {
      type: 'paragraph',
      text: 'A server has two kinds of posts. News is written by its administrators: announcements of the server itself, marked with an Admin badge. The Timeline is written by authors: teasers of a story, work in progress, or a word to their readers. Both live in the Timeline area of the app, in two tabs, and in a server’s public site.',
    },
    { type: 'heading', level: 2, text: 'What it is for' },
    {
      type: 'example',
      title: 'Example',
      text: 'You are finishing a chapter and want readers waiting for it to know. You write a post, attach a scene’s artwork, mark the story it teases, and publish it to your Timeline. A reader reacts with the fire emote — and you know the wait is worth it.',
    },
    { type: 'heading', level: 2, text: 'How to do it' },
    { type: 'paragraph', text: 'To read the posts of a server you registered:' },
    { type: 'path', segments: ['Main menu', 'Timeline'] },
    {
      type: 'list',
      items: [
        'The Timeline tab opens every author’s posts; the News tab opens the administrators’ official posts.',
        'An author’s page also lists only their posts.',
        'To react, sign in on that server first. One emote per account and post: reacting again with another replaces it, with the same removes it.',
      ],
    },
    {
      type: 'paragraph',
      text: 'To write a post of your own, you need an account on that server and a plan that allows posts:',
    },
    { type: 'path', segments: ['Main menu', 'Timeline'] },
    {
      type: 'steps',
      items: [
        'The + in the Timeline header opens the editor (signed in to a server first). Pick the server, write the title and text, and turn on media only if the post carries images. A post can stay a draft until it is ready; publishing puts it on your Timeline, newest first.',
        'Marking one of your own stories ties the post to it, as a teaser. The post is independent: it does not sync with the story and counts toward no story limit.',
        'When a story is marked, its adults-only flag is read live and decides the post’s. Without a marked story, the editor’s adults-only switch is the manual one.',
        'Your plan decides how many posts you may publish a day, how many images a post may carry, and how large they may be. The editor says when a limit would be crossed.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      text: 'Editing a published post keeps its place in the Timeline and gains an “Edited” mark. There is no unpublish: a post can be edited, or removed by an administrator, but it is never quietly withdrawn.',
    },
    { type: 'heading', level: 2, text: 'What it affects elsewhere' },
    {
      type: 'paragraph',
      text: 'Posts belong to the server, not to your story list: they never appear in your stories, never sync as story content, and removing one does not touch the story it marked. Official News posts never appear on an author’s Timeline — they are the server’s voice, not a person’s.',
    },
    {
      type: 'seeAlso',
      pages: ['browse-showcase', 'your-profile', 'publish-story', 'account-limits'],
    },
  ],
};
export default page;
