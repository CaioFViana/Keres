/** The linear reader: the manuscript page, a bar, and the place the reader left off. */
export const READER_LINEAR_SOURCE = `
(function () {
  var D = JSON.parse(document.getElementById('story-data').textContent);
  var L = D.labels;
  var saves = [];
  var persistent = false;
  var timer = 0;
  var pendingResume = null;
  var loadedResume = null;
  var restored = false;
  var userMoved = false;

  function place() {
    var height = document.documentElement.scrollHeight - window.innerHeight;
    return height > 0 ? Math.min(1, Math.max(0, window.scrollY / height)) : 0;
  }
  function persist() {
    if (persistent) readerBridge.write(writePrefs(saves));
  }
  // The heading last passed (its id, when it has one): the bookmark survives images and fonts
  // loading later and changing every offset below them, which a bare fraction does not.
  function anchor() {
    var found = '';
    var list = document.querySelectorAll('#view h2.chapter, #view h3.scene');
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].getBoundingClientRect().top > 96) break;
      if (list[i].id) found = list[i].id;
    }
    return found;
  }
  function remember() {
    // A reopen that has not moved yet must not overwrite the place it is being offered.
    if (loadedResume && pendingResume === loadedResume && place() <= 0.01 && !anchor()) return loadedResume;
    var entry = { id: 'auto', kind: 'auto', name: L.autosave, at: new Date().toISOString(), place: place(), anchor: anchor() };
    saves = saves.filter(function (save) { return save.kind === 'prefs'; }).concat([entry]);
    persist();
    pendingResume = entry;
    return entry;
  }
  function worthResuming(entry) {
    return !!entry && typeof entry.place === 'number' && (entry.place > 0.01 || !!entry.anchor);
  }
  // Where the reader is: the chapter heading last passed, and the scene under it (when names are shown).
  var here = document.getElementById('here');
  var headings = document.querySelectorAll('#view h2.chapter, #view h3.scene');
  function showHere() {
    var chapter = '';
    var scene = '';
    for (var i = 0; i < headings.length; i += 1) {
      if (headings[i].getBoundingClientRect().top > 96) break;
      if (headings[i].tagName === 'H2') { chapter = headings[i].textContent; scene = ''; }
      else scene = headings[i].textContent;
    }
    here.textContent = chapter && scene ? chapter + ' · ' + scene : chapter || scene;
  }
  var progress = document.getElementById('progress');
  function showProgress() {
    progress.style.width = Math.round(place() * 100) + '%';
    showHere();
  }
  window.addEventListener('scroll', function () {
    // Any scroll of the reader's own before the saved place lands cancels the silent return.
    if (!restored) userMoved = true;
    showProgress();
    clearTimeout(timer);
    timer = setTimeout(remember, 600);
  }, { passive: true });
  window.addEventListener('resize', showProgress);
  // Leaving the page must not lose the last stretch still waiting out the debounce.
  window.addEventListener('pagehide', remember);
  showProgress();

  // The contents open as a sheet over the reading, each entry a jump to its heading; the manuscript's
  // own index stays in the page (hidden) as the source of the list.
  var toc = document.querySelector('nav.toc');
  var contents = document.getElementById('act-contents');
  if (toc) {
    contents.addEventListener('click', function () {
      sheet.open(L.contents, function (body) {
        var list = el('ul', 'contents');
        Array.prototype.forEach.call(toc.querySelectorAll('a'), function (link) {
          var item = el('li', link.parentNode.className);
          var go = el('button', '', link.textContent);
          go.addEventListener('click', function () {
            sheet.close();
            var target = document.getElementById(link.getAttribute('href').slice(1));
            if (target) target.scrollIntoView();
          });
          item.appendChild(go);
          list.appendChild(item);
        });
        body.appendChild(list);
      });
    });
  } else contents.hidden = true;
  document.getElementById('act-look').addEventListener('click', function () { appearanceSheet(L, persist); });

  // Back to the saved place, on its own: the place writes itself while reading (the scroll
  // debounce above, flushed on pagehide) and a reopening lands back on it without being asked.
  // A scene heading pins the exact spot; a chapter heading only pins its start, so the saved
  // fraction carries instead. If the reader has already moved by the time this lands, it stays.
  function restore(entry) {
    function go() {
      if (restored || userMoved) return;
      restored = true;
      pendingResume = null;
      var target = entry.anchor ? document.getElementById(entry.anchor) : null;
      // A scene heading pins the exact spot. A chapter heading only pins its start, so
      // fall back to the saved fraction instead of reopening a long chapter at its top.
      if (target && target.tagName === 'H3') { target.scrollIntoView(); return; }
      var height = document.documentElement.scrollHeight - window.innerHeight;
      if (height > 0) window.scrollTo(0, height * entry.place);
    }
    if (document.readyState === 'complete') requestAnimationFrame(go);
    else window.addEventListener('load', function () { requestAnimationFrame(go); });
  }

  readerBridge.load(function (list) {
    persistent = list !== null;
    saves = list || [];
    readPrefs(saves);
    for (var i = 0; i < saves.length; i += 1) {
      var saved = saves[i];
      if (saved.kind === 'auto' && worthResuming(saved)) {
        pendingResume = saved;
        loadedResume = saved;
        restore(saved);
      }
    }
  });
})();
`;
