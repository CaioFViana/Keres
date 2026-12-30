import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The anti-drift contract between the two shells. The client speaks one bridge API
 * (`window.keresMedia`/`keresAuth`/`keresNotify`) whichever shell hosts it, but the API is
 * written twice: the Electron preload (`src/preload.ts`, `media:write`-style channels) and the
 * Tauri initialization script (`BRIDGE_JS` in the nymph's `lib.rs`, `media_write`-style
 * commands). Nothing type-checks across that boundary, so a method added on one side and
 * forgotten on the other only fails at runtime, in one shell. This test reads both sources
 * and refuses divergence: same bridge methods, same Tauri commands behind them, same window
 * geometry. The navigation policy is covered behaviourally on both sides (`security.test.ts`
 * here, the `is_in_app_navigation` unit tests in `lib.rs`) - its app origin legitimately
 * differs per platform (`app://app` vs the `tauri:` asset scheme).
 */
const DESKTOP_SRC = path.resolve(__dirname, '../src');
const NYMPH_LIB = path.resolve(__dirname, '../../desktop-nymph/src-tauri/src/lib.rs');

const preload = fs.readFileSync(path.join(DESKTOP_SRC, 'preload.ts'), 'utf8');
const windowTs = fs.readFileSync(path.join(DESKTOP_SRC, 'window.ts'), 'utf8');
const nymphLib = fs.readFileSync(NYMPH_LIB, 'utf8');

function bridgeBlock(source: string, startPattern: RegExp): string {
  const match = startPattern.exec(source);
  if (!match) throw new Error(`bridge block not found: ${startPattern}`);
  return match[1]!;
}

function methodNames(block: string): string[] {
  return [...block.matchAll(/^\s+(\w+):/gm)].map((match) => match[1]!).sort();
}

describe('the bridge both shells expose', () => {
  it.each(['keresMedia', 'keresAuth', 'keresNotify'])('exposes the same %s methods', (ns) => {
    const electron = methodNames(
      bridgeBlock(preload, new RegExp(`exposeInMainWorld\\('${ns}', \\{([\\s\\S]*?)\\n\\}\\);`)),
    );
    const tauri = methodNames(
      bridgeBlock(nymphLib, new RegExp(`window\\.${ns} = \\{([\\s\\S]*?)\\n  \\};`)),
    );
    expect(tauri).toEqual(electron);
    expect(electron.length).toBeGreaterThan(0);
  });

  it('backs every bridge method with a registered Tauri command', () => {
    const invoked = [
      ...bridgeBlock(nymphLib, /const BRIDGE_JS: &str = r#"([\s\S]*?)"#;/).matchAll(
        /invoke\('([\w_]+)'/g,
      ),
    ]
      .map((match) => match[1]!)
      .sort();
    const registered = [
      ...bridgeBlock(nymphLib, /generate_handler!\[([\s\S]*?)\]/).matchAll(/::(\w+)/g),
    ]
      .map((match) => match[1]!)
      .sort();
    expect(registered).toEqual(invoked);
  });
});

describe('window geometry', () => {
  it('sizes the window the same on both shells', () => {
    const minWidth = Number(/const MIN_WINDOW_WIDTH = (\d+);/.exec(windowTs)![1]);
    const minHeight = Number(/const MIN_WINDOW_HEIGHT = (\d+);/.exec(windowTs)![1]);
    const width = Number(/width: (\d+),/.exec(windowTs)![1]);
    const height = Number(/height: (\d+),/.exec(windowTs)![1]);

    const [initialW, initialH] = /inner_size\(([0-9.]+), ([0-9.]+)\)/
      .exec(nymphLib)!
      .slice(1)
      .map(Number);
    const [minW, minH] = /min_inner_size\(([0-9.]+), ([0-9.]+)\)/
      .exec(nymphLib)!
      .slice(1)
      .map(Number);

    expect([minW, minH]).toEqual([minWidth, minHeight]);
    expect([initialW, initialH]).toEqual([width, height]);
  });
});
