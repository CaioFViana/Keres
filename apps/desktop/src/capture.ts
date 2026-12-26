import { app, type BrowserWindow } from 'electron';
import * as fs from 'fs/promises';
import * as path from 'path';
import { logger } from './logger';
import { SCHEME } from './shellConfig';

export interface CaptureShot {
  name: string;
  query: string;
  width: number;
  height: number;
  /** Extra wait after loading, for graphs that draw themselves in two passes. */
  settleMs?: number;
  /**
   * Accessibility label of a control to press before the photo - the graphs open in the top-left
   * corner and only fit whole after "fit to screen".
   */
  press?: string;
  /** Wait after the click, for animations longer than the default. */
  pressWaitMs?: number;
}

export interface CapturePlan {
  outputDirectory: string;
  shots: CaptureShot[];
}

/**
 * One image per plan item: resize the window, open the showcase URL, wait for the screen to
 * settle and write the PNG.
 *
 * Each photo reloads the page from scratch instead of navigating inside the app: it is slower and
 * it is deliberate - that way a screen never shows a remnant of the previous one (an open drawer,
 * a scroll halfway down, a modal closing).
 */
export async function captureScreens(win: BrowserWindow, planPath: string): Promise<void> {
  try {
    const plan: CapturePlan = JSON.parse(await fs.readFile(planPath, 'utf8'));
    await fs.mkdir(plan.outputDirectory, { recursive: true });

    for (const shot of plan.shots) {
      win.setContentSize(shot.width, shot.height);
      // A moment for the compositor to catch up with the new size before loading the page.
      await new Promise((resolve) => setTimeout(resolve, 250));
      await win.loadURL(`${SCHEME}://app/?${shot.query}`);
      await waitForShowcase(win);
      // Settling: the data is ready, but the screen is still mounting and the graphs draw themselves in
      // two passes (measure, then draw).
      await new Promise((resolve) => setTimeout(resolve, shot.settleMs ?? 1800));
      if (shot.press) await pressControl(win, shot.press, shot.pressWaitMs ?? 900);
      const image = await capturePageWithRetry(win);
      if (process.env.KERES_CAPTURE_DEBUG) {
        const text = await win.webContents.executeJavaScript(
          '(document.body?.innerText ?? "").slice(0, 200)',
        );
        logger.info(`[capture][debug] ${shot.name}: ${JSON.stringify(text)}`);
      }
      const target = path.join(plan.outputDirectory, `${shot.name}.png`);
      // `capturePage()` returns physical pixels, which changes with the operating system's display
      // scaling. The showcase is a fixed CSS viewport, so normalize the file to that viewport too:
      // otherwise the page declares 1440×900 while a 125%-scaled Windows capture writes 1803×1128.
      const normalized = image.resize({ width: shot.width, height: shot.height, quality: 'best' });
      await fs.writeFile(target, normalized.toPNG());
      logger.info(`[capture] ${shot.name}.png  ${shot.width}x${shot.height}`);
    }
    app.exit(0);
  } catch (error) {
    logger.error('[capture] failed:', error);
    app.exit(1);
  }
}

/**
 * Mirrors the renderer's console into the terminal, with `KERES_CAPTURE_DEBUG=1`.
 *
 * The capture window has no DevTools within reach, and a screen that fails to come up disappears
 * silently - that is how the `initialRouteName` pointing at a nonexistent route showed up.
 */
export function attachRendererLog(win: BrowserWindow): void {
  win.webContents.on('console-message', (event) => logger.info('[renderer]', event.message));
  win.webContents.on('render-process-gone', (_event, details) =>
    logger.info('[renderer] died:', JSON.stringify(details)),
  );
}

/**
 * Presses a control on the screen by its accessibility label.
 *
 * It uses `sendInputEvent`, which delivers a **trusted** click to the renderer - React Native Web
 * ignores synthetic events dispatched from inside the page, so it is this or nothing. It is also
 * the only point of the capture that simulates a person using the app.
 */
