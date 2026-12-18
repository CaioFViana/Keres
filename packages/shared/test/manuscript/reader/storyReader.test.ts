import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compileStoryReader,
  type CompileStoryReaderInput,
  type ReaderRules,
} from '../../../manuscript/reader/storyReader';
import { solidPng } from '../images/imageFixtures';

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const windows: { close: () => void }[] = [];
afterEach(() => {
  while (windows.length) windows.pop()!.close();
});

/** The page as a browser runs it: scripts on, no network, and (for now) no page around it. */
function open(html: string) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://reader.test/',
  });
  windows.push(dom.window);
  const { document } = dom.window;
  const click = (selector: string) => {
    const target = document.querySelector<HTMLButtonElement>(selector);
    if (!target) throw new Error(`Nothing to click at ${selector}`);
    target.click();
  };
  const choices = () => [...document.querySelectorAll<HTMLButtonElement>('#view .choice')];
  const choice = (text: string) => {
    const found = choices().find((button) => button.textContent?.startsWith(text));
    if (!found) throw new Error(`No choice "${text}" among ${choices().map((c) => c.textContent)}`);
    return found;
  };
  return { dom, document, click, choices, choice };
}

const scene = (
  id: string,
  name: string,
  index: number,
  body: string,
  overrides: Record<string, unknown> = {},
) => ({ id, chapterId: null, name, index, body, isDeleted: false, ...overrides });

const rules = (overrides: Partial<ReaderRules> = {}): ReaderRules => ({
  groups: [],
  checks: [],
  effects: [],
  items: [],
  ...overrides,
});

/**
 * A: start. Taking the key path grants the key (B); the locked door (C) needs it; C sets a trigger
 * the last choice is blocked by; D is an ending.
 */
function keyStory(): CompileStoryReaderInput {
  return {
    storyTitle: 'The Key',
    storyType: 'branching',
    chapters: [],
    scenes: [
      scene('a', 'Hall', 1, 'You stand in the hall.', { isStart: true }),
      scene('b', 'Cellar', 2, 'Damp stone.'),
      scene('c', 'Vault', 3, 'Gold, everywhere.'),
      scene('d', 'Street', 4, 'Home at last.'),
    ],
    choices: [
      { id: 'c-key', sceneId: 'a', nextSceneId: 'b', text: 'Fetch the key' },
      { id: 'c-door', sceneId: 'a', nextSceneId: 'c', text: 'Open the locked door' },
      { id: 'c-back', sceneId: 'b', nextSceneId: 'a', text: 'Return upstairs' },
      { id: 'c-leave', sceneId: 'c', nextSceneId: 'd', text: 'Leave quietly' },
      { id: 'c-loot', sceneId: 'c', nextSceneId: 'd', text: 'Leave with the loot' },
    ],
    rules: rules({
      items: [{ id: 'key', name: 'Brass Key' }],
      effects: [
        {
          entityType: 'Choice',
          entityId: 'c-key',
          effectType: 'itemGrant',
          itemId: 'key',
          triggerName: null,
          isDeleted: false,
        },
        {
          entityType: 'Scene',
          entityId: 'c',
          effectType: 'triggerSet',
          itemId: null,
          triggerName: 'secretAlarm',
          isDeleted: false,
        },
      ],
      groups: [
        { id: 'g-door', choiceId: 'c-door', combinator: 'AND', isDeleted: false },
        { id: 'g-loot', choiceId: 'c-loot', combinator: 'AND', isDeleted: false },
      ],
      checks: [
        {
          groupId: 'g-door',
          mode: 'enable',
          type: 'inventory',
          sceneId: null,
          minVisits: null,
          itemId: 'key',
          itemPresence: 'has',
          triggerName: null,
          triggerState: null,
          isDeleted: false,
        },
        {
          groupId: 'g-loot',
          mode: 'block',
          type: 'trigger',
          sceneId: null,
          minVisits: null,
          itemId: null,
          itemPresence: null,
          triggerName: 'secretAlarm',
          triggerState: 'set',
          isDeleted: false,
        },
      ],
    }),
  };
}

const READER_OPTIONS = { includeSceneNames: true, language: 'en' } as const;

