// 진단: 재생 → 정지 후 미리보기가 언제 보이는지(0.2초 간격 8초), 재생 중 메인 스레드가 멈춘 최장 간격, 영상 요소 상태
// (0.9.0 윈도우에서만 「정지 후 화면이 검정」이 재현되어 원인을 좁히려고 만듦)
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
import { root, launchOpts } from './lib/env.mjs';

const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await win.setViewportSize({ width: 1600, height: 1000 });
await win.waitForSelector('.app');
await win.evaluate(async (p) => {
  const h = window.__hanra;
  const ids = await h.importPaths([p]);
  for (let i = 0; i < 600 && h.useEditor.getState().project.media[ids[0]]?.status !== 'ready'; i++) await new Promise((r) => setTimeout(r, 200));
  h.useEditor.getState().placeMedia(ids[0], {});
  await h.actions.cutSilence(-38, 0.45);
}, join(root, 'test-media', 'talk_landscape.mp4'));
const pieces = await win.evaluate(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.map((c) => [+c.start.toFixed(2), +(c.start + c.duration).toFixed(2)]));
console.log('pieces', JSON.stringify(pieces));
await win.waitForTimeout(1500);
const luma = () => win.evaluate(() => {
  const c = document.querySelector('.stage canvas');
  const d = c.getContext('2d').getImageData(c.width / 2 - 60, c.height / 2 - 60, 120, 120).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
  return +(s / (d.length / 4) / 3).toFixed(1);
});
for (const [round, from] of [[1, 0.5], [2, 1.8], [3, 2.6], [4, 3.2], [5, 4.5], [6, 6.5]]) {
  await win.evaluate((f) => window.__hanra.useEditor.getState().setTime(f), from);
  await win.waitForTimeout(1200);
  const before = await luma();
  // 재생 중 rAF 간격 기록
  await win.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    window.__gapOn = true;
    const f = () => { const n = performance.now(); window.__gaps.push(n - last); last = n; if (window.__gapOn) requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  await win.locator('.transport button[aria-label="재생"]').click();
  await win.waitForTimeout(300);
  await win.locator('.transport button[aria-label="정지"]').click({ timeout: 5000 }).catch(() => {});
  const gaps = await win.evaluate(() => { window.__gapOn = false; const g = window.__gaps; return { n: g.length, max: Math.round(Math.max(...g)), over200: g.filter((x) => x > 200).length }; });
  const t = await win.evaluate(() => window.__hanra.useEditor.getState().time);
  const series = [];
  for (let i = 0; i < 20; i++) {
    series.push(await luma());
    await win.waitForTimeout(200);
  }
  const vids = await win.evaluate(() => [...document.querySelectorAll('video')].map((v) => ({ rs: v.readyState, seeking: v.seeking, ct: +v.currentTime.toFixed(2), paused: v.paused, src: (v.currentSrc || '').slice(-40) })));
  const firstVisible = series.findIndex((x) => x > 20);
  console.log(JSON.stringify({ round, from, before, pausedAt: +t.toFixed(2), gaps, firstVisibleSec: firstVisible < 0 ? null : firstVisible * 0.2, series: series.join(','), vids }));
}
console.log('errors', JSON.stringify(errors.slice(0, 10)));
await app.close();
