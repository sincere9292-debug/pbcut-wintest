// PBCUT 종단 검증: 실제 Electron 앱을 띄워 가져오기 → 미리보기 → 자동 자막 → 무음 컷 → 편집 → 내보내기 → 결과 파일 검사
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const media = join(root, 'test-media');
const out = join(media, 'out');
mkdirSync(out, { recursive: true });
const shots = process.env.SHOTS ?? out;
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};

const app = await electron.launch(launchOpts({ env: { ...process.env, ELECTRON_RENDERER_URL: '' } }));
const win = await app.firstWindow();
// 느린 PC 흉내(윈도우 CI 처럼 GPU 없는 환경에서만 드러나는 문제 재현용): PBCUT_CPU_THROTTLE=6
if (process.env.PBCUT_CPU_THROTTLE) {
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.PBCUT_CPU_THROTTLE });
}
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text())); // MediaPipe 사용 기록 전송을 CSP 가 막은 것(무해, 오히려 맞음)
await win.setViewportSize({ width: 1600, height: 1000 }).catch(() => {});
await win.waitForSelector('.app', { timeout: 20000 });
await win.screenshot({ path: join(shots, '01-empty.png') });

const S = (fn, arg) => win.evaluate(fn, arg);

// 1) 가져오기 + 배치
await S(async (paths) => window.__hanra.importPaths(paths, true), [join(media, 'talk_landscape.mp4')]);
await S(async (paths) => window.__hanra.importPaths(paths, false), [join(media, 'music.mp3'), join(media, 'photo.jpg'), join(media, 'vertical.mp4')]);
const st1 = await S(() => {
  const p = window.__hanra.useEditor.getState().project;
  return { media: Object.values(p.media).map((m) => ({ name: m.name, status: m.status, kind: m.kind, peaks: m.peaks?.length ?? 0, dur: m.duration })), clips: p.tracks.flatMap((t) => t.clips.map((c) => ({ track: t.name, start: c.start, dur: c.duration }))) };
});
ok('import: all media ready', st1.media.every((m) => m.status === 'ready'), JSON.stringify(st1.media));
ok('import: waveform computed', st1.media.find((m) => m.name === 'talk_landscape.mp4')?.peaks > 400);
ok('import: clip placed on main track', st1.clips.some((c) => c.track === '메인' && Math.abs(c.dur - 10.08) < 0.1), JSON.stringify(st1.clips));

// 2) 미리보기가 실제 영상 프레임을 그리는지(검정이 아닌 픽셀)
await S(() => window.__hanra.useEditor.getState().setTime(2));
await win.waitForTimeout(1500);
const lit = await S(() => {
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  const d = g.getImageData(c.width / 2 - 50, c.height / 2 - 50, 100, 100).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
  return sum / (d.length / 4) / 3;
});
ok('preview: video frame drawn', lit > 20, `mean luma ${lit.toFixed(1)}`);
await win.screenshot({ path: join(shots, '02-imported.png') });