describe('a branching reader', () => {
  it('is one self-contained page: no requests, a restrictive policy, its data embedded', () => {
    const html = decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes);

    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<(?:script|img|link|iframe)[^>]+(?:src|href)=/i);
    expect(html).not.toMatch(/https?:\/\//);
    const { document } = open(html);
    const data = JSON.parse(document.getElementById('story-data')!.textContent!);
    expect(Object.keys(data.scenes)).toEqual(['a', 'b', 'c', 'd']);
    expect(data.start).toMatchObject({ prompt: null, options: [{ to: 'a' }] });
  });

  it('names the scene it is on in the bar, and leaves it empty on the start page, and numbers it without names', () => {
    const named = open(decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes));
    expect(named.document.getElementById('here')!.textContent).toBe('');
    named.click('#view .choice.primary');
    expect(named.document.getElementById('here')!.textContent).toBe('Hall');
    named.choice('Fetch the key').click();
    expect(named.document.getElementById('here')!.textContent).toBe('Cellar');

    const bare = open(
      decode(compileStoryReader(keyStory(), { ...READER_OPTIONS, includeSceneNames: false }).bytes),
    );
    bare.click('#view .choice.primary');
    // Without names a scene is told by its number in the gamebook.
    expect(bare.document.getElementById('here')!.textContent).toBe('Scene 1');
  });

  it('tells scenes by their gamebook number, so a path revisiting one shows the same number, not its place in the walk', () => {
    const { document, click, choice } = open(
      decode(compileStoryReader(keyStory(), { ...READER_OPTIONS, includeSceneNames: false }).bytes),
    );
    click('#view .choice.primary');
    choice('Fetch the key').click();
    choice('Return upstairs').click();

    click('#act-path');
    const labels = [...document.querySelectorAll('.trail li')].map((item) => item.textContent);
    // Hall, Cellar, Hall again: 1, 2, 1 - never 1, 2, 3.
    expect(labels).toEqual(['Scene 1', 'Scene 2', 'Scene 1']);
  });

  it('reads the path back: each scene walked in full, followed by the choice taken to leave it', () => {
    const { document, click, choice } = open(
      decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes),
    );
    click('#view .choice.primary');
    choice('Fetch the key').click();
    click('#act-path');
    [...document.querySelectorAll<HTMLButtonElement>('.sheet-box .pill')]
      .find((button) => button.textContent === 'Read my path')!
      .click();

    const stops = [...document.querySelectorAll('.journey .stop')];
    expect(stops.map((stop) => stop.querySelector('.stop-name')!.textContent)).toEqual([
      'Hall',
      'Cellar',
    ]);
    expect(stops[0].textContent).toContain('You stand in the hall.');
    expect(stops[0].querySelector('.taken')!.textContent).toBe('Fetch the key');
    expect(stops[1].textContent).toContain('Damp stone.');
    // The last scene has not been left yet: no choice taken, and the ones not taken are not listed.
    expect(stops[1].querySelector('.taken')).toBeNull();
    expect(document.querySelector('.journey')!.textContent).not.toContain('Open the locked door');
    expect(document.querySelector('.sheet-box')!.classList.contains('wide')).toBe(true);

    document.getElementById('sheet-close')!.click();
    expect(document.querySelector('.sheet-box')!.classList.contains('wide')).toBe(false);
  });

  it('reads scene by scene, gating choices on what was collected', () => {
    const { document, click, choice, choices } = open(
      decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes),
    );

    // The start page first.
    expect(document.querySelector('.story-title')!.textContent).toBe('The Key');
    click('#view .choice.primary');
    expect(document.querySelector('.scene-name')!.textContent).toBe('Hall');
    expect(document.querySelector('.text')!.textContent).toContain('You stand in the hall.');
    expect(choices().map((button) => [button.textContent, button.disabled])).toEqual([
      ['Fetch the key', false],
      ['Open the locked door', true],
    ]);

    choice('Fetch the key').click();
    expect(document.querySelector('.scene-name')!.textContent).toBe('Cellar');
    choice('Return upstairs').click();
    // The key is in the pack now: the door opens.
    expect(choice('Open the locked door').disabled).toBe(false);
    choice('Open the locked door').click();
    expect(document.querySelector('.scene-name')!.textContent).toBe('Vault');
    // Entering the vault set a trigger that blocks the loot - and nothing says why.
    expect(choice('Leave with the loot').disabled).toBe(true);
    // (The trigger name travels in the page's data, like the rules do; what the reader sees is only a shut door.)
    expect(document.getElementById('view')!.textContent).not.toContain('secretAlarm');
    choice('Leave quietly').click();
    expect(document.querySelector('.scene-name')!.textContent).toBe('Street');
    expect(document.querySelector('.end-mark')!.textContent).toBe('The End');
  });

  it('shows the inventory (items only) and the path walked', () => {
    const { document, click, choice } = open(
      decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes),
    );
    click('#view .choice.primary');
    choice('Fetch the key').click();

    click('#act-bag');
    expect([...document.querySelectorAll('#sheet-body li')].map((li) => li.textContent)).toEqual([
      'Brass Key',
    ]);
    click('#sheet-close');
    click('#act-path');
    expect([...document.querySelectorAll('#sheet-body li')].map((li) => li.textContent)).toEqual([
      'Hall',
      'Cellar',
    ]);
  });

  it('steps back to the state before a choice, effects included', () => {
    const { document, click, choice } = open(
      decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes),
    );
    click('#view .choice.primary');
    choice('Fetch the key').click();
    click('#act-back');

    expect(document.querySelector('.scene-name')!.textContent).toBe('Hall');
    // The key was un-taken with the step: the door is shut again.
    expect(choice('Open the locked door').disabled).toBe(true);
    expect((document.querySelector('#act-back') as HTMLButtonElement).disabled).toBe(true);
  });

  it('starts over from the beginning', () => {
    const { document, click, choice } = open(
      decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes),
    );
    click('#view .choice.primary');
    choice('Fetch the key').click();
    click('#act-home');
    expect(document.querySelector('.story-title')).not.toBeNull();
  });

  it('leaves scene names out when the options ask for numbers only', () => {
    const { document, click } = open(
      decode(compileStoryReader(keyStory(), { language: 'en' }).bytes),
    );
    click('#view .choice.primary');
    expect(document.querySelector('.scene-name')).toBeNull();
    expect(document.querySelector('.text')!.textContent).toContain('You stand in the hall.');
  });

  it('keeps a scene the choices cannot reach, after the reachable ones', () => {
    const story = keyStory();
    story.scenes.push(scene('lost', 'Attic', 5, 'Dust.'));
    const { document } = open(decode(compileStoryReader(story, READER_OPTIONS).bytes));
    const data = JSON.parse(document.getElementById('story-data')!.textContent!);
    expect(Object.keys(data.scenes)).toEqual(['a', 'b', 'c', 'd', 'lost']);
  });

  it('asks where to begin when a story has several starts', () => {
    const story = keyStory();
    story.scenes.push(scene('e', 'Attic', 5, 'Dust.', { isStart: true }));
    const { document } = open(
      decode(
        compileStoryReader(story, {
          ...READER_OPTIONS,
          labels: { chooseStart: 'Where to?', beginAt: 'Begin' },
        }).bytes,
      ),
    );

    expect(document.querySelector('.prompt')!.textContent).toBe('Where to?');
    const options = [...document.querySelectorAll('#view .choice.primary')].map(
      (button) => button.textContent,
    );
    expect(options).toEqual(['Hall', 'Attic']);
    document.querySelectorAll<HTMLButtonElement>('#view .choice.primary')[1]!.click();
    expect(document.querySelector('.scene-name')!.textContent).toBe('Attic');
  });

  it('shows an empty story as empty', () => {
    const { document } = open(
      decode(
        compileStoryReader(
          { storyTitle: 'Nothing', storyType: 'branching', chapters: [], scenes: [], choices: [] },
          READER_OPTIONS,
        ).bytes,
      ),
    );
    expect(document.querySelector('.start .note')!.textContent).toContain('no scenes');
  });

  it('uses the publisher language for its own words', () => {
    const { document } = open(
      decode(
        compileStoryReader(keyStory(), {
          ...READER_OPTIONS,
          readerLabels: { newGame: 'Começar a ler', back: 'Voltar' },
        }).bytes,
      ),
    );
    expect(document.querySelector('#view .choice.primary')!.textContent).toBe('Começar a ler');
    expect(document.querySelector('#act-back')!.textContent).toBe('Voltar');
  });

  it('runs no script a scene wrote: text is escaped, names too', () => {
    const story = keyStory();
    story.scenes[0] = scene('a', '<img src=x onerror="window.pwned=1">', 1, 'Hi.', {
      isStart: true,
    });
    story.scenes[1] = scene(
      'b',
      'Cellar',
      2,
      '</script><script>window.pwned = 2</script><img src=x onerror="window.pwned=3">',
    );
    story.choices[0] = { ...story.choices[0], text: '</script><b>Fetch</b>' };
    const html = decode(compileStoryReader(story, READER_OPTIONS).bytes);
    const { dom, document, click, choices } = open(html);

    click('#view .choice.primary');
    click('#view .choice:not(:disabled)');

    expect((dom.window as unknown as { pwned?: number }).pwned).toBeUndefined();
    expect(document.querySelectorAll('script')).toHaveLength(2);
    expect(document.querySelector('#view img')).toBeNull();
    expect(document.querySelector('.text')!.textContent).toContain('window.pwned = 2');
    expect(choices().length).toBeGreaterThan(0);
  });
});

