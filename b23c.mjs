import { chromium } from 'playwright-core';
const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = b.contexts()[0].pages().find(p => p.url().includes('obsidian'));
await page.evaluate(() => {
  const app = window.app;
  const md = 'v0323tok.md';
  const content = '---\nscript: mongolian\n---\n\nᠬᠦᠮᠦᠨ\n\n```js\nconst greeting = "hello";\nfunction add(a, b) {\n  return a + b;\n}\n```\n';
  let f = app.vault.getAbstractFileByPath(md);
  if (f) app.vault.modify(f, content); else app.vault.create(md, content);
});
await new Promise(r => setTimeout(r, 1200));
await page.evaluate(() => {
  const f = window.app.vault.getAbstractFileByPath('v0323tok.md');
  window.app.workspace.getLeaf(true).openFile(f);
});
await new Promise(r => setTimeout(r, 2500));
const r = await page.evaluate(() => {
  const root = window.app.workspace.activeLeaf?.view?.containerEl?.closest('.workspace-leaf-content');
  const lines = [...(root?.querySelectorAll('.cm-line.HyperMD-codeblock') || [])];
  return {
    lineCount: lines.length,
    lines: lines.map(l => ({
      text: l.textContent.slice(0, 24),
      spans: [...l.querySelectorAll('span')].slice(0, 5).map(s => ({ cls: s.className.slice(0, 30) || '(none)', color: getComputedStyle(s).color.slice(0, 40) })),
    })),
  };
});
console.log(JSON.stringify(r, null, 1));
await page.evaluate(() => {
  const f = window.app.vault.getAbstractFileByPath('v0323tok.md');
  if (f) window.app.vault.delete(f);
});
await b.close();
