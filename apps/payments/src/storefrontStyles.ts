/**
 * The storefront and the mock provider's approval page share one stylesheet. Kept in its own
 * leaf module so a provider never imports the storefront page module (and the page module
 * never has to worry about who else renders with its styles).
 */

export const STORE_CSS = [
  ':root { color-scheme: light dark; --bg: #f4f4f2; --card: #fff; --text: #1c1a17; --muted: #6f6a61; --line: #ddd8cf; --accent: #0f766e; --accent-ink: #fff; --ok: #1b7f4b; --bad: #b3261e; }',
  '@media (prefers-color-scheme: dark) { :root { --bg: #161514; --card: #201e1c; --text: #ece7df; --muted: #a8a094; --line: #3a3631; --accent: #5ec8bd; --accent-ink: #062926; --ok: #5fd196; --bad: #ff8a80; } }',
  '* { box-sizing: border-box; }',
  'body { margin: 0; font: 15px/1.45 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }',
  '.banner { background: var(--bad); color: #fff; padding: 8px 16px; font-size: 13px; text-align: center; }',
  'main { max-width: 760px; margin: 0 auto; padding: 16px; }',
  'h1 { font-size: 22px; margin: 8px 0 4px; }',
  'h2 { font-size: 16px; margin: 0 0 8px; }',
  '.card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px; margin: 12px 0; }',
  '.muted { color: var(--muted); }',
  '.row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }',
  '.row.space { justify-content: space-between; }',
  '.plans { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }',
  'button, .link-button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--text); cursor: pointer; text-decoration: none; display: inline-block; }',
  'button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }',
  'button:disabled { opacity: .5; cursor: default; }',
  'input[type=text], input[type=password], select { font: inherit; padding: 8px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--text); width: 100%; }',
  'label { display: block; margin: 6px 0; }',
  '.field { margin: 8px 0; }',
  '.ok { color: var(--ok); } .bad { color: var(--bad); }',
  '.tag { display: inline-block; font-size: 12px; border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; margin-left: 6px; }',
  '.tag.current { border-color: var(--accent); color: var(--accent); }',
  '.price { font-size: 18px; font-weight: 700; }',
].join('\n');