describe('reader lists', () => {
  it('keeps list structure inside branching scenes', () => {
    const input: CompileStoryReaderInput = {
      storyTitle: 'Packed',
      storyType: 'branching',
      chapters: [],
      scenes: [
        scene('a', 'Hall', 1, 'You pack:\n\n-- rope\n-- **torch**\n\n1. light it\n2. wait', {
          isStart: true,
        }),
      ],
      choices: [],
      rules: rules(),
    };
    const { document } = open(decode(compileStoryReader(input, READER_OPTIONS).bytes));
    const data = JSON.parse(document.getElementById('story-data')!.textContent!);

    expect(data.scenes.a.html).toContain('<ul>');
    expect(data.scenes.a.html).toContain('<li>rope</li>');
    expect(data.scenes.a.html).toContain('<li><strong>torch</strong></li>');
    expect(data.scenes.a.html).toContain('<ol>');
  });

  it('keeps list structure on the linear manuscript page', () => {
    const input: CompileStoryReaderInput = {
      storyTitle: 'Packed',
      storyType: 'linear',
      chapters: [{ id: 'ch', name: 'Arrival', index: 1, type: 'chapter' }],
      scenes: [scene('a', 'Hall', 1, 'You pack:\n\n-- rope\n-- torch', { chapterId: 'ch' })],
      choices: [],
    };
    const html = decode(compileStoryReader(input, READER_OPTIONS).bytes);

    expect(html).toContain('<ul>');
    expect(html).toContain('<li>rope</li>');
  });
});

