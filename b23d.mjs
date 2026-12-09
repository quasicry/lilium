import { chromium } from 'playwright-core';
const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = b.contexts()[0].pages().find(p => p.url().includes('obsidian'));
await page.evaluate(() => {
  const app = window.app;
  const md = 'v0323tok.md';
  const content = '---\nscript: mongolian\n---\n\nᠬᠦᠮᠦᠨ\n\n```js\nconst greeting = "hello";\n```\n';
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
  // 橫排對照：改設置 off 量官方 token 色
  const p = window.app.plugins.plugins.lilium;
  p.settings.verticalFlow = 'off';
  p.saveSettings(); p.refreshVerticalFlow();
  return 'off';
});
await new Promise(r => setTimeout(r, 2000));
const r2 = await page.evaluate(() => {
  const root = window.app.workspace.activeLeaf?.view?.containerEl?.closest('.workspace-leaf-content');
  const line = root?.querySelectorAll('.cm-line.HyperMD-codeblock')[1];
  return line ? [...line.querySelectorAll('span')].slice(0, 6).map(s => ({ cls: s.className.slice(0, 30) || '(none)', color: getComputedStyle(s).color.slice(0, 30) })) : null;
});
console.log('橫排官方色:', JSON.stringify(r2));
await page.evaluate(() => {
  const p = window.app.plugins.plugins.lilium;
  p.settings.verticalFlow = 'auto';
  p.saveSettings(); p.refreshVerticalFlow();
  const f = window.app.vault.getAbstractFileByPath('v0323tok.md');
  if (f) window.app.vault.delete(f);
});
await b.close();
