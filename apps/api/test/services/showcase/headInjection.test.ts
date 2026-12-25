import { describe, expect, it } from 'vitest';
import { injectHead } from '@/services/showcase/headInjection';

const SHELL = [
  '<!doctype html><html lang="en"><head>',
  '<meta charset="UTF-8" />',
  '<meta name="description" content="Generic description." />',
  '<meta property="og:title" content="Keres" />',
  '<title>Keres Showcase</title>',
  '</head><body><div id="root"></div></body></html>',
].join('\n');

describe('injectHead', () => {
  it('replaces the title and description and drops the static og block', () => {
    const out = injectHead(SHELL, {
      title: 'Cinderella',
      description: 'A story by ana',
      type: 'article',
      url: 'https://example.test/showcase/story/abc',
      imageUrl: 'https://example.test/showcase/og/story/abc.png?v=1',
      cacheToken: 'tok',
    });

    expect(out).toContain('<title>Cinderella</title>');
    expect(out).toContain('<meta name="description" content="A story by ana" />');
    expect(out).not.toContain('Generic description.');
    expect(out).not.toContain('content="Keres"');
    expect(out).toContain('<meta property="og:title" content="Cinderella" />');
    expect(out).toContain('<meta property="og:type" content="article" />');
    expect(out).toContain(
      '<meta property="og:url" content="https://example.test/showcase/story/abc" />',
    );
    expect(out).toContain(
      '<meta property="og:image" content="https://example.test/showcase/og/story/abc.png?v=1" />',
    );
    expect(out).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it('escapes markup in titles and descriptions', () => {
    const out = injectHead(SHELL, {
      title: 'A <B> & "C"',
      description: "It's <fine>",
      url: 'https://example.test/showcase/story/abc',
      cacheToken: 'tok',
    });

    expect(out).toContain('<title>A &lt;B&gt; &amp; &quot;C&quot;</title>');
    expect(out).toContain('content="It&apos;s &lt;fine&gt;"');
    expect(out).not.toContain('A <B>');
  });

  it('adds a canonical link when one is given (the reader pointing at its story)', () => {
    const out = injectHead(SHELL, {
      url: 'https://example.test/showcase/story/abc/read/pub1',
      canonicalUrl: 'https://example.test/showcase/story/abc',
      cacheToken: 'tok',
    });

    expect(out).toContain(
      '<link rel="canonical" href="https://example.test/showcase/story/abc" />',
    );
    // No title given: the shell's own title stays.
    expect(out).toContain('<title>Keres Showcase</title>');
  });

  it('inserts a description meta when the shell has none', () => {
    const bare = '<html><head><title>X</title></head><body></body></html>';
    const out = injectHead(bare, {
      description: 'Only this',
      url: 'https://example.test/',
      cacheToken: 'tok',
    });

    expect(out).toContain('<meta name="description" content="Only this" />');
  });
});
