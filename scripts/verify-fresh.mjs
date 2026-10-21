// 다른 사람 맥 흉내: DMG 에서 꺼낸 앱을 빈 홈 폴더·Homebrew 없는 PATH 로 띄워
// 동봉 도구 사용, 음성 인식 모델 자동 다운로드(SHA-256 확인), 자막, 내보내기까지 확인한다.
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const root = new URL('..', import.meta.url).pathname;
const work = process.argv[2];
const dmg = join(root, `release/PBCUT-${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}-arm64.dmg`);
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'home'), { recursive: true });
const mnt = join(work, 'mnt');
execFileSync('hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-mountpoint', mnt]);
cpSync(join(mnt, 'PBCUT.app'), join(work, 'PBCUT.app'), { recursive: true, verbatimSymlinks: true });
execFileSync('hdiutil', ['detach', mnt]);
console.log(execFileSync('codesign', ['--verify', '--deep', '--strict', '-v', join(work, 'PBCUT.app')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || 'codesign ok');
const app = await electron.launch({
  executablePath: join(work, 'PBCUT.app/Contents/MacOS/PBCUT'),
  args: [`--user-data-dir=${join(work, 'userData')}`],
  env: { HOME: join(work, 'home'), PATH: '/usr/bin:/bin', TMPDIR: process.env.TMPDIR },
});
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
await win.waitForSelector('.app');
const paths = await win.evaluate(() => window.api.paths());
console.log(paths);
const t0 = Date.now();
const out = join(work, 'fresh.mp4');
const r = await win.evaluate(async ({ src, out }) => {
  const h = window.__hanra;
  const msgs = [];
  const off = window.api.onProgress((p) => msgs.push(p.msg));
  await h.importPaths([src], true);
  await h.actions.autoCaption('variety');
  off();
  const caps = h.useEditor.getState().project.tracks.flatMap((t) => t.clips.filter((c) => c.caption)).map((c) => c.text);
  try {
    await h.exportProject(h.useEditor.getState().project, { path: out, width: 1280, height: 720, fps: 30, bitrate: 6e6, loudnorm: true }, () => {}, new AbortController().signal);
  } catch (e) {
    return { caps, err: String(e?.message ?? e), msgs: [...new Set(msgs)].slice(-4) };
  }
  return { caps, err: null, sawDownload: msgs.some((m) => /모델 받는 중/.test(m)), msgs: [...new Set(msgs)].filter((m) => /모델/.test(m)).slice(-2) };
}, { src: join(root, 'test-media/talk_landscape.mp4'), out });
console.log({ ...r, secs: ((Date.now() - t0) / 1000).toFixed(0) });
const model = join(paths.userData, 'models/ggml-large-v3-turbo-q8_0.bin');
console.log('model in userData', existsSync(model), 'no .part left', !existsSync(model + '.part'));
console.log('export', existsSync(out) ? execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim() + 's' : 'missing');
// 다른 사람 맥에서 처음 쓰는 고급 기능: 라이브러리·음악 받기·보컬 분리(모델 다운로드+네이티브 런타임)·번역(모델 다운로드)
const extra = await win.evaluate(async (mix) => {
  const r = {};
  const lib = await window.api.library();
  r.sfx = lib.sfx.length;
  r.music = lib.music.length;
  r.stickers = lib.stickers.length;
  try {
    const p = await window.api.fetchMusic('m', lib.music[0].file);
    r.musicFetched = !!p;
  } catch (e) {
    r.musicFetched = String(e.message);
  }
  try {
    const v = await window.api.aiTts('v', '안녕하세요. 피비컷입니다.', { lang: 'ko', voice: 'F1' });
    r.aiVoice = !!v;
  } catch (e) {
    r.aiVoice = String(e.message);
  }
  try {
    const s = await window.api.separateVocals('s', mix);
    r.separated = !!s.vocals;
  } catch (e) {
    r.separated = String(e.message);
  }
  try {
    const { translateKoEn } = await import(/* @vite-ignore */ '/__never__').catch(() => ({}));
    void translateKoEn;
  } catch {}
  return r;
}, join(root, 'test-media/pro/voice_music_mix.wav'));
// 번역은 렌더러 모듈이라 실제 동작으로 확인: 자막 하나 만들고 이중 자막 실행
const tr = await win.evaluate(async () => {
  const h = window.__hanra;
  const caps = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.caption);
  if (!caps.length) return 'no captions';
  await h.pro.bilingualCaptions();
  return h.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.caption && c.translation).map((c) => c.translation);
});
// AI 얼굴 엔진(시선 교정): 빈 맥에서 파이썬 환경(uv, 앱 동봉)·모델(약 0.64GB)을 받고 실제로 돌아가는지
const face = await win.evaluate(async (side) => {
  const h = window.__hanra;
  const msgs = [];
  const off = window.api.onProgress((p) => msgs.push(p.msg.replace(/[0-9]+/g, 'N')));
  try {
    const before = await window.api.faceStatus();
    const out = await window.api.faceGaze('fg', side, { in: 0, span: 2 }, 1);
    const after = await window.api.faceStatus();
    return { before, after, out, msgs: [...new Set(msgs)].slice(0, 8) };
  } catch (e) {
    return { err: String(e.message), msgs: [...new Set(msgs)].slice(-6) };
  } finally {
    off();
    void h;
  }
}, join(root, 'test-media/pro/gaze_side.mp4'));
console.log('face', JSON.stringify(face));
const faceOk = !face.err && face.before?.gaze === false && face.after?.gaze === true && existsSync(face.out) && face.out.includes(paths.userData);
// 새로 받는 모델 두 가지: 입체 사진(깊이, 99MB)·악기별 6갈래(Demucs 추가 설치 + 가중치)
const more = await win.evaluate(async ({ face, song }) => {
  const r = {};
  try {
    r.depth = await window.api.depthMap('fd', face);
  } catch (e) {
    r.depthErr = String(e.message);
  }
  try {
    r.stems = await window.api.separateStems6('fs', song);
  } catch (e) {
    r.stemsErr = String(e.message);
  }
  return r;
}, { face: join(root, 'test-media/pro/face.png'), song: join(root, 'test-media/pro/song.wav') });
console.log('more', JSON.stringify(more).slice(0, 400));
const moreOk = !!more.depth && existsSync(more.depth) && !!more.stems && Object.values(more.stems).every((f) => existsSync(f));
console.log('extra', extra, 'translation', tr);
const extraOk = extra.aiVoice === true && extra.stickers >= 1900 && extra.sfx === 640 && extra.music >= 100 && extra.musicFetched === true && extra.separated === true && Array.isArray(tr) && tr.length > 0 && tr.every((t) => /[a-z]/i.test(t));
console.log('errors', errors.length ? errors : 'none');
await app.close();
const pass = extraOk && faceOk && moreOk && paths.tools.ffmpeg.includes('PBCUT.app') && paths.tools.whisper.includes('PBCUT.app') && r.caps.length >= 3 && !r.err && existsSync(model) && existsSync(out) && !errors.length;
console.log(pass ? 'FRESH-INSTALL PASS' : 'FRESH-INSTALL FAIL');
process.exit(pass ? 0 : 1);