// 3) 자동 자막(Whisper)
const t0 = Date.now();
await S(async () => window.__hanra.actions.autoCaption('variety', { prompt: '스쿼트' }));
const caps = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.caption).map((c) => ({ text: c.text, start: c.start, dur: c.duration, words: c.words?.length ?? 0 }))));
ok('captions: created', caps.length >= 3, `${caps.length}개, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
ok('captions: recognized Korean speech', caps.map((c) => c.text).join(' ').includes('스쿼트'), caps.map((c) => c.text).join(' | '));
ok('captions: word timings present', caps.every((c) => c.words > 0));
ok('captions: second sentence starts after the pause', caps.some((c) => c.text.includes('무릎') && c.start > 3.5), JSON.stringify(caps.map((c) => [c.text, c.start.toFixed(2)])));
await S(() => window.__hanra.useEditor.getState().setTime(1.2));
await win.waitForTimeout(800);
await win.screenshot({ path: join(shots, '03-captions.png') });

// 4) 무음 컷: 1.6초 무음이 잘려 메인 길이가 줄어드는지
const before = await S(() => window.__hanra.useEditor.getState().duration());
await S(() => window.__hanra.useEditor.getState().select([]));
await S(async () => window.__hanra.actions.cutSilence(-38, 0.45));
const main = await S(() => {
  const t = window.__hanra.useEditor.getState().project.tracks.find((x) => x.role === 'main');
  return t.clips.map((c) => ({ start: c.start, dur: c.duration, in: c.in }));
});
const mainLen = main.reduce((s, c) => s + c.dur, 0);
ok('silence cut: pause removed', mainLen < before - 0.9 && main.length >= 2, `before ${before.toFixed(2)} → main ${mainLen.toFixed(2)} in ${main.length} pieces`);
ok('silence cut: pieces are contiguous', main.every((c, i) => i === 0 || Math.abs(c.start - (main[i - 1].start + main[i - 1].dur)) < 0.01));
const caps2 = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.caption).map((c) => ({ text: c.text, start: c.start }))));
const second = caps2.find((c) => c.text.includes('무릎'));
const late = caps2.find((c) => c.text.includes('맞춰'));
// 컷 뒤 첫 자막이 컷 지점에 붙고(±0.35초), 뒤 자막도 잘린 만큼 앞당겨졌는가(자르기 전 위치 - 잘린 길이 근처).
// 단어 시각은 받아쓰기 기기(맥 Metal·윈도우 CPU)마다 0.3초 안팎 달라 절대 시각(4.2초) 대신 「잘린 만큼 옮겨졌나」로 본다
const lateBefore = caps.find((c) => c.text.includes('맞춰'))?.start;
ok('silence cut: captions rippled with the cut', second && Math.abs(second.start - main[0].dur) < 0.35 && late && lateBefore != null && Math.abs(late.start - (lateBefore - (before - mainLen))) < 0.35, JSON.stringify(caps2.map((c) => [c.text, c.start.toFixed(2)])) + ' cut@' + main[0].dur.toFixed(2));

// 5) 편집: 텍스트, 음악(배경음 트랙), 전환, 효과, 필터, 키프레임, 분할, 실행 취소
const edit = await S(() => {
  const st = window.__hanra.useEditor.getState();
  const p = st.project;
  const music = Object.values(p.media).find((m) => m.name === 'music.mp3');
  const bgm = p.tracks.find((t) => t.role === 'bgm');
  st.placeMedia(music.id, { trackId: bgm.id, start: 0 });
  const textId = st.addText('오늘의 운동 꿀팁', 'hook', { start: 0, duration: 3 });
  const mainT = window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main');
  const second = mainT.clips[1];
  st.updateClip(second.id, { transition: { type: 'zoomIn', duration: 0.5 } });
  st.updateClip(mainT.clips[0].id, { effects: [{ type: 'punchIn', intensity: 0.8 }], filter: 'cinema', filterAmount: 0.8 });
  st.setKeyframe(textId, 'scale', 0, 0.6);
  st.setKeyframe(textId, 'scale', 1, 1);
  const n0 = window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
  st.setTime(1.5);
  st.select([textId]);
  st.splitAt();
  const n1 = window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
  window.__hanra.useEditor.getState().undo();
  const n2 = window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
  return { n0, n1, n2 };
});
// 한글 입력 상태 단축키: 맥은 e.key 「ㄴ」, 윈도우는 「Process」 — 물리 키(KeyS)로 분할이 돼야 한다(0.15.3 까지 안 됐음, 12-11 지적)
for (const [label, key] of [['맥 한글(ㄴ)', 'ㄴ'], ['윈도우 한글(Process)', 'Process']]) {
  const r = await S(async (key) => {
    const st = window.__hanra.useEditor.getState();
    const main = st.project.tracks.find((t) => t.role === 'main');
    const c = main.clips[0];
    st.select([c.id]);
    st.setTime(c.start + c.duration / 2);
    document.activeElement?.blur?.();
    const n0 = window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code: 'KeyS', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key, code: 'KeyS', bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    const n1 = window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).length;
    if (n1 > n0) window.__hanra.useEditor.getState().undo();
    window.__hanra.useEditor.getState().select([]);
    return { n0, n1 };
  }, key);
  ok(`shortcut: ${label} 상태에서 S = 분할`, r.n1 === r.n0 + 1, JSON.stringify(r));
}
// 음악(소리만 있는) 클립을 고르면 속성 칸에 볼륨이 보이고 실제로 바뀐다 — 0.15.2 까지 「오디오」 탭이 없어 안 보였음(12-09 지적)
{
  const bgmId = await S(() => {
    const st = window.__hanra.useEditor.getState();
    const c = st.project.tracks.find((t) => t.role === 'bgm').clips[0];
    st.select([c.id]);
    return c.id;
  });
  const vol = win.locator('.inspector input[aria-label="볼륨 값"]');
  await vol.first().waitFor({ timeout: 5000 }).catch(() => {});
  ok('inspector: 음악 클립에 볼륨 칸', (await vol.count()) > 0);
  if (await vol.count()) {
    await vol.first().fill('50');
    await vol.first().press('Enter');
  }
  const v = await S((id) => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.volume, bgmId);
  ok('inspector: 음악 볼륨 50% 로 바뀜', Math.abs((v ?? 1) - 0.5) < 0.02, String(v));
  await S(() => {
    const st = window.__hanra.useEditor.getState();
    st.undo();
    st.select([]);
  });
}
ok('edit: split adds a clip, undo restores', edit.n1 === edit.n0 + 1 && edit.n2 === edit.n0, JSON.stringify(edit));

// 6) 실제 클릭(히트 테스트 포함): 탭 전환, 재생/정지, 분할 버튼
async function realClick(sel, label) {
  const loc = win.locator(sel).first();
  const hit = await loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });
  ok(`hit-test: ${label}`, hit);
  await loc.click();
}
const toolPaths = await S(() => window.api.paths());
// 개발 실행은 vendor/bin, 설치본은 앱 안 resources/bin(윈도우는 \ 구분) — 어느 쪽이든 Homebrew·시스템 도구가 아니어야 한다
ok('bundled tools in use (not Homebrew)', Object.values(toolPaths.tools).every((p) => /[\\/](vendor[\\/]bin|[Rr]esources[\\/]bin)[\\/]/.test(p)), JSON.stringify(toolPaths.tools));
for (const name of ['오디오', '음악', '효과음', '텍스트', '스티커', '도형·차트', '자막', '효과', '전환', '필터', '템플릿', 'AI 도구', '미디어']) {
  const sel = `.tab >> text="${name}"`;
  await realClick(sel, `tab ${name}`);
  ok(`tab ${name} selected`, (await win.locator('.tab', { hasText: new RegExp(`^${name}$`) }).getAttribute('aria-selected')) === 'true');
}
await realClick('.transport button[aria-label="재생"]', 'play button');
await win.waitForTimeout(1200);
const tPlay = await S(() => window.__hanra.useEditor.getState().time);
await realClick('.transport button[aria-label="정지"]', 'pause button');
ok('playback: time advances', tPlay > 1.5 + 0.6, `t=${tPlay.toFixed(2)}`);
await win.waitForTimeout(1200);
const lumaAt = () => S(() => {
  const c = document.querySelector('.stage canvas');
  const d = c.getContext('2d').getImageData(c.width / 2 - 60, c.height / 2 - 60, 120, 120).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
  return sum / (d.length / 4) / 3;
});
// 정지한 실제 시각(정지 버튼을 누르는 동안에도 시계가 간다 — 윈도우 CI 는 시계가 빨리 가서 영상 끝(8.66초)을 넘겨 멈추기도 했다.
// 영상이 없는 구간이면 검정이 맞으므로, 그때는 첫 조각 안으로 돌아가 정지 화면을 본다)
const tStop = await S(() => window.__hanra.useEditor.getState().time);
const vidEnd = await S(() => Math.max(...window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.map((c) => c.start + c.duration)));
if (tStop >= vidEnd - 0.05) {
  await S(() => window.__hanra.useEditor.getState().setTime(2.4));
  await win.waitForTimeout(1200);
}
ok('preview: frame visible after pause', (await lumaAt()) > 20, `luma ${(await lumaAt()).toFixed(1)} · 정지 ${tStop.toFixed(2)}s / 영상 끝 ${vidEnd.toFixed(2)}s${tStop >= vidEnd - 0.05 ? ' → 영상 밖이라 2.4초에서 확인' : ''}`);
await S(() => window.__hanra.useEditor.getState().setTime(5.2));
await win.waitForTimeout(1200);
ok('preview: frame visible after seeking into the 2nd piece', (await lumaAt()) > 20, `luma ${(await lumaAt()).toFixed(1)}`);
await win.screenshot({ path: join(shots, '04-edited.png') });

// 7) 내보내기(720p) → 파일 검사
const outPath = join(out, 'verify.mp4');
if (existsSync(outPath)) rmSync(outPath);
const te = Date.now();
await S(async (path) => {
  const st = window.__hanra.useEditor.getState();
  const p = st.project;
  const k = 720 / Math.min(p.width, p.height);
  await window.__hanra.exportProject(p, { path, width: Math.round((p.width * k) / 2) * 2, height: Math.round((p.height * k) / 2) * 2, fps: 30, bitrate: 6e6, loudnorm: true }, () => {}, new AbortController().signal);
}, outPath);
ok('export: file written', existsSync(outPath), `${((Date.now() - te) / 1000).toFixed(1)}s`);
if (existsSync(outPath)) {
  const pr = JSON.parse(execFileSync(vbin('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]).toString());
  const v = pr.streams.find((s) => s.codec_type === 'video');
  const a = pr.streams.find((s) => s.codec_type === 'audio');
  const projDur = await S(() => window.__hanra.useEditor.getState().duration());
  ok('export: h264 video stream', v?.codec_name === 'h264', `${v?.width}x${v?.height}`);
  ok('export: aac audio stream', a?.codec_name === 'aac');
  ok('export: duration matches timeline', Math.abs(Number(pr.format.duration) - projDur) < 0.25, `${pr.format.duration} vs ${projDur.toFixed(2)}`);
  // 프레임 하나를 뽑아 검정이 아닌지
  execFileSync(vbin('ffmpeg'), ['-y', '-loglevel', 'error', '-ss', '2', '-i', outPath, '-frames:v', '1', join(out, 'frame2s.png')]);
  const lum = execFileSync(vbin('ffmpeg'), ['-loglevel', 'error', '-i', join(out, 'frame2s.png'), '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const vol = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', outPath, '-af', 'ebur128', '-f', 'null', '-']).stderr.toString();
  void lum;
  const stats = execFileSync(vbin('ffmpeg'), ['-hide_banner', '-i', outPath, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-frames:v', '60', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  const yavg = [...stats.matchAll(/YAVG=([\d.]+)/g)].map((m) => +m[1]);
  ok('export: frames are not black', yavg.length > 0 && Math.max(...yavg) > 30, `max YAVG ${Math.max(...yavg).toFixed(1)}`);
  const lufs = (stats + vol).match(/I:\s+(-?[\d.]+) LUFS/g)?.pop();
  ok('export: loudness normalized near -14 LUFS', lufs && Math.abs(parseFloat(lufs.replace(/[^-\d.]/g, '')) + 14) < 2.5, lufs ?? 'n/a');
}

ok('no renderer errors', errors.filter((e) => !/DevTools|Autofill/.test(e)).length === 0, errors.slice(0, 5).join(' | '));
await app.close();
const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
process.exit(fails.length ? 1 : 0);
