// 미리보기 재생 중 검은 화면 번쩍임 측정: 편집표를 열고 처음부터 끝까지 재생하며 매 화면 프레임마다 미리보기 가운데 밝기를 잰다.
// 사용: node scripts/verify-playback.mjs <편집표> [앱 실행 파일(없으면 개발 빌드)]
import { _electron as electron } from 'playwright';
import { join } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const [pbedit, exe] = process.argv.slice(2);
const app = await electron.launch(exe ? { executablePath: exe, args: [] } : { args: [join(root, 'out/main/index.js')] });
const win = await app.firstWindow();
await win.waitForSelector('.app');
await win.evaluate((p) => window.__hanra.openPath(p), pbedit);
await win.waitForTimeout(1500);
const r = await win.evaluate(async () => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  const end = st.duration();
  st.setTime(0);
  await new Promise((r) => setTimeout(r, 800));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  const samples = [];
  st.setPlaying(true);
  const t0 = performance.now();
  await new Promise((res) => {
    const tick = () => {
      const t = h.useEditor.getState().time;
      // 가운데 세로 띠(화면 15%~85%) 9점 평균 밝기
      let sum = 0;
      for (let k = 0; k < 9; k++) {
        const d = g.getImageData(Math.round(c.width * 0.5), Math.round(c.height * (0.15 + k * 0.0875)), 1, 1).data;
        sum += 0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2];
      }
      samples.push([t, sum / 9]);
      if (performance.now() - t0 > (end + 1) * 1000 || !h.useEditor.getState().playing) return res();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  h.useEditor.getState().setPlaying(false);
  const dark = samples.filter(([, y]) => y < 12);
  const cuts = h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.map((x) => x.start);
  return { n: samples.length, dark: dark.length, darkAt: dark.slice(0, 15).map(([t, y]) => `${t.toFixed(2)}s:${y.toFixed(0)}`), cuts: cuts.length, end };
});
console.log(JSON.stringify(r));
await app.close();