export async function pressControl(
  win: BrowserWindow,
  label: string,
  waitMs: number,
): Promise<void> {
  const point = await win.webContents.executeJavaScript(`
    (() => {
      const label = ${JSON.stringify(label)};
      const isVisible = (node) => {
        const r = node.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const style = window.getComputedStyle(node);
        return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0;
      };
      // Accessibility label first; then visible text, which is how a list item (a character, a scene)
      // is found without inventing identifiers just for the photo. Skip opacity-0 measurement
      // clones that GenericListItem keeps in the DOM for expand animation.
      const target =
        Array.from(document.querySelectorAll('[aria-label="' + label + '"]')).find(isVisible) ??
        Array.from(document.querySelectorAll('div,span,a,button')).find(
          (node) => node.textContent?.trim() === label && isVisible(node),
        );
      if (!target) return null;
      const r = target.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()
  `);
  if (!point) {
    logger.warn(`[capture] control "${label}" not found; continuing without activating.`);
    return;
  }
  win.webContents.sendInputEvent({
    type: 'mouseDown',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1,
  });
  win.webContents.sendInputEvent({
    type: 'mouseUp',
    x: point.x,
    y: point.y,
    button: 'left',
    clickCount: 1,
  });
  await new Promise((resolve) => setTimeout(resolve, waitMs));
}

/**
 * The Windows compositor refuses the capture every now and then right after the window changes
 * size or content (`UnknownVizError`), and the error is transient: trying again a moment later
 * works. Without this, a whole run dies because of a single photo.
 */
export async function capturePageWithRetry(win: BrowserWindow): Promise<Electron.NativeImage> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await waitForFrame(win);
      const image = await win.webContents.capturePage();
      if (image.isEmpty()) {
        lastError = new Error('imagem vazia');
      } else if (!isFullyPainted(image)) {
        // It happens that the compositor hands over a frame with layers not yet rasterised: the photo
        // comes out with the side drawer black, or with the graph's lines missing their labels. None of
        // that is an "empty" image, so only by looking at the content can it be refused.
        lastError = new Error('quadro pintado pela metade');
      } else {
        return image;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  throw lastError;
}

/** Espera o renderizador entregar um quadro; dois `requestAnimationFrame` bastam. */
async function waitForFrame(win: BrowserWindow): Promise<void> {
  await win.webContents.executeJavaScript(
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );
}

/**
 * The left band is the app's drawer: a written menu, the selected item highlighted, a border.
 * When it comes out as a rectangle of a single colour, the frame arrived before the painting -
 * and it is the same frame in which the graph's labels are missing next to it.
 */
export function isFullyPainted(image: Electron.NativeImage): boolean {
  const { width, height } = image.getSize();
  const drawer = image.crop({ x: 0, y: 0, width: Math.min(240, width), height });
  const pixels = drawer.toBitmap();
  const first = pixels.readUInt32LE(0);
  for (let offset = 4; offset + 4 <= pixels.length; offset += 4 * 37) {
    if (pixels.readUInt32LE(offset) !== first) return true;
  }
  return false;
}

/**
 * Waits for the requested screen to be up.
 *
 * The app announces it on its own (`data-keres-showcase="ready"`, see `prepareShowcase.ts`) once
 * the database is up, the migrations have run and the example story is installed. Guessing from
 * the page's text, as this function used to do, produced photos of the loading screen.
 */
export async function waitForShowcase(win: BrowserWindow): Promise<void> {
  await win.webContents.executeJavaScript(`
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 90000;
      const poll = () => {
        // Two conditions: the data ready (the app's flag) and the screen already painted. The flag alone
        // still caught the loading screen, because mounting the whole drawer takes its time after the
        // data arrives.
        const dadosProntos = document.documentElement.dataset.keresShowcase === 'ready';
        const texto = (document.body?.innerText ?? '').trim();
        const pintou = texto.length > 60 && !/^(Loading|Carregando)/i.test(texto);
        if (dadosProntos && pintou) return resolve(true);
        if (Date.now() >= deadline) {
          return reject(new Error('Tempo esgotado esperando a vitrine: ' + texto.slice(0, 160)));
        }
        setTimeout(poll, 100);
      };
      poll();
    });
  `);
}
