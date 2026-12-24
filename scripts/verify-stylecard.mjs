// 「편집 스타일·트렌드」 카드: 엔진에서 스타일 목록을 받아 트렌드별로 묶어 보여 주고, 고른 값이 기억되는지(실클릭)
import { _electron as electron } from 'playwright';
import { launchOpts } from './lib/env.mjs';
const shot = process.argv[2];
const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
await win.waitForSelector('text=AI 도구', { timeout: 30000 });
await win.getByRole('tab', { name: 'AI 도구' }).first().click();
const sel = win.locator('#shorts-style');
await sel.waitFor({ timeout: 20000 });
await win.waitForFunction(() => document.querySelectorAll('#shorts-style option').length > 3, null, { timeout: 60000 });
const groups = await win.$$eval('#shorts-style optgroup', (gs) => gs.map((g) => `${g.label}(${g.children.length})`));
// 스타일 목록은 트렌드 수집으로 바뀐다 → 지금 목록에서 기본값이 아닌 것을 하나 고른다
const picked = await win.$eval('#shorts-style', (s) => [...s.options].find((o) => o.value && o.value !== s.value).value);
await sel.selectOption(picked);
const desc = await win.locator('#shorts-style ~ p.hint').first().textContent();
const saved = await win.evaluate(() => localStorage.getItem('pbcut.shortsStyle'));
const btns = await win.$$eval('button', (bs) => bs.map((b) => b.textContent.trim()).filter((t) => /자동 완성|하이라이트/.test(t)));
await sel.scrollIntoViewIfNeeded();
if (shot) await win.screenshot({ path: shot });
console.log(JSON.stringify({ groups, desc, saved, btns }));
const ok = groups.length >= 2 && saved === picked && btns.some((t) => t.includes('하이라이트'));
console.log(ok ? 'PASS style card' : 'FAIL style card');
await app.close();
process.exit(ok ? 0 : 1);
