/** The branching reader: a scene at a time, its choices, a trail, an inventory and saves. */
export const READER_BRANCHING_SOURCE = `
(function () {
  var D = JSON.parse(document.getElementById('story-data').textContent);
  var L = D.labels;
  var E = KeresEngine;
  var view = document.getElementById('view');
  var steps = [];
  var snaps = [];
  var saves = [];
  var persistent = false;
  var loaded = false;
  var revealSeq = 0;
  var revealTimer = 0;

  // Text-speed timing, mirroring textReveal in the shared package: base
  // wait per character plus beats after punctuation and paragraph turns.
  var SPEED_TIMING = {
    fast: { perChar: 6, comma: 60, sentence: 180, paragraph: 350 },
    normal: { perChar: 14, comma: 120, sentence: 350, paragraph: 600 },
    slow: { perChar: 28, comma: 220, sentence: 600, paragraph: 1000 }
  };
  function revealDelayAfter(full, index, timing) {
    var ch = full[index];
    var delay = timing.perChar;
    if (ch === ',' || ch === ';' || ch === ':') delay += timing.comma;
    else if (ch === '.' || ch === '!' || ch === '?') delay += timing.sentence;
    if (ch === '\\n') {
      delay += index > 0 && full[index - 1] === '\\n'
        ? timing.paragraph
        : Math.round(timing.paragraph / 3);
    }
    return delay;
  }
  function visibleAt(full, elapsed, timing) {
    var used = timing.perChar;
    for (var i = 0; i < full.length; i += 1) {
      if (used > elapsed) return i;
      used += revealDelayAfter(full, i, timing);
    }
    return full.length;
  }

  function sceneOf(id) { return D.scenes[id]; }
  // A scene is told by its name or, where names are left out, by its number in the gamebook - the
  // same one the manuscript prints - never by its place along the way, which says nothing of which scene it is.
  function sceneLabel(id) {
    var scene = sceneOf(id);
    if (!scene) return '';
    return scene.name ? scene.name : L.scene + ' ' + scene.number;
  }
  function current() { return steps[steps.length - 1]; }
  function currentState() { return snaps[snaps.length - 1]; }

  function replay(list) {
    var out = [];
    var state = E.emptyState();
    for (var i = 0; i < list.length; i += 1) {
      var step = list[i];
      var scene = step && sceneOf(step.s);
      if (!scene) return null;
      if (i > 0 && step.c) state = E.applyEffects(state, D.choiceEffects[step.c] || []);
      state = E.enterScene(state, step.s, scene.effects || []);
      out.push(state);
    }
    return out;
  }

  function persist() {
    if (persistent) readerBridge.write(writePrefs(saves));
  }
  function autosave() {
    if (!steps.length) return;
    var entry = {
      id: 'auto', kind: 'auto', name: L.autosave, at: new Date().toISOString(),
      scene: sceneLabel(current().s), count: steps.length, steps: steps.slice()
    };
    saves = saves.filter(function (save) { return save.id !== 'auto' || save.kind === 'prefs'; }).concat([entry]);
    persist();
  }
  function autosaveEntry() {
    for (var i = 0; i < saves.length; i += 1) if (saves[i].id === 'auto' && saves[i].kind === 'auto') return saves[i];
    return null;
  }

  function begin(sceneId) {
    var scene = sceneOf(sceneId);
    if (!scene) return;
    steps = [{ s: sceneId, c: null }];
    snaps = [E.enterScene(E.emptyState(), sceneId, scene.effects || [])];
    autosave();
    render();
  }
  function restore(list) {
    var rebuilt = replay(list);
    if (!rebuilt || !rebuilt.length) return false;
    steps = list.slice();
    snaps = rebuilt;
    render();
    return true;
  }
  function choose(choice) {
    var target = choice.to && sceneOf(choice.to);
    if (!target) return;
    var state = E.applyEffects(currentState(), D.choiceEffects[choice.i] || []);
    state = E.enterScene(state, choice.to, target.effects || []);
    steps.push({ s: choice.to, c: choice.i });
    snaps.push(state);
    autosave();
    render();
    window.scrollTo(0, 0);
  }
  function back() {
    if (steps.length < 2) return;
    steps.pop();
    snaps.pop();
    autosave();
    render();
  }
  function restart() {
    steps = [];
    snaps = [];
    render();
  }

  function startButtons(parent) {
    var options = D.start.options;
    if (D.start.prompt) parent.appendChild(el('p', 'prompt', D.start.prompt));
    options.forEach(function (option, index) {
      var label = D.start.prompt ? option.text : L.newGame;
      var button = el('button', 'choice primary', label);
      button.addEventListener('click', function () { begin(option.to); });
      parent.appendChild(button);
    });
  }

  function renderStart() {
    revealSeq += 1;
    view.innerHTML = '';
    var box = el('div', 'start');
    box.appendChild(el('h1', 'story-title', D.title));
    if (D.author) box.appendChild(el('p', 'byline', D.author));
    var auto = autosaveEntry();
    if (auto) {
      var again = el('button', 'choice primary', L.continueLabel + ' — ' + auto.scene);
      again.addEventListener('click', function () { if (!restore(auto.steps)) begin(D.start.options[0].to); });
      box.appendChild(again);
    }
    if (D.start.prompt) {
      startButtons(box);
    } else if (D.start.options.length) {
      var fresh = el('button', 'choice' + (auto ? '' : ' primary'), L.newGame);
      fresh.addEventListener('click', function () { begin(D.start.options[0].to); });
      box.appendChild(fresh);
    } else {
      box.appendChild(el('p', 'note', L.empty));
    }
    var open = el('button', 'choice', L.saves);
    open.addEventListener('click', savesSheet);
    box.appendChild(open);
    view.appendChild(box);
    syncBar();
  }

  function renderPlay() {
    var step = current();
    var scene = sceneOf(step.s);
    var state = currentState();
    view.innerHTML = '';
    var page = el('article', 'scene');
    if (scene.name) page.appendChild(el('h2', 'scene-name', scene.name));
    var text = el('div', 'text');
    text.innerHTML = scene.html;
    page.appendChild(text);
    var finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      if (scene.choices.length) {
        var list = el('div', 'choices');
        scene.choices.forEach(function (choice) {
          var open = choice.to && sceneOf(choice.to) && E.isAvailable(D.choiceRules[choice.i] || [], state);
          var button = el('button', 'choice' + (open ? '' : ' closed'), choice.text);
          if (!open) button.disabled = true;
          else button.addEventListener('click', function () { choose(choice); });
          list.appendChild(button);
        });
        page.appendChild(list);
      } else {
        var end = el('div', 'the-end');
        end.appendChild(el('p', 'end-mark', L.theEnd));
        var again = el('button', 'choice', L.newGame);
        again.addEventListener('click', restart);
        end.appendChild(again);
        var load = el('button', 'choice', L.saves);
        load.addEventListener('click', savesSheet);
        end.appendChild(load);
        page.appendChild(end);
      }
    }
    var timing = SPEED_TIMING[readerPrefs.speed];
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!timing || reduced) {
      finish();
    } else {
      var seq = ++revealSeq;
      var nodes = [];
      var walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      var node = null;
      while ((node = walker.nextNode())) nodes.push(node);
      var fulls = nodes.map(function (entry) { return entry.nodeValue || ''; });
      var full = fulls.join('\\n');
      nodes.forEach(function (entry) { entry.nodeValue = ''; });
      var started = Date.now();
      function paint(count) {
        var budget = count;
        nodes.forEach(function (entry, index) {
          if (index > 0) budget -= 1;
          var take = Math.max(0, Math.min(budget, fulls[index].length));
          entry.nodeValue = fulls[index].slice(0, take);
          budget -= take;
        });
      }
      function complete() {
        if (seq !== revealSeq || finished) return;
        clearTimeout(revealTimer);
        nodes.forEach(function (entry, index) { entry.nodeValue = fulls[index]; });
        finish();
      }
      text.addEventListener('click', complete);
      (function step() {
        if (seq !== revealSeq || finished) return;
        var count = visibleAt(full, Date.now() - started, timing);
        paint(count);
        if (count >= full.length) complete();
        else revealTimer = setTimeout(step, 30);
      })();
    }
    view.appendChild(page);
    syncBar();
  }

  function render() {
    if (steps.length) renderPlay(); else renderStart();
  }

  var bar = {
    back: document.getElementById('act-back'),
    path: document.getElementById('act-path'),
    bag: document.getElementById('act-bag'),
    saves: document.getElementById('act-saves'),
    look: document.getElementById('act-look'),
    home: document.getElementById('act-home'),
    here: document.getElementById('here')
  };
  function syncBar() {
    var playing = steps.length > 0;
    // Where the reader is: the scene's name, or its number.
    bar.here.textContent = playing ? sceneLabel(current().s) : '';
    bar.back.disabled = steps.length < 2;
    bar.path.disabled = !playing;
    bar.bag.disabled = !playing;
    bar.home.disabled = !playing;
  }

  // The walk read back: every scene passed, in order, with the choice taken to leave it.
  function journeySheet(list) {
    sheet.open(L.journey, function (body) {
      document.getElementById('sheet').firstElementChild.classList.add('wide');
      var page = el('div', 'journey');
      list.forEach(function (step, index) {
        var scene = step && sceneOf(step.s);
        if (!scene) return;
        var part = el('section', 'stop');
        part.appendChild(el('h3', 'stop-name', sceneLabel(step.s)));
        var text = el('div', 'text');
        text.innerHTML = scene.html;
        part.appendChild(text);
        var next = list[index + 1];
        if (next && next.c) {
          scene.choices.forEach(function (choice) {
            if (choice.i === next.c) part.appendChild(el('p', 'taken', choice.text));
          });
        }
        page.appendChild(part);
      });
      body.appendChild(page);
    });
  }
  function pathSheet() {
    sheet.open(L.path, function (body) {
      var read = el('button', 'pill', L.journey);
      read.addEventListener('click', function () { journeySheet(steps.slice()); });
      body.appendChild(read);
      var list = el('ol', 'trail');
      steps.forEach(function (step, index) {
        var item = el('li', index === steps.length - 1 ? 'here' : '', sceneLabel(step.s));
        list.appendChild(item);
      });
      body.appendChild(list);
    });
  }
  function bagSheet() {
    sheet.open(L.inventory, function (body) {
      var names = currentState().inventory.map(function (id) { return D.items[id]; }).filter(Boolean);
      if (!names.length) { body.appendChild(el('p', 'note', L.inventoryEmpty)); return; }
      var list = el('ul', 'bag');
      names.forEach(function (name) { list.appendChild(el('li', '', name)); });
      body.appendChild(list);
    });
  }
  function savesSheet() {
    sheet.open(L.saves, function (body) {
      if (loaded && !persistent) body.appendChild(el('p', 'note', L.notSaving));
      if (steps.length) {
        var form = el('div', 'row');
        var input = el('input', 'name');
        input.type = 'text';
        input.maxLength = 60;
        input.placeholder = L.saveName;
        var save = el('button', 'pill on', L.save);
        save.addEventListener('click', function () {
          var manual = saves.filter(function (entry) { return entry.kind === 'manual'; });
          if (manual.length >= 30) {
            manual.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
            saves = saves.filter(function (entry) { return entry !== manual[0]; });
          }
          var name = input.value.replace(/^\\s+|\\s+$/g, '') || sceneLabel(current().s);
          saves.push({
            id: 'm' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36),
            kind: 'manual', name: name.slice(0, 60), at: new Date().toISOString(),
            scene: sceneLabel(current().s), count: steps.length, steps: steps.slice()
          });
          persist();
          savesSheet();
        });
        form.appendChild(input);
        form.appendChild(save);
        body.appendChild(form);
      }
      var shown = saves.filter(function (entry) { return entry.kind === 'auto' || entry.kind === 'manual'; })
        .sort(function (a, b) { return a.at < b.at ? 1 : -1; });
      if (!shown.length) { body.appendChild(el('p', 'note', L.noSaves)); return; }
      var list = el('ul', 'saves');
      shown.forEach(function (entry) {
        var item = el('li', 'save');
        var info = el('div', 'info');
        info.appendChild(el('strong', '', entry.name));
        var when = new Date(entry.at);
        info.appendChild(el('span', 'meta', entry.scene + ' · ' + entry.count + ' ' + L.stepsWord + ' · ' + (isNaN(when.getTime()) ? '' : when.toLocaleString())));
        item.appendChild(info);
        if (Array.isArray(entry.steps) && entry.steps.length) {
          var read = el('button', 'pill', L.journey);
          read.addEventListener('click', function () { journeySheet(entry.steps); });
          item.appendChild(read);
        }
        var load = el('button', 'pill', L.load);
        load.addEventListener('click', function () { if (restore(entry.steps)) { autosave(); sheet.close(); } });
        item.appendChild(load);
        if (entry.kind === 'manual') {
          var remove = el('button', 'pill', L.remove);
          remove.addEventListener('click', function () {
            saves = saves.filter(function (other) { return other !== entry; });
            persist();
            savesSheet();
          });
          item.appendChild(remove);
        }
        list.appendChild(item);
      });
      body.appendChild(list);
    });
  }

  bar.back.addEventListener('click', back);
  bar.path.addEventListener('click', pathSheet);
  bar.bag.addEventListener('click', bagSheet);
  bar.saves.addEventListener('click', savesSheet);
  bar.home.addEventListener('click', restart);
  bar.look.addEventListener('click', function () { appearanceSheet(L, persist); });

  render();
  readerBridge.load(function (list) {
    loaded = true;
    persistent = list !== null;
    saves = list || [];
    readPrefs(saves);
    if (!steps.length) render();
  });
})();
`;