describe('a linear reader', () => {
  const linear = (): CompileStoryReaderInput => ({
    storyTitle: 'Long Road',
    storyType: 'linear',
    chapters: [{ id: 'ch', name: 'Arrival', index: 1, type: 'chapter' }],
    scenes: [
      scene('s1', 'Dusk', 1, 'The road ahead.\n\nA second **bold** line.', { chapterId: 'ch' }),
      scene('s2', 'Night', 2, 'Stars.', { chapterId: 'ch' }),
    ],
    choices: [],
  });

  it('is the manuscript page with a contents index and a bar', () => {
    const html = decode(compileStoryReader(linear(), READER_OPTIONS).bytes);
    const { document } = open(html);

    expect(document.querySelector('h1.title')!.textContent).toBe('Long Road');
    expect(document.querySelector('nav.toc')).not.toBeNull();
    expect(document.querySelector('#act-contents')).not.toBeNull();
    expect(document.querySelector('#act-bookmark')).not.toBeNull();
    expect(document.getElementById('act-resume')!.hidden).toBe(true);
    expect(html).toContain('#progress { position: absolute; left: 0; top: 0; height: 3px;');
    expect(document.body.textContent).toContain('The road ahead.');
    expect(document.querySelector('strong')!.textContent).toBe('bold');
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('opens its contents as a sheet whose entries jump to the headings, and shows how far it is read', () => {
    const { document, click } = open(decode(compileStoryReader(linear(), READER_OPTIONS).bytes));
    const jumped: string[] = [];
    document.querySelectorAll('[id]').forEach((node) => {
      node.scrollIntoView = () => jumped.push(node.id);
    });

    click('#act-contents');
    const entries = [...document.querySelectorAll<HTMLButtonElement>('.contents button')];
    expect(document.getElementById('sheet')!.hidden).toBe(false);
    expect(entries.map((entry) => entry.textContent)).toEqual([
      '1. Arrival',
      '1. Dusk',
      '2. Night',
    ]);

    entries.find((entry) => entry.textContent === '2. Night')!.click();
    expect(document.getElementById('sheet')!.hidden).toBe(true);
    expect(jumped).toHaveLength(1);
    expect(document.getElementById('progress')).not.toBeNull();
  });

  it('says in the bar which chapter, and scene, is being read as the page scrolls', () => {
    const { dom, document } = open(decode(compileStoryReader(linear(), READER_OPTIONS).bytes));
    const tops = new Map<string, number>();
    document.querySelectorAll('h2.chapter, h3.scene').forEach((node) => {
      node.getBoundingClientRect = () =>
        ({ top: tops.get(node.textContent ?? '') ?? 9999 }) as DOMRect;
    });
    const here = () => document.getElementById('here')!.textContent;
    const scroll = () => dom.window.dispatchEvent(new dom.window.Event('scroll'));

    // Nothing passed yet: the title is still on screen.
    scroll();
    expect(here()).toBe('');

    tops.set('1. Arrival', -400);
    tops.set('1. Dusk', -300);
    scroll();
    expect(here()).toBe('1. Arrival · 1. Dusk');

    tops.set('2. Night', 40);
    scroll();
    expect(here()).toBe('1. Arrival · 2. Night');
  });

  it('shows only the chapter when scene names are left out', () => {
    const { dom, document } = open(
      decode(compileStoryReader(linear(), { ...READER_OPTIONS, includeSceneNames: false }).bytes),
    );
    document.querySelectorAll('h2.chapter').forEach((node) => {
      node.getBoundingClientRect = () => ({ top: -10 }) as DOMRect;
    });
    dom.window.dispatchEvent(new dom.window.Event('scroll'));

    expect(document.getElementById('here')!.textContent).toBe('1. Arrival');
  });

  it('honors the typography asked, except the point size (the reader has its own)', () => {
    const html = decode(
      compileStoryReader(linear(), {
        ...READER_OPTIONS,
        style: { fontFamily: 'sans', fontSize: 14, paragraphStyle: 'block' },
      }).bytes,
    );
    expect(html).toContain('Helvetica');
    expect(html).toContain('text-indent: 0; margin: 0 0 1em');
    expect(html).not.toContain('font-size: 14pt');
  });
});

describe('the bridge to the showcase page', () => {
  /** A showcase page in miniature: an iframe of the reader and the two-message protocol. */
  function embed(html: string, stored: unknown[]) {
    const host = new JSDOM('<!DOCTYPE html><iframe id="frame"></iframe>', {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      url: 'https://showcase.test/',
    });
    windows.push(host.window);
    const frame = host.window.document.getElementById('frame') as HTMLIFrameElement;
    const written: unknown[][] = [];
    host.window.addEventListener('message', (event: MessageEvent) => {
      const message = event.data;
      if (!message || message.keresReader !== 1) return;
      if (message.type === 'load') {
        // jsdom does not fill `source` in for a posted message, so the reply is dispatched by hand,
        // from the page, the way a browser would deliver it.
        const inner = frame.contentWindow as unknown as {
          MessageEvent: typeof MessageEvent;
          dispatchEvent: (event: Event) => boolean;
        };
        inner.dispatchEvent(
          new inner.MessageEvent('message', {
            data: { keresReader: 1, type: 'saves', saves: stored },
            source: host.window as unknown as MessageEventSource,
          }),
        );
      } else if (message.type === 'write') {
        written.push(message.saves);
      }
    });
    // jsdom has no `srcdoc`: the page is written into the frame, and its scripts run all the same.
    const inner = frame.contentDocument!;
    inner.open();
    inner.write(html);
    inner.close();
    return { host, frame, written };
  }

  it('asks the page for its saves, restores the autosave and hands every change back', async () => {
    const html = decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes);
    const stored = [
      {
        id: 'auto',
        kind: 'auto',
        name: 'Autosave',
        at: '2026-09-28T10:00:00.000Z',
        scene: 'Cellar',
        count: 2,
        steps: [
          { s: 'a', c: null },
          { s: 'b', c: 'c-key' },
        ],
      },
      { id: 'prefs', kind: 'prefs', theme: 'sepia', size: 120 },
    ];
    const { frame, written } = embed(html, stored);
    const document = frame.contentDocument!;
    await vi.waitFor(() =>
      expect(document.querySelector('#view .choice.primary')?.textContent).toBe(
        'Continue — Cellar',
      ),
    );

    // The saved run is offered, and the preferences applied.
    expect(document.documentElement.getAttribute('data-theme')).toBe('sepia');
    expect(document.documentElement.style.getPropertyValue('--scale')).toBe('1.2');
    const again = document.querySelector<HTMLButtonElement>('#view .choice.primary')!;
    expect(again.textContent).toBe('Continue — Cellar');
    again.click();
    expect(document.querySelector('.scene-name')!.textContent).toBe('Cellar');
    // The key granted on the way was replayed, not stored: the door opens after going back up.
    [...document.querySelectorAll<HTMLButtonElement>('#view .choice')]
      .find((button) => button.textContent === 'Return upstairs')!
      .click();
    expect(
      [...document.querySelectorAll<HTMLButtonElement>('#view .choice')].find((button) =>
        button.textContent?.startsWith('Open the locked door'),
      )!.disabled,
    ).toBe(false);

    await vi.waitFor(() =>
      expect(
        (
          written[written.length - 1] as { id: string; kind: string; count?: number }[] | undefined
        )?.find((save) => save.id === 'auto'),
      ).toMatchObject({ kind: 'auto', count: 3 }),
    );
    const last = written[written.length - 1] as { id: string; kind: string; count?: number }[];
    expect(last.find((save) => save.id === 'auto')).toMatchObject({ kind: 'auto', count: 3 });
    expect(last.find((save) => save.kind === 'prefs')).toMatchObject({ theme: 'sepia', size: 120 });
  });

  const linearInput = (): CompileStoryReaderInput => ({
    storyTitle: 'Long Road',
    storyType: 'linear',
    chapters: [{ id: 'ch', name: 'Arrival', index: 1, type: 'chapter' }],
    scenes: [
      scene('s1', 'Dusk', 1, 'The road ahead.', { chapterId: 'ch' }),
      scene('s2', 'Night', 2, 'Stars.', { chapterId: 'ch' }),
    ],
    choices: [],
  });

  it('marks a linear bookmark at the heading last passed, even when the page is left at once', async () => {
    const html = decode(compileStoryReader(linearInput(), READER_OPTIONS).bytes);
    const { frame, written } = embed(html, [{ id: 'prefs', kind: 'prefs', theme: '', size: 100 }]);
    const document = frame.contentDocument!;
    const inner = frame.contentWindow as unknown as {
      Event: typeof Event;
      dispatchEvent: (event: Event) => boolean;
    };
    await vi.waitFor(() =>
      expect(document.querySelectorAll('h2.chapter, h3.scene')).toHaveLength(3),
    );

    const tops = new Map([
      ['1. Arrival', -400],
      ['1. Dusk', -300],
      ['2. Night', 500],
    ]);
    document.querySelectorAll('h2.chapter, h3.scene').forEach((node) => {
      node.getBoundingClientRect = () =>
        ({ top: tops.get(node.textContent ?? '') ?? 9999 }) as DOMRect;
    });
    inner.dispatchEvent(new inner.Event('scroll'));
    // Let the debounced autosave land first: afterwards the page is known to be persistent.
    await vi.waitFor(
      () =>
        expect(
          (written[written.length - 1] as { id: string; anchor?: string }[] | undefined)?.find(
            (save) => save.id === 'auto',
          ),
        ).toMatchObject({ kind: 'auto', anchor: 'scene-s1' }),
      { timeout: 5000 },
    );

    // Scroll on into Night and leave at once: the pagehide write lands before the debounce.
    tops.set('2. Night', -100);
    inner.dispatchEvent(new inner.Event('scroll'));
    inner.dispatchEvent(new inner.Event('pagehide'));

    // The write crosses to the host asynchronously, but well before the 600ms debounce would.
    await vi.waitFor(
      () =>
        expect(
          (written[written.length - 1] as { id: string; anchor?: string }[] | undefined)?.find(
            (save) => save.id === 'auto',
          ),
        ).toMatchObject({ kind: 'auto', anchor: 'scene-s2' }),
      { timeout: 300, interval: 10 },
    );
  });

  it('offers to continue where the reader left off, and returns to the bookmarked heading on tap', async () => {
    const html = decode(compileStoryReader(linearInput(), READER_OPTIONS).bytes);
    const stored = [
      {
        id: 'auto',
        kind: 'auto',
        name: 'Autosave',
        at: '2026-09-28T10:00:00.000Z',
        scene: '',
        count: 0,
        steps: [],
        place: 0.9,
        anchor: 'scene-s2',
      },
    ];
    const { frame } = embed(html, stored);
    const document = frame.contentDocument!;
    const jumped: string[] = [];
    document.querySelectorAll('[id]').forEach((node) => {
      node.scrollIntoView = () => jumped.push(node.id);
    });

    const resume = document.getElementById('act-resume')!;
    await vi.waitFor(() => expect(resume.hidden).toBe(false));
    // Nothing jumps until the reader asks to continue.
    expect(jumped).toEqual([]);

    resume.click();
    await vi.waitFor(() => expect(jumped).toEqual(['scene-s2']));
    expect(resume.hidden).toBe(true);
  });

  it('returns by fraction when the bookmark only names a chapter, not by its first line', async () => {
    const html = decode(compileStoryReader(linearInput(), READER_OPTIONS).bytes);
    const stored = [
      {
        id: 'auto',
        kind: 'auto',
        name: 'Autosave',
        at: '2026-09-28T10:00:00.000Z',
        scene: '',
        count: 0,
        steps: [],
        place: 0.9,
        anchor: 'chapter-ch',
      },
    ];
    const { frame } = embed(html, stored);
    const document = frame.contentDocument!;
    const inner = frame.contentWindow as unknown as {
      scrollTo: (x: number, y: number) => void;
      innerHeight: number;
    };
    const jumped: string[] = [];
    document.querySelectorAll('[id]').forEach((node) => {
      node.scrollIntoView = () => jumped.push(node.id);
    });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 2000,
      configurable: true,
    });
    Object.defineProperty(inner, 'innerHeight', { value: 1000, configurable: true });
    const scrolled: [number, number][] = [];
    inner.scrollTo = (x: number, y: number) => scrolled.push([x, y]);

    const resume = document.getElementById('act-resume')!;
    await vi.waitFor(() => expect(resume.hidden).toBe(false));
    resume.click();

    await vi.waitFor(() => expect(scrolled).toEqual([[0, 900]]));
    expect(jumped).toEqual([]);
  });

  it('shows the way back right after marking, in the same visit', async () => {
    const html = decode(compileStoryReader(linearInput(), READER_OPTIONS).bytes);
    const { frame, written } = embed(html, [{ id: 'prefs', kind: 'prefs', theme: '', size: 100 }]);
    const document = frame.contentDocument!;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('h2.chapter, h3.scene')).toHaveLength(3),
    );
    const tops = new Map([
      ['1. Arrival', -400],
      ['1. Dusk', -300],
      ['2. Night', -100],
    ]);
    document.querySelectorAll('h2.chapter, h3.scene').forEach((node) => {
      node.getBoundingClientRect = () =>
        ({ top: tops.get(node.textContent ?? '') ?? 9999 }) as DOMRect;
    });
    const inner = frame.contentWindow as unknown as {
      Event: typeof Event;
      dispatchEvent: (event: Event) => boolean;
    };
    // One debounced autosave lands first: afterwards the page is known to be persistent.
    inner.dispatchEvent(new inner.Event('scroll'));
    await vi.waitFor(() =>
      expect(
        (written[written.length - 1] as { id: string }[] | undefined)?.find(
          (save) => save.id === 'auto',
        ),
      ).toBeTruthy(),
    );

    const resume = document.getElementById('act-resume')!;
    expect(resume.hidden).toBe(true);
    document.getElementById('act-bookmark')!.click();
    expect(resume.hidden).toBe(false);
  });

  it('keeps the offered place when a fresh visit leaves from the top untouched', async () => {
    const html = decode(compileStoryReader(linearInput(), READER_OPTIONS).bytes);
    const stored = [
      {
        id: 'auto',
        kind: 'auto',
        name: 'Autosave',
        at: '2026-09-28T10:00:00.000Z',
        scene: '',
        count: 0,
        steps: [],
        place: 0.9,
        anchor: 'scene-s2',
      },
    ];
    const { frame, written } = embed(html, stored);
    const document = frame.contentDocument!;
    const resume = document.getElementById('act-resume')!;
    await vi.waitFor(() => expect(resume.hidden).toBe(false));

    // Still at the top, nothing passed: leaving must not overwrite the offered place.
    document.querySelectorAll('h2.chapter, h3.scene').forEach((node) => {
      node.getBoundingClientRect = () => ({ top: 9999 }) as DOMRect;
    });
    const inner = frame.contentWindow as unknown as {
      Event: typeof Event;
      dispatchEvent: (event: Event) => boolean;
    };
    inner.dispatchEvent(new inner.Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(written).toHaveLength(0);
  });

  it('reveals scene text over time at the saved speed, and a tap completes it', async () => {
    const html = decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes);
    const stored = [{ id: 'prefs', kind: 'prefs', theme: '', size: 100, speed: 'slow' }];
    const { frame, host } = embed(html, stored);
    const document = frame.contentDocument!;
    // The primary choice renders before the saves answer arrives; the inline --scale is only
    // written once the saved preferences have been read, which is also what sets the speed.
    await vi.waitFor(() => {
      expect(document.querySelector('#view .choice.primary')).not.toBeNull();
      expect(document.documentElement.style.getPropertyValue('--scale')).toBe('1');
    });

    document.querySelector<HTMLButtonElement>('#view .choice.primary')!.click();
    expect(document.querySelector('.scene-name')!.textContent).toBe('Hall');
    // Still revealing: no choices yet, and only part of the text is painted.
    expect(document.querySelectorAll('#view .choice')).toHaveLength(0);
    const text = document.querySelector('#view .text')!;
    expect(text.textContent?.length ?? 0).toBeLessThan('You stand in the hall.'.length);

    text.dispatchEvent(new host.window.Event('click', { bubbles: true }));
    expect(text.textContent).toContain('You stand in the hall.');
    expect(document.querySelectorAll('#view .choice').length).toBeGreaterThan(0);
  });

  it("wears the site's colors while its own theme is auto, and only real colors", async () => {
    const html = decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes);
    const { host, frame } = embed(html, []);
    await vi.waitFor(() =>
      expect(frame.contentDocument!.getElementById('act-look')).not.toBeNull(),
    );
    const inner = frame.contentWindow as unknown as {
      MessageEvent: typeof MessageEvent;
      dispatchEvent: (event: Event) => boolean;
    };
    const send = (palette: unknown) =>
      inner.dispatchEvent(
        new inner.MessageEvent('message', {
          data: { keresReader: 1, type: 'host', palette },
          source: host.window as unknown as MessageEventSource,
        }),
      );
    const root = frame.contentDocument!.documentElement;
    const palette = {
      bg: '#0e0d13',
      fg: '#f2f0f7',
      muted: '#a5a1b4',
      accent: '#bb86fc',
      line: '#262435',
      card: 'rgb(23, 22, 31)',
    };

    send(palette);
    expect(root.style.getPropertyValue('--bg')).toBe('#0e0d13');
    expect(root.style.getPropertyValue('--accent')).toBe('#bb86fc');
    expect(root.style.getPropertyValue('--card')).toBe('rgb(23, 22, 31)');

    // Anything that is not a plain color refuses the whole palette: nothing is injected into the style.
    send({ ...palette, bg: 'red; background: url(//evil)' });
    expect(root.style.getPropertyValue('--bg')).toBe('');
    expect(root.style.getPropertyValue('--accent')).toBe('');

    // A theme the reader picked itself wins over the site's.
    send(palette);
    frame.contentDocument!.getElementById('act-look')!.click();
    const dark = [...frame.contentDocument!.querySelectorAll<HTMLButtonElement>('.pill')].find(
      (button) => button.textContent === 'Dark',
    );
    dark?.click();
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.style.getPropertyValue('--bg')).toBe('');
  });

  it('lists, writes, loads and deletes manual saves', async () => {
    const html = decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes);
    const { frame, written } = embed(html, []);
    const document = frame.contentDocument!;
    await vi.waitFor(() => {
      expect(document.querySelector('#view .choice.primary')).not.toBeNull();
      expect(document.documentElement.style.getPropertyValue('--scale')).not.toBe('');
    });

    document.querySelector<HTMLButtonElement>('#view .choice.primary')!.click();
    [...document.querySelectorAll<HTMLButtonElement>('#view .choice')]
      .find((button) => button.textContent === 'Fetch the key')!
      .click();
    document.querySelector<HTMLButtonElement>('#act-saves')!.click();
    (document.querySelector('#sheet-body input.name') as HTMLInputElement).value =
      'Before the vault';
    document.querySelector<HTMLButtonElement>('#sheet-body .pill.on')!.click();

    await vi.waitFor(() =>
      expect(
        (written[written.length - 1] as { kind: string; name: string }[] | undefined)?.filter(
          (save) => save.kind === 'manual',
        ),
      ).toEqual([expect.objectContaining({ name: 'Before the vault' })]),
    );
    const list = written[written.length - 1] as { kind: string; name: string }[];
    expect(list.filter((save) => save.kind === 'manual').map((save) => save.name)).toEqual([
      'Before the vault',
    ]);
    // Both the autosave and the manual one are listed; the manual can be deleted.
    expect(document.querySelectorAll('#sheet-body .save')).toHaveLength(2);
    const remove = [...document.querySelectorAll<HTMLButtonElement>('#sheet-body .pill')].find(
      (button) => button.textContent === 'Delete',
    )!;
    remove.click();
    expect(document.querySelectorAll('#sheet-body .save')).toHaveLength(1);
    await vi.waitFor(() =>
      expect(written[written.length - 1] as { kind: string }[] | undefined).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'manual' })]),
      ),
    );
    const afterDelete = written[written.length - 1] as { kind: string }[];
    expect(afterDelete.some((save) => save.kind === 'manual')).toBe(false);
  });

  it('says progress is not kept when nothing answers', async () => {
    const { document, click } = open(decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes));
    click('#act-saves');
    // The page asks its embedder for saves and gives up after 1.5s; only then does it say so.
    await vi.waitFor(
      () =>
        expect(document.querySelector('#sheet-body .note')?.textContent).toContain(
          'not being kept',
        ),
      { timeout: 3000 },
    );
  });
});

