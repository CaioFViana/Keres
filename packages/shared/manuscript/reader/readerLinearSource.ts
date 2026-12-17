/** The linear reader: the manuscript page, a bar, and the place the reader left off. */
export const READER_LINEAR_SOURCE = `
(function () {
  var D = JSON.parse(document.getElementById('story-data').textContent);
  var L = D.labels;
  var saves = [];
  var persistent = false;
  var timer = 0;

  function place() {
    var height = document.documentElement.scrollHeight - window.innerHeight;
    return height > 0 ? Math.min(1, Math.max(0, window.scrollY / height)) : 0;
  }
  function persist() {
    if (persistent) readerBridge.write(writePrefs(saves));
  }
  function remember() {
    var entry = { id: 'auto', kind: 'auto', name: L.autosave, at: new Date().toISOString(), place: place() };
    saves = saves.filter(function (save) { return save.kind === 'prefs'; }).concat([entry]);
    persist();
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
    showProgress();
    clearTimeout(timer);
    timer = setTimeout(remember, 600);
  }, { passive: true });
  window.addEventListener('resize', showProgress);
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

  readerBridge.load(function (list) {
    persistent = list !== null;
    saves = list || [];
    readPrefs(saves);
    for (var i = 0; i < saves.length; i += 1) {
      if (saves[i].kind === 'auto' && typeof saves[i].place === 'number') {
        var target = saves[i].place;
        setTimeout(function () {
          var height = document.documentElement.scrollHeight - window.innerHeight;
          window.scrollTo(0, height * target);
        }, 0);
      }
    }
  });
})();
`;
