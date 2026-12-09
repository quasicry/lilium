import { chromium } from 'playwright-core';
const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = b.contexts()[0].pages().find(p => p.url().includes('obsidian'));
await page.evaluate(() => {
  const app = window.app;
  const md = 'v0323語法實測.md';
  const mongol = 'ᠬᠦᠮᠦᠨ ᠪᠦᠷᠢ ᠲᠡᠷᠡ ᠮᠡᠳᠡᠬᠦ '.repeat(20);
  const code = 'const greeting = "hello";\nfunction add(a, b) {\n  return a + b; // 加法\n}\nif (true) { console.log(greeting); }';
  const content = mongol + '\n\n```js\n' + code + '\n```\n\n> 引用測試文字\n> 第二行引用\n\n' + mongol;
  let f = app.vault.getAbstractFileByPath(md);
  if (f) app.vault.modify(f, content); else app.vault.create(md, content);
});
await new Promise(r => setTimeout(r, 1500));
await page.evaluate(() => {
  const f = window.app.vault.getAbstractFileByPath('v0323語法實測.md');
  window.app.workspace.getLeaf(true).openFile(f);
});
await new Promise(r => setTimeout(r, 2500));
const s1 = await page.evaluate(() => {
  const ed = window.app.workspace.activeEditor?.editor;
  if (ed) ed.focus();
  const root = ed?.cm?.scrollDOM?.closest('.workspace-leaf-content');
  const line = root?.querySelector('.cm-line.HyperMD-codeblock');
  const tok = line?.querySelector('[class*="tok-"], .cm-keyword, .cm-def, .cm-string, .cm-variable, .cm-comment');
  const out = { bodyVert: document.body.classList.contains('li-editor-vertical-active') };
  if (line) {
    out.lineClasses = line.className.slice(0, 80);
    out.firstSpans = [...(line.querySelectorAll('span') || [])].slice(0, 6).map(s => ({ cls: s.className.slice(0, 30), color: getComputedStyle(s).color }));
  }
  return out;
});
console.log('編輯態 token:', JSON.stringify(s1, null, 1));
await page.evaluate(() => {
  const view = window.app.workspace.activeLeaf?.view;
  if (view?.setState) view.setState({ mode: 'preview' });
});
await new Promise(r => setTimeout(r, 3000));
const s2 = await page.evaluate(() => {
  const root = window.app.workspace.activeLeaf?.view?.containerEl?.closest('.workspace-leaf-content');
  const pre = root?.querySelector('.markdown-preview-view pre');
  const span = pre?.querySelector('span[class*="tok-"], .token, .cm-');
  const out = {};
  if (pre) {
    out.preFont = getComputedStyle(pre).fontFamily.slice(0, 50);
    out.preColor = getComputedStyle(pre).color;
    const spans = [...(pre.querySelectorAll('span, code span') || [])].slice(0, 8).map(s => ({ cls: s.className.slice(0, 30), color: getComputedStyle(s).color }));
    out.spans = spans;
  }
  const bq = root?.querySelector('.markdown-preview-view blockquote');
  if (bq) {
    const cs = getComputedStyle(bq);
    const r = bq.getBoundingClientRect();
    out.bq = { bg: cs.backgroundColor.slice(0, 40), border: cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor, w: Math.round(r.width), h: Math.round(r.height) };
  }
  return out;
});
console.log('閱讀態:', JSON.stringify(s2, null, 1));
await page.screenshot({ path: '/tmp/v0323-syntax.png' });
await page.evaluate(() => {
  const f = window.app.vault.getAbstractFileByPath('v0323語法實測.md');
  if (f) window.app.vault.delete(f);
});
await b.close();
