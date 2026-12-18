/**
 * The reader keeps nothing itself: it asks the embedding showcase page for its saved list and
 * hands the whole list back whenever it changes. Without an embedding page (or an answer), the
 * reader works from memory and says its progress is not being kept.
 */
export const READER_COMMON_SOURCE = `
var readerBridge = (function () {
  var hasParent = window.parent && window.parent !== window;
  function load(callback) {
    if (!hasParent) { callback(null); return; }
    var done = false;
    var asking = 0;
    function onMessage(event) {
      if (event.source !== window.parent) return;
      var message = event.data;
      if (!message || message.keresReader !== 1 || message.type !== 'saves') return;
      window.removeEventListener('message', onMessage);
      if (done) return;
      done = true;
      clearInterval(asking);
      callback(Array.isArray(message.saves) ? message.saves : []);
    }
    window.addEventListener('message', onMessage);
    // The embedding page may not be listening yet on a reload (its listener attaches
    // around the frame's start), so asking once is not enough: keep asking until it
    // answers, then give up after a few seconds instead of never.
    function ask() { window.parent.postMessage({ keresReader: 1, type: 'load' }, '*'); }
    ask();
    asking = setInterval(ask, 400);
    setTimeout(function () {
      if (done) return;
      done = true;
      clearInterval(asking);
      window.removeEventListener('message', onMessage);
      callback(null);
    }, 4000);
  }
  function write(list) {
    if (hasParent) window.parent.postMessage({ keresReader: 1, type: 'write', saves: list }, '*');
  }
  return { load: load, write: write };
})();

function el(tag, className, text) {
  var node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

var readerPrefs = { theme: '', size: 100, speed: 'instant' };
// The page that embeds the reader may lend it its colors: they apply while the theme is "auto", so
// the reading looks like part of the site. Only plain color values are taken from a message.
var PALETTE_KEYS = ['bg', 'fg', 'muted', 'accent', 'line', 'card'];
var COLOR_VALUE = /^(#[0-9a-fA-F]{3,8}|rgba?\\([0-9\\s.,%]+\\))$/;
var hostPalette = null;
var hostScheme = '';
window.addEventListener('message', function (event) {
  if (event.source !== window.parent) return;
  var message = event.data;
  if (!message || message.keresReader !== 1 || message.type !== 'host') return;
  var palette = {};
  var complete = message.palette && typeof message.palette === 'object';
  for (var i = 0; complete && i < PALETTE_KEYS.length; i += 1) {
    var value = message.palette[PALETTE_KEYS[i]];
    if (typeof value === 'string' && COLOR_VALUE.test(value.trim())) palette[PALETTE_KEYS[i]] = value.trim();
    else complete = false;
  }
  hostPalette = complete ? palette : null;
  hostScheme = message.scheme === 'dark' || message.scheme === 'light' ? message.scheme : '';
  applyPrefs();
});
function applyPrefs() {
  var root = document.documentElement;
  if (readerPrefs.theme) root.setAttribute('data-theme', readerPrefs.theme);
  else root.removeAttribute('data-theme');
  // Scrollbars and form controls follow the colors' scheme, not the phone's.
  root.style.colorScheme = !readerPrefs.theme && hostPalette ? hostScheme : '';
  for (var k = 0; k < PALETTE_KEYS.length; k += 1) {
    if (!readerPrefs.theme && hostPalette) root.style.setProperty('--' + PALETTE_KEYS[k], hostPalette[PALETTE_KEYS[k]]);
    else root.style.removeProperty('--' + PALETTE_KEYS[k]);
  }
  root.style.setProperty('--scale', String(readerPrefs.size / 100));
}
function readPrefs(list) {
  for (var i = 0; i < list.length; i += 1) {
    if (list[i] && list[i].kind === 'prefs') {
      var theme = list[i].theme;
      readerPrefs.theme = theme === 'dark' || theme === 'sepia' || theme === 'light' ? theme : '';
      var size = Number(list[i].size);
      readerPrefs.size = size >= 70 && size <= 200 ? size : 100;
      var speed = list[i].speed;
      readerPrefs.speed =
        speed === 'fast' || speed === 'normal' || speed === 'slow' ? speed : 'instant';
    }
  }
  applyPrefs();
}
function writePrefs(list) {
  var rest = list.filter(function (entry) { return !entry || entry.kind !== 'prefs'; });
  rest.push({
    id: 'prefs',
    kind: 'prefs',
    theme: readerPrefs.theme,
    size: readerPrefs.size,
    speed: readerPrefs.speed
  });
  return rest;
}

// One sheet over the page: a title, a body the caller fills, a close button.
var sheet = (function () {
  var root = document.getElementById('sheet');
  var title = document.getElementById('sheet-title');
  var body = document.getElementById('sheet-body');
  var onClose = null;
  function close() {
    root.hidden = true;
    root.firstElementChild.classList.remove('wide');
    body.innerHTML = '';
    if (onClose) onClose();
    onClose = null;
  }
  document.getElementById('sheet-close').addEventListener('click', close);
  root.addEventListener('click', function (event) { if (event.target === root) close(); });
  document.addEventListener('keydown', function (event) { if (event.key === 'Escape' && !root.hidden) close(); });
  return {
    open: function (heading, fill, closed) {
      title.textContent = heading;
      body.innerHTML = '';
      fill(body);
      onClose = closed || null;
      root.hidden = false;
    },
    close: close,
    isOpen: function () { return !root.hidden; }
  };
})();

function appearanceSheet(labels, persist) {
  sheet.open(labels.appearance, function (body) {
    var themes = el('div', 'row');
    [['', labels.themeAuto], ['light', labels.themeLight], ['dark', labels.themeDark], ['sepia', labels.themeSepia]].forEach(function (pair) {
      var button = el('button', 'pill' + (readerPrefs.theme === pair[0] ? ' on' : ''), pair[1]);
      button.addEventListener('click', function () {
        readerPrefs.theme = pair[0];
        applyPrefs();
        persist();
        appearanceSheet(labels, persist);
      });
      themes.appendChild(button);
    });
    body.appendChild(el('p', 'note', labels.theme));
    body.appendChild(themes);
    var sizes = el('div', 'row');
    var smaller = el('button', 'pill', 'A-');
    var larger = el('button', 'pill', 'A+');
    smaller.addEventListener('click', function () { readerPrefs.size = Math.max(70, readerPrefs.size - 10); applyPrefs(); persist(); });
    larger.addEventListener('click', function () { readerPrefs.size = Math.min(200, readerPrefs.size + 10); applyPrefs(); persist(); });
    body.appendChild(el('p', 'note', labels.textSize));
    sizes.appendChild(smaller);
    sizes.appendChild(larger);
    body.appendChild(sizes);
    var speeds = el('div', 'row');
    [
      ['instant', labels.speedInstant || 'Instant'],
      ['fast', labels.speedFast || 'Fast'],
      ['normal', labels.speedNormal || 'Normal'],
      ['slow', labels.speedSlow || 'Slow']
    ].forEach(function (pair) {
      var button = el('button', 'pill' + (readerPrefs.speed === pair[0] ? ' on' : ''), pair[1]);
      button.addEventListener('click', function () {
        readerPrefs.speed = pair[0];
        persist();
        appearanceSheet(labels, persist);
      });
      speeds.appendChild(button);
    });
    body.appendChild(el('p', 'note', labels.textSpeed || 'Text speed'));
    body.appendChild(speeds);
  });
}
`;