describe('the reader stylesheet', () => {
  it('styles the scene heading of a linear reader only: the branching scene page is an article of the same class', () => {
    const html = decode(compileStoryReader(keyStory(), READER_OPTIONS).bytes);

    expect(html).toContain('h3.scene, .scene-name {');
    expect(html).not.toMatch(/^\.scene, /m);
  });
});

describe('a comic reader', () => {
  const picture = (id: string) => ({
    id,
    mediaId: 'a',
    fit: 'contain' as const,
    text: `Script of ${id}`,
  });
  const comic = (): CompileStoryReaderInput => ({
    storyTitle: 'The Roof',
    storyType: 'linear',
    chapters: [{ id: 'ch', name: 'Issue one', index: 1, type: 'chapter' }],
    scenes: [
      scene('s1', 'Opening', 1, '', {
        chapterId: 'ch',
        pages: [picture('p1'), picture('p2'), picture('p3'), picture('p4')],
      }),
    ],
    choices: [],
    media: { a: solidPng(30, 45) },
  });
  const read = (pageLayout: 'sheet' | 'spreads' | 'flow') =>
    open(
      decode(
        compileStoryReader(comic(), { ...READER_OPTIONS, includeSceneNames: false, pageLayout })
          .bytes,
      ),
    );
  const shown = (document: Document) =>
    [...document.querySelectorAll('#view > *')]
      .filter((node) => !(node as HTMLElement).hidden && node.tagName !== 'NAV')
      .map((node) => node.className || node.tagName.toLowerCase());
  const key = (window: Window, name: string) =>
    window.document.dispatchEvent(
      new (window as never as typeof globalThis).KeyboardEvent('keydown', { key: name }),
    );

  it('is read a page at a time with the buttons of a book, the first page showing', () => {
    const { document, click } = read('sheet');

    expect(document.getElementById('counter')!.textContent).toBe('1 / 4');
    expect(shown(document)).toContain('page sheet');
    expect(document.querySelectorAll('#view > figure.page:not([hidden])')).toHaveLength(1);
    expect((document.getElementById('act-prev') as HTMLButtonElement).disabled).toBe(true);

    click('#act-next');
    expect(document.getElementById('counter')!.textContent).toBe('2 / 4');
    expect(
      document.querySelector('#view > figure.page:not([hidden]) figcaption')!.textContent,
    ).toBe('Page 2');
    expect((document.getElementById('act-prev') as HTMLButtonElement).disabled).toBe(false);
  });

  it('turns with the arrow keys and stops at the ends', () => {
    const { dom } = read('sheet');
    const counter = () => dom.window.document.getElementById('counter')!.textContent;

    key(dom.window as never, 'ArrowRight');
    key(dom.window as never, 'ArrowRight');
    expect(counter()).toBe('3 / 4');
    key(dom.window as never, 'End');
    expect(counter()).toBe('4 / 4');
    key(dom.window as never, 'ArrowRight');
    expect(counter()).toBe('4 / 4');
    key(dom.window as never, 'Home');
    key(dom.window as never, 'ArrowLeft');
    expect(counter()).toBe('1 / 4');
  });

  it('shows an opening at a time in spreads: the first page alone on the right, then pairs', () => {
    const { document, click } = read('spreads');

    expect(document.getElementById('counter')!.textContent).toBe('1 / 3');
    expect(
      document.querySelectorAll('#view > section.spread:not([hidden]) figure.page'),
    ).toHaveLength(1);
    click('#act-next');
    expect(
      document.querySelectorAll('#view > section.spread:not([hidden]) figure.page'),
    ).toHaveLength(2);
    expect(document.querySelector('#view > section.spread:not([hidden])')!.textContent).toContain(
      'Page 2',
    );
    expect(document.querySelector('#view > section.spread:not([hidden])')!.textContent).toContain(
      'Page 3',
    );
  });

  it('puts the script of a planning sheet away and back at a button', () => {
    const { document, click } = read('sheet');
    const view = document.getElementById('view')!;

    expect(view.classList.contains('hide-script')).toBe(false);
    click('#act-script');
    expect(view.classList.contains('hide-script')).toBe(true);
    click('#act-script');
    expect(view.classList.contains('hide-script')).toBe(false);
  });

  it('offers no script button for spreads, which carry none', () => {
    const { document } = read('spreads');

    expect((document.getElementById('act-script') as HTMLButtonElement).hidden).toBe(true);
  });

  it('jumps from the contents to the page its heading sits with', () => {
    const { document, click } = read('sheet');
    click('#act-next');
    click('#act-next');
    expect(document.getElementById('counter')!.textContent).toBe('3 / 4');

    click('#act-contents');
    click('.sheet-box .contents button');

    expect(document.getElementById('counter')!.textContent).toBe('1 / 4');
  });

  it('stays the scrolling document it was when the pages are a flow', () => {
    const { document } = read('flow');

    expect(document.getElementById('act-next')).toBeNull();
    expect(document.getElementById('progress')).not.toBeNull();
    expect(document.querySelectorAll('#view [hidden]')).toHaveLength(0);
  });
});
