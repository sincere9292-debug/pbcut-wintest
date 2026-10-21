// 패키징된 .app 스모크 검사: 개발 모드에서만 되는 경로 의존이 없는지
import { _electron as electron } from 'playwright';
import { existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const exe = join(root, 'release/mac-arm64/PBCUT.app/Contents/MacOS/PBCUT');
const app = await electron.launch({ executablePath: exe, args: [] });
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.waitForSelector('.app');
const out = join(root, 'test-media/out/packaged.mp4');
if (existsSync(out)) rmSync(out);
const r = await win.evaluate(async ({ src, out }) => {
  const h = window.__hanra;
  await h.importPaths([src], true);
  await h.actions.autoCaption('variety');
  const st = h.useEditor.getState();
  const caps = st.project.tracks.flatMap((t) => t.clips.filter((c) => c.caption)).length;
  const main = st.project.tracks.find((t) => t.role === 'main');
  st.updateClip(main.clips[0].id, { bgRemove: true });
  st.setTime(1);
  await new Promise((r) => setTimeout(r, 3000));
  try {
    await h.exportProject(h.useEditor.getState().project, { path: out, width: 1280, height: 720, fps: 30, bitrate: 6e6, loudnorm: true }, () => {}, new AbortController().signal);
    return { caps, err: null };
  } catch (e) {
    return { caps, err: String(e?.message ?? e) };
  }
}, { src: join(root, 'test-media/talk_landscape.mp4'), out });
console.log('captions', r.caps, 'export', r.err ?? 'ok');
if (existsSync(out)) console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'compact', out]).toString().trim());
console.log('errors', errors.length ? errors : 'none');
await app.close();
process.exit(r.err || !r.caps || errors.length ? 1 : 0);
