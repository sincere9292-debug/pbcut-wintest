// 실촬영 얼굴 보정·메이크업 확인(전후 PNG 를 test-media/out 에 저장). 사용: node scripts/verify-face.mjs  (얼굴이 나오는 영상 경로는 파일 안에서 지정)
import { _electron as electron } from 'playwright';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';
const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.waitForSelector('.app');
const shot = async (name) => {
  const d = await win.evaluate(() => document.querySelector('.stage canvas').toDataURL('image/png'));
  writeFileSync(join(root, 'test-media/out', name), Buffer.from(d.split(',')[1], 'base64'));
};
await win.evaluate(([t, a]) => ((window.__T = t), (window.__A = a)), [Number(process.env.T ?? 30), process.env.A ?? '9:16']);
await win.evaluate(async (src) => {
  const h = window.__hanra;
  h.useEditor.getState().setAspect(window.__A ?? '9:16');
  await h.importPaths([src], true);
  const st = h.useEditor.getState();
  window.__cid = st.project.tracks.find((t) => t.role === 'main').clips[0].id;
  st.setTime(window.__T ?? 30);
  await h.ai?.loadFaceLandmarker?.();
  await new Promise((r) => setTimeout(r, 2500));
}, process.env.SRC ?? '/Users/jeongseonghyeon/workspace/shorts-auto/media/A_128s.mp4');
await shot('retouch_off.png');
await win.evaluate(async (env) => {
  window.__hanra.useEditor.getState().updateClip(window.__cid, { retouch: { smooth: 0, brighten: 0, teeth: 0, gaze: env.G, slim: env.S, eyes: env.E, nose: 0, waist: 0 } }, false);
  await new Promise((r) => setTimeout(r, 4000));
  window.__hanra.useEditor.getState().updateClip(window.__cid, { retouch: { smooth: 0, brighten: 0, teeth: 0.01, gaze: env.G, slim: env.S, eyes: env.E, nose: 0, waist: 0 } }, false);
  await new Promise((r) => setTimeout(r, 1500));
}, { G: Number(process.env.G ?? 0), S: Number(process.env.S ?? 1), E: Number(process.env.E ?? 1) });
await shot('retouch_on.png');
console.log('errors', errors);
await app.close();
