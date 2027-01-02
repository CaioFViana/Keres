(() => {
  // Before the app document commits, an early eval runs against about:blank. Leave that
  // document untouched so the Rust poll re-injects into the real page instead of recording a
  // bogus result for the wrong origin.
  if (location.protocol === 'about:' || location.protocol === 'data:') return;
  if (window.__probeStarted) return;
  window.__probeStarted = true;
  window.__probeDone = false;
  window.__probeResult = null;
  window.__probeProgress = [];
  const progress = (step) => window.__probeProgress.push(step);
  const messageOf = (error) => String(error && error.message ? error.message : error);
  const withTimeout = (promise, ms, label) =>
    Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms),
      ),
    ]);
  (async () => {
    const out = {
      userAgent: navigator.userAgent,
      href: location.href,
      origin: location.origin,
      crossOriginIsolated: window.crossOriginIsolated,
      sharedArrayBufferType: typeof SharedArrayBuffer,
      persisted: null,
      persistResult: null,
    };
    try {
      progress('storage');
      out.persisted = await withTimeout(navigator.storage.persisted(), 5000, 'storage.persisted');
      out.persistResult = await withTimeout(navigator.storage.persist(), 5000, 'storage.persist');
      const est = await withTimeout(navigator.storage.estimate(), 5000, 'storage.estimate');
      out.estimate = { usage: est.usage ?? null, quota: est.quota ?? null };
    } catch (e) {
      out.storageError = messageOf(e);
    }
    try {
      progress('wasm');
      await withTimeout(
        WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])),
        5000,
        'WebAssembly.compile',
      );
      out.wasmCompile = 'ok';
    } catch (e) {
      out.wasmCompile = messageOf(e);
    }
    progress('page');
    out.page = {
      title: document.title,
      readyState: document.readyState,
      rootChildren: document.getElementById('root')?.childElementCount ?? null,
      bodyTextStart: document.body?.innerText?.slice(0, 200) ?? null,
      resources: performance
        .getEntriesByType('resource')
        .map((r) => r.name.split('/').pop())
        .slice(0, 20),
      stylesheets: [...document.styleSheets].map((sheet) => {
        try {
          return { href: sheet.href, rules: sheet.cssRules?.length ?? null };
        } catch (e) {
          return { href: sheet.href, error: messageOf(e) };
        }
      }),
      fonts:
        typeof document.fonts?.check === 'function'
          ? [...document.fonts].map((f) => `${f.family}:${f.status}`)
          : null,
      adoptedSheets: document.adoptedStyleSheets?.length ?? null,
      rnStyleElement: (() => {
        const el = document.getElementById('react-native-stylesheet');
        return el
          ? {
              textLength: el.textContent?.length ?? null,
              rules: el.sheet?.cssRules?.length ?? null,
            }
          : null;
      })(),
      headChildren: [...document.head.children].map((c) => c.tagName + (c.id ? '#' + c.id : '')),
      manualStyle: (() => {
        const result = {};
        const s = document.createElement('style');
        s.textContent = 'body{--probe-manual:1}';
        document.head.appendChild(s);
        result.withText = {
          rules: s.sheet?.cssRules?.length ?? null,
          textLength: s.textContent.length,
        };
        const s2 = document.createElement('style');
        document.head.appendChild(s2);
        try {
          s2.sheet.insertRule('body{color:red}', 0);
          result.insertRule = { ok: true, rules: s2.sheet.cssRules.length };
        } catch (e) {
          result.insertRule = { ok: false, error: messageOf(e) };
        }
        const rn = document.getElementById('react-native-stylesheet');
        result.rnSheetNull = rn ? rn.sheet === null : 'no-element';
        result.sheetCount = document.styleSheets.length;
        return result;
      })(),
      probeErrors: window.__probeErrors ?? null,
      rootChildDisplay: (() => {
        const el = document.getElementById('root')?.firstElementChild;
        if (!el) return null;
        const cs = getComputedStyle(el);
        return {
          display: cs.display,
          flexDirection: cs.flexDirection,
          width: cs.width,
          height: cs.height,
        };
      })(),
    };
    try {
      progress('bridges');
      out.bridges = {
        keresMedia: typeof window.keresMedia,
        keresAuth: typeof window.keresAuth,
        keresNotify: typeof window.keresNotify,
      };
      out.authStatus = await withTimeout(window.keresAuth.status(), 5000, 'auth_status');
      out.mediaListAll = await withTimeout(
        window.keresMedia.listAllFiles(),
        5000,
        'media_list_all',
      );
    } catch (e) {
      out.bridgeError = messageOf(e);
    }
    try {
      progress('deepRouteFetch');
      const deep = await withTimeout(
        fetch('/characters/01ARZ3NDEKTSV4RRFFQ69G5FAV'),
        5000,
        'deep route fetch',
      );
      out.deepRouteFetch = {
        status: deep.status,
        contentType: deep.headers.get('content-type'),
        coop: deep.headers.get('cross-origin-opener-policy'),
        coep: deep.headers.get('cross-origin-embedder-policy'),
        dip: deep.headers.get('document-isolation-policy'),
        csp: deep.headers.get('content-security-policy'),
      };
    } catch (e) {
      out.deepRouteError = messageOf(e);
    }
    progress('worker');
    try {
      out.worker = await new Promise((resolve) => {
        const code = `
          self.onmessage = async () => {
            const out = {};
            try {
              out.getDirectoryType = typeof navigator.storage?.getDirectory;
              if (out.getDirectoryType !== 'function') { self.postMessage(out); return; }
              const root = await navigator.storage.getDirectory();
              const stateHandle = await root.getFileHandle('spike-state.txt', { create: true });
              out.createSyncAccessHandleType = typeof stateHandle.createSyncAccessHandle;
              const access = await stateHandle.createSyncAccessHandle();
              const size = access.getSize();
              const buf = new Uint8Array(size);
              if (size > 0) access.read(buf, { at: 0 });
              const prevText = new TextDecoder().decode(buf).trim();
              const prev = Number.parseInt(prevText, 10);
              const next = Number.isFinite(prev) ? prev + 1 : 1;
              access.truncate(0);
              access.write(new TextEncoder().encode(String(next)), { at: 0 });
              access.flush();
              access.close();
              out.previousRunCount = Number.isFinite(prev) ? prev : null;
              out.wroteRunCount = next;
              const bigHandle = await root.getFileHandle('spike-big.bin', { create: true });
              const bigAccess = await bigHandle.createSyncAccessHandle();
              const BIG_SIZE = 12 * 1024 * 1024;
              const chunk = new Uint8Array(1024 * 1024).fill(0xab);
              for (let offset = 0; offset < BIG_SIZE; offset += chunk.length) {
                bigAccess.write(chunk, { at: offset });
              }
              bigAccess.flush();
              const first = new Uint8Array(4);
              bigAccess.read(first, { at: 0 });
              const last = new Uint8Array(4);
              bigAccess.read(last, { at: BIG_SIZE - 4 });
              out.bigFile = {
                declaredSize: BIG_SIZE,
                actualSize: bigAccess.getSize(),
                firstBytes: [...first],
                lastBytes: [...last],
              };
              bigAccess.truncate(0);
              bigAccess.flush();
              bigAccess.close();
            } catch (e) {
              out.error = String(e && e.message ? e.message : e);
            }
            self.postMessage(out);
          };
        `;
        const worker = new Worker(
          URL.createObjectURL(new Blob([code], { type: 'text/javascript' })),
        );
        const timer = setTimeout(() => resolve({ timeout: true }), 20000);
        worker.onmessage = (event) => {
          clearTimeout(timer);
          resolve(event.data);
        };
        worker.onerror = (event) => {
          clearTimeout(timer);
          resolve({ error: String(event.message || 'worker error') });
        };
        worker.postMessage('start');
      });
    } catch (e) {
      out.worker = { error: messageOf(e) };
    }
    progress('done');
    window.__probeResult = out;
    window.__probeDone = true;
  })().catch((e) => {
    window.__probeResult = {
      probeError: messageOf(e),
      probeProgress: window.__probeProgress,
      probeErrors: window.__probeErrors ?? null,
    };
    window.__probeDone = true;
  });
})();
