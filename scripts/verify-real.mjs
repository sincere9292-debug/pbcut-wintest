// 실촬영 영상으로 실사용 검증: 원클릭 숏츠 → 자막 품질 → 배경 제거 → 1080p 내보내기
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';
const src = process.argv[2];
const out = join(root, 'test-media/out');
mkdirSync(out, { recursive: true });
const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const log = (...a) => console.log(...a);

let t = Date.now();
await S(async (p) => window.__hanra.importPaths([p], true), src);
log('import', ((Date.now() - t) / 1000).toFixed(1) + 's');
t = Date.now();
await S(async () => window.__hanra.actions.autoShorts('variety'));
log('autoShorts', ((Date.now() - t) / 1000).toFixed(1) + 's');
const info = await S(() => {
  const p = window.__hanra.useEditor.getState().project;
  const main = p.tracks.find((x) => x.role === 'main');
  const caps = p.tracks.flatMap((x) => x.clips.filter((c) => c.type === 'text' && c.caption)).sort((a, b) => a.start - b.start);
  return { dur: window.__hanra.useEditor.getState().duration(), pieces: main.clips.length, caps: caps.map((c) => c.text), hook: p.tracks.flatMap((x) => x.clips.filter((c) => c.preset === 'hook')).map((c) => c.text) };
});
log('duration after cut', info.dur.toFixed(1), 'pieces', info.pieces, 'captions', info.caps.length);
log('hook', info.hook);
log('first captions:', info.caps.slice(0, 14).join(' / '));
for (const tt of [3, 20, 45]) {
  await S((x) => window.__hanra.useEditor.getState().setTime(x), tt);
  await win.waitForTimeout(1500);
  await win.locator('.stage').screenshot({ path: join(out, `real_${tt}.png`) });
}
// 배경 제거 켜고 미리보기
await S(() => {
  const st = window.__hanra.useEditor.getState();
  const main = st.project.tracks.find((x) => x.role === 'main');
  for (const c of main.clips) st.updateClip(c.id, { bgRemove: true });
  st.commit((p) => void (p.background = { mode: 'color', color: '#1d4ed8', blur: 40 }));
  st.setTime(20);
});
await win.waitForTimeout(3000);
await S(() => window.__hanra.useEditor.getState().setTime(20.05));
await win.waitForTimeout(1500);
await win.locator('.stage').screenshot({ path: join(out, 'real_bgremove.png') });
await S(() => {
  const st = window.__hanra.useEditor.getState();
  const main = st.project.tracks.find((x) => x.role === 'main');
  for (const c of main.clips) st.updateClip(c.id, { bgRemove: false });
});
const outPath = join(out, 'real.mp4');
if (existsSync(outPath)) rmSync(outPath);
t = Date.now();
const err = await S(async (path) => {
  try {
    await window.__hanra.exportProject(window.__hanra.useEditor.getState().project, { path, width: 1080, height: 1920, fps: 30, bitrate: 16e6, loudnorm: true }, () => {}, new AbortController().signal);
    return null;
  } catch (e) {
    return String(e?.message ?? e);
  }
}, outPath);
const secs = (Date.now() - t) / 1000;
log('export', err ?? `${secs.toFixed(1)}s for ${info.dur.toFixed(1)}s video (${(info.dur / secs).toFixed(2)}x realtime)`);
if (existsSync(outPath)) {
  log(execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_name,width,height:format=duration,size', '-of', 'compact', outPath]).toString().trim());
  const vol = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', outPath, '-af', 'ebur128', '-f', 'null', '-']).stderr.toString();
  log('loudness', vol.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop());
  for (const tt of [5, 30]) execFileSync(vbin('ffmpeg'), ['-y', '-loglevel', 'error', '-ss', String(tt), '-i', outPath, '-frames:v', '1', '-vf', 'scale=360:-1', join(out, `real_export_${tt}.png`)]);
}
log('errors', errors.length ? errors.slice(0, 5) : 'none');
await app.close();
