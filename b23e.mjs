import { chromium } from 'playwright-core';
const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = b.contexts()[0].pages().find(p => p.url().includes('obsidian'));
await page.evaluate(() => {
  const app = window.app;
  const md = 'v0323引用實測.md';
  const mongol = 'ᠬᠦᠮᠦᠨ ᠪᠦᠷᠢ ᠲᠡᠷᠡ ᠮᠡᠳᠡᠬᠦ '.repeat(15);
  const content = mongol + '\n\n> 引用第一行\n> 引用第二行\n\n> 外層引用\n> > 嵌套引用\n\n' + mongol;
  let f = app.vault.getAbstractFileByPath(md);
  if (f) app.vault.modify(f, content); else app.vault.create(md, content);
});
await new Promise(r => setTimeout(r, 1500));
await page.evaluate(() => {
  const f = window.app.vault.getAbstractFileByPath('v0323引用實測.md');
  window.app.workspace.getLeaf(true).openFile(f);
});
await new Promise(r => setTimeout(r, 2000));
await page.evaluate(() => {
  const view = window.app.workspace.activeLeaf?.view;
  if (view?.setState) view.setState({ mode: 'preview' });
});
await new Promise(r => setTimeout(r, 3000));
const r = await page.evaluate(() => {
  const root = window.app.workspace.activeLeaf?.view?.containerEl?.closest('.workspace-leaf-content');
  const bq = root?.querySelector('.markdown-preview-view blockquote');
  const out = { bodyVert: document.body.classList.contains('li-editor-vertical-active') };
  if (bq) {
    const cs = getComputedStyle(bq);
    const rr = bq.getBoundingClientRect();
    out.bq = { bg: cs.backgroundColor.slice(0, 30), radius: cs.borderRadius, padT: cs.paddingTop,
      h: Math.round(rr.height), w: Math.round(rr.width) };
    const before = getComputedStyle(bq, '::before');
    out.bqBefore = { content: before.content.slice(0, 8), h: before.height, top: before.top, bg: before.backgroundColor.slice(0, 30) };
    const nested = bq.querySelector('blockquote');
    if (nested) {
      const nr = nested.getBoundingClientRect();
      out.nestedOffset = Math.round(nr.left - rr.left);
    }
  }
  return out;
});
console.log('閱讀態引用:', JSON.stringify(r, null, 1));
await page.screenshot({ path: '/tmp/v0323-bq-preview.png' });
// 編輯態
await page.evaluate(() => {
  const view = window.app.workspace.activeLeaf?.view;
  if (view?.setState) view.setState({ mode: 'source' });
});
await new Promise(r => setTimeout(r, 2500));
const r2 = await page.evaluate(() => {
  const root = window.app.workspace.activeLeaf?.view?.containerEl?.closest('.workspace-leaf-content');
  const line = root?.querySelector('.cm-line.HyperMD-quote');
  if (!line) return { found: false };
  const cs = getComputedStyle(line);
  return { found: true, bg: cs.background.slice(0, 80), radius: cs.borderRadius, padT: cs.paddingTop };
});
console.log('編輯態引用:', JSON.stringify(r2));
await page.screenshot({ path: '/tmp/v0323-bq-source.png' });
await page.evaluate(() => {
  const f = window.app.vault.getAbstractFileByPath('v0323引用實測.md');
  if (f) window.app.vault.delete(f);
});
await b.close();
