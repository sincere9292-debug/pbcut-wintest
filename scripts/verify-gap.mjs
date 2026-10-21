import { pathToFileURL } from 'node:url';
// 캡컷 대조(REA)로 새로 만든 기능 검증: 「되는가」가 아니라 「맞게 되는가」를 정답 아는 재료로 잰다.
// 도형·차트·대본 편집·되풀이·AI 이모지·누끼 외곽선·영상 노이즈·정지 프레임·분할 화면·브랜드 키트·가사 자막·멀티캠·XML 가져오기·
// 물체 오리기·입체 사진·6갈래 음원 분리·AI 자동 포장
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const fx = join(root, 'test-media', 'pro');
const out = join(root, 'test-media', 'out');
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a]);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);

// ---------- 재료 ----------
const blue = join(fx, 'blue.png');
if (!existsSync(blue)) ff('-f', 'lavfi', '-i', 'color=c=0x2050d0:s=320x320', '-frames:v', '1', blue);
const red = join(fx, 'red.png');
if (!existsSync(red)) ff('-f', 'lavfi', '-i', 'color=c=0xd02020:s=320x320', '-frames:v', '1', red);
const circle = join(fx, 'circle.png');
if (!existsSync(circle)) ff('-f', 'lavfi', '-i', 'color=c=gray:s=640x480', '-vf', "format=rgb24,geq=r='if(lt(hypot(X-320\\,Y-240)\\,120)\\,220\\,110)':g='if(lt(hypot(X-320\\,Y-240)\\,120)\\,40\\,120)':b='if(lt(hypot(X-320\\,Y-240)\\,120)\\,40\\,130)'", '-frames:v', '1', circle);
const repeatVid = join(fx, 'repeat.mp4');
if (!existsSync(repeatVid)) {
  const aiff = join(fx, 'repeat.aiff');
  spawnSync('/usr/bin/say', ['-v', 'Yuna', '-r', '165', '-o', aiff, '오늘은 하체 운동을 알려 드릴게요. 오늘은 하체 운동을 알려 드릴게요. 무릎은 발끝 방향으로 밀어 주세요.']);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30', '-i', aiff, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', repeatVid);
}
const clean = join(fx, 'clean2.mp4');
const noisy = join(fx, 'noisy2.mp4');
if (!existsSync(noisy)) {
  // 사람이 나오는 실제 영상에 잡음을 얹는다(합성 그래픽은 경계가 날카로워 잡음 제거가 공정하게 안 재진다)
  ff('-ss', '2', '-t', '3', '-i', join(root, 'test-media', 'talk_landscape.mp4'), '-an', '-vf', 'scale=960:-2', '-c:v', 'libx264', '-crf', '6', '-pix_fmt', 'yuv420p', clean);
  ff('-i', clean, '-vf', 'noise=alls=22:allf=t', '-c:v', 'libx264', '-crf', '6', '-pix_fmt', 'yuv420p', noisy);
}
const talk = join(root, 'test-media', 'talk_landscape.mp4');
const camA = join(fx, 'camA.mp4');
const camB = join(fx, 'camB.mp4');
if (!existsSync(camB)) {
  ff('-ss', '0', '-t', '8', '-i', talk, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', camA);
  ff('-ss', '1.5', '-t', '6', '-i', talk, '-vf', 'hue=h=180', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', camB);
}
const song = join(fx, 'song.wav');
const face = join(fx, 'face.png');

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const PIX = `(async (pts) => {
  await new Promise((r) => setTimeout(r, 500));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  return pts.map(([x, y]) => Array.from(g.getImageData(Math.round(x * (c.width - 1)), Math.round(y * (c.height - 1)), 1, 1).data.slice(0, 3)));
})`;
const pix = (pts) => win.evaluate(`${PIX}(${JSON.stringify(pts)})`);
/** 미리보기 캔버스 한 영역에서 조건에 맞는 픽셀 비율 */
const frac = (box, cond) =>
  win.evaluate(
    async ({ box, cond }) => {
      await new Promise((r) => setTimeout(r, 500));
      const c = document.querySelector('.stage canvas');
      const g = c.getContext('2d');
      const [x0, y0, x1, y1] = box.map((v, i) => Math.round(v * (i % 2 ? c.height : c.width)));
      const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      const f = new Function('r', 'g', 'b', `return ${cond}`);
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (f(d[i], d[i + 1], d[i + 2])) n++;
      return n / (d.length / 4);
    },
    { box, cond },
  );
const fresh = (aspect = '1:1') =>
  S((aspect) => {
    const st = window.__hanra.useEditor.getState();
    st.setAspect(aspect);
    st.commit((p) => {
      p.tracks.forEach((t) => (t.clips = []));
      p.tracks = p.tracks.filter((t) => ['main', 'voice', 'bgm', 'caption'].includes(t.role) || t.name === '텍스트' || t.name === '오버레이');
      p.background = { mode: 'color', color: '#000000', blur: 40 };
      delete p.multicam;
      p.ducking = undefined;
    });
    st.select([]);
    st.setTime(0);
  }, aspect);
const dur = (f) => +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

// ---------- 1) 도형 ----------
if (want('shape')) {
  await fresh('1:1');
  await S(() => {
    const h = window.__hanra;
    const id = h.shapes.addShape('rect', { w: 400, h: 400, fill: { type: 'solid', color: '#ffd60a', opacity: 1 }, stroke: { color: '#000', width: 0, dash: 'solid' }, shadow: undefined });
    h.useEditor.getState().updateClip(id, { start: 0, animIn: { type: 'none', duration: 0.1 } }, false);
    const a = h.shapes.addShape('arrow', { w: 600, stroke: { color: '#ff0000', width: 30, dash: 'solid' }, shadow: undefined, draw: 1 });
    const st = h.useEditor.getState();
    st.updateClip(a, { start: 0, transform: { ...st.find(a).clip.transform, y: 0.85 } }, false);
    st.select([]);
    st.setTime(0.15);
  });
  const [mid] = await pix([[0.5, 0.5]]);
  const early = await frac([0.6, 0.8, 0.8, 0.9], 'r>200&&g<60&&b<60');
  await S(() => window.__hanra.useEditor.getState().setTime(1.5));
  const late = await frac([0.6, 0.8, 0.8, 0.9], 'r>200&&g<60&&b<60');
  ok('shape: filled rectangle renders its colour', mid[0] > 230 && mid[1] > 190 && mid[2] < 60, JSON.stringify(mid));
  ok('shape: arrow draws itself on (right half empty early, drawn later)', early < 0.01 && late > 0.05, `early ${early.toFixed(3)} → late ${late.toFixed(3)}`);
}

// ---------- 2) 차트 ----------
if (want('chart')) {
  await fresh('1:1');
  await S(() => {
    const h = window.__hanra;
    const id = h.shapes.addChart('bar', { labels: ['A', 'B'], series: [{ name: 'v', values: [100, 50], color: '#00ff00' }], bg: { color: '#000', opacity: 0, radius: 0 }, w: 900, h: 900, anim: 1.5, title: '' });
    h.useEditor.getState().updateClip(id, { start: 0, animIn: { type: 'none', duration: 0.1 } }, false);
    h.useEditor.getState().select([]);
    h.useEditor.getState().setTime(0.1);
  });
  const g = 'g>200&&r<80&&b<80';
  const early = await frac([0, 0, 1, 1], g);
  await S(() => window.__hanra.useEditor.getState().setTime(2.5));
  const full = await frac([0, 0, 1, 1], g);
  const left = await frac([0, 0, 0.5, 1], g);
  const right = await frac([0.5, 0, 1, 1], g);
  ok('chart: bars grow in (area early < 20% of final)', full > 0.05 && early < full * 0.2, `${early.toFixed(3)} → ${full.toFixed(3)}`);
  ok('chart: bar heights follow data (100 vs 50 ≈ 2:1)', Math.abs(left / Math.max(1e-6, right) - 2) < 0.35, `ratio ${(left / Math.max(1e-6, right)).toFixed(2)}`);
}

// ---------- 3) 대본 편집 · 되풀이 ----------
if (want('transcript')) {
  await fresh('16:9');
  const r = await S(async (v) => {
    const h = window.__hanra;
    await h.importPaths([v], true);
    const before = h.useEditor.getState().duration();
    const words = await h.transcriptEdit.loadTranscript();
    const rep = h.transcriptEdit.findRepeats(words);
    const repText = words.filter((w) => rep.has(w.id)).map((w) => w.text).join(' ');
    h.transcriptEdit.deleteWords(words, rep);
    const after = h.useEditor.getState().duration();
    const words2 = await h.transcriptEdit.loadTranscript();
    return { n: words.length, repText, before, after, text2: words2.map((w) => w.text).join(' ') };
  }, repeatVid);
  const count = (s) => (s.match(/하체/g) ?? []).length;
  ok('transcript: words loaded (plus any untranscribed speech)', r.n >= 6, `${r.n} items`);
  ok('repeats: repeated take found and removed (said once now, video ~2s shorter)', r.repText.length > 0 && count(r.text2) === 1 && r.after < r.before - 1.5, `removed "${r.repText}" · ${r.before.toFixed(1)}→${r.after.toFixed(1)}s · now "${r.text2.slice(0, 60)}"`);
}

// ---------- 4) AI 이모지 ----------
if (want('emoji')) {
  await fresh('9:16');
  const r = await S(async (v) => {
    const h = window.__hanra;
    await h.importPaths([v], true);
    await h.actions.autoCaption('variety');
    await h.pro.aiEmojiCaptions({ density: 'all' });
    const p = h.useEditor.getState().project;
    const caps = p.tracks.flatMap((t) => t.clips).filter((c) => c.caption);
    const em = p.tracks.flatMap((t) => t.clips).filter((c) => c.name === 'AI 이모지');
    return { caps: caps.length, em: em.length, aligned: em.every((e) => caps.some((c) => Math.abs(c.start - e.start) < 0.01)), names: em.map((e) => p.media[e.mediaId].name).slice(0, 6) };
  }, talk);
  ok('AI emoji: emojis attached to captions (aligned in time)', r.em >= Math.ceil(r.caps * 0.3) && r.aligned, `${r.em}/${r.caps} lines · ${r.names.join(' ')}`);
}

// ---------- 5) 누끼 외곽선 ----------
if (want('outline')) {
  await fresh('1:1');
  await S(async (img) => {
    const h = window.__hanra;
    const [id] = await h.importPaths([img]);
    const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
    h.useEditor.getState().updateClip(cid, { bgRemove: true, chroma: { color: '#6e7882', similarity: 0.12, smoothness: 0.05 } }, false);
    h.useEditor.getState().select([]);
    h.useEditor.getState().setTime(0.3);
  }, circle);
  const none = await frac([0, 0, 1, 1], 'g>200&&r<80&&b<80');
  await S(() => {
    const st = window.__hanra.useEditor.getState();
    const c = st.project.tracks.find((t) => t.role === 'main').clips[0];
    st.updateClip(c.id, { outline: { style: 'solid', color: '#00ff00', width: 0.02 } }, false);
    st.setTime(0.31);
  });
  const ring = await frac([0, 0, 1, 1], 'g>200&&r<80&&b<80');
  const [center] = await pix([[0.5, 0.5]]);
  ok('cutout outline: green ring appears around the keyed subject, subject kept', none < 0.001 && ring > 0.01 && center[0] > 180, `ring ${none.toFixed(4)} → ${ring.toFixed(4)} · centre ${center}`);
}

// ---------- 6) 영상 노이즈 제거 ----------
if (want('denoise')) {
  await fresh('16:9');
  const r = await S(async (v) => {
    const h = window.__hanra;
    await h.importPaths([v], true);
    const st = h.useEditor.getState();
    st.select([st.project.tracks.find((t) => t.role === 'main').clips[0].id]);
    await h.pro.processClip('denoise', 0.7);
    const p = h.useEditor.getState().project;
    const c = p.tracks.find((t) => t.role === 'main').clips[0];
    return { path: p.media[c.mediaId].path, processed: c.processed };
  }, noisy);
  const psnr = (a, b) => {
    const o = spawnSync(FF, ['-i', a, '-i', b, '-lavfi', '[0:v]scale=960:540[x];[1:v]scale=960:540[y];[x][y]psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return +(o.match(/average:([\d.]+)/)?.[1] ?? 0);
  };
  const pn = psnr(noisy, clean);
  const pd = psnr(r.path, clean);
  ok('video denoise: closer to the clean source (PSNR up ≥ 4 dB)', r.processed === '노이즈 제거' && pd > pn + 4, `${pn.toFixed(1)} → ${pd.toFixed(1)} dB`);
}

// ---------- 7) 정지 프레임 PNG ----------
if (want('still')) {
  await fresh('1:1');
  const png = join(out, 'gap-still.png');
  await S(async ({ img, png }) => {
    const h = window.__hanra;
    await h.importPaths([img], true);
    const st = h.useEditor.getState();
    const c = st.project.tracks.find((t) => t.role === 'main').clips[0];
    st.updateClip(c.id, { fit: 'cover' }, false);
    const paths = await window.api.paths();
    const tmp = `${paths.userData}/cache/still-test.mp4`;
    await h.exportProject(h.useEditor.getState().project, { path: tmp, width: 1080, height: 1080, fps: 30, bitrate: 80e6, loudnorm: false, range: { a: 0.5, b: 0.5 + 2 / 30 } }, () => {}, new AbortController().signal);
    await window.api.exportStill(tmp, png);
  }, { img: red, png });
  const px = existsSync(png) ? execFileSync(FF, ['-v', 'error', '-i', png, '-vf', 'crop=1:1:540:540', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']) : Buffer.alloc(3);
  ok('still frame: PNG saved with the frame colour', existsSync(png) && px[0] > 180 && px[1] < 60, `${[...px]}`);
}

// ---------- 8) 분할 화면 ----------
if (want('layout')) {
  await fresh('9:16');
  await S(async ({ a, b }) => {
    const h = window.__hanra;
    const [ia, ib] = await h.importPaths([a, b]);
    const st = h.useEditor.getState();
    const c1 = st.placeMedia(ia, { start: 0 });
    const c2 = st.placeMedia(ib, { start: 4 });
    st.select([c1, c2]);
    h.layouts.applyLayout('tb', 0);
    h.useEditor.getState().select([]);
    h.useEditor.getState().setTime(1);
  }, { a: red, b: blue });
  const [top, bottom] = await pix([[0.5, 0.25], [0.5, 0.75]]);
  ok('split screen (top/bottom): first clip fills top, second fills bottom', top[0] > 150 && top[2] < 80 && bottom[2] > 150 && bottom[0] < 80, `${top} / ${bottom}`);
}

// ---------- 9) 브랜드 키트 ----------
if (want('brand')) {
  await fresh('9:16');
  const r = await S(async (logo) => {
    const h = window.__hanra;
    await h.brand.addBrandColor('#c9972b');
    const k = await window.api.brandLoad();
    await h.importPaths([logo], true);
    await h.brand.insertLogo(logo, 'tr');
    const p = h.useEditor.getState().project;
    const lc = p.tracks.find((t) => t.name === '로고')?.clips[0];
    return { saved: k.colors.includes('#c9972b'), logo: !!lc, x: lc?.transform.x, y: lc?.transform.y, dur: lc?.duration, total: h.useEditor.getState().duration() };
  }, red);
  ok('brand kit: colour persisted to disk, logo placed top-right for the whole video', r.saved && r.logo && r.x > 0.8 && r.y < 0.2 && Math.abs(r.dur - r.total) < 0.01, JSON.stringify(r));
}

// ---------- 10) 가사 자막 ----------
if (want('lyrics')) {
  await fresh('9:16');
  const r = await S(async (v) => {
    const h = window.__hanra;
    await h.importPaths([v], true);
    await h.pro.lyricCaptions();
    const caps = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.caption);
    return { n: caps.length, text: caps.map((c) => c.text).join(' '), preset: caps[0]?.preset };
  }, join(fx, 'filler.mp4'));
  ok('lyrics captions: vocals isolated then transcribed into karaoke captions', r.n >= 2 && /스쿼트/.test(r.text) && r.preset === 'karaoke', `${r.n} lines "${r.text.slice(0, 50)}"`);
}

// ---------- 11) 멀티캠 ----------
if (want('multicam')) {
  await fresh('16:9');
  const r = await S(async ({ a, b }) => {
    const h = window.__hanra;
    const [ia, ib] = await h.importPaths([a, b]);
    const st = h.useEditor.getState();
    const voice = st.project.tracks.find((t) => t.role === 'voice');
    const c1 = st.placeMedia(ia, { start: 0 });
    const ov = st.project.tracks.find((t) => t.name === '오버레이');
    const c2 = st.placeMedia(ib, { trackId: ov.id, start: 3 });
    void voice;
    st.select([c1, c2]);
    await h.pro.createMulticam();
    const mc = h.useEditor.getState().project.multicam;
    h.useEditor.getState().setTime(3);
    h.pro.switchAngle(1);
    const p = h.useEditor.getState().project;
    const main = p.tracks.find((t) => t.role === 'main').clips;
    const audio = p.tracks.find((t) => t.role === 'voice').clips.find((c) => c.name === '멀티캠 소리');
    const second = main.find((c) => c.name === '앵글 2');
    return { angles: mc?.angles.length, bStart: mc?.angles[1]?.start, main: main.length, secondIn: second?.in, secondStart: second?.start, audio: !!audio };
  }, { a: camA, b: camB });
  // camB 는 원본 1.5초부터 → 소리로 맞추면 1.5초에 놓이고, 타임라인 3초 = camB 원본 1.5초
  ok('multicam: angles synced by sound (B lands at 1.5s)', r.angles === 2 && Math.abs(r.bStart - 1.5) < 0.15, JSON.stringify(r));
  ok('multicam: switching angle at 3s cuts to camera B at the matching source time, audio kept', r.main === 2 && Math.abs(r.secondStart - 3) < 0.05 && Math.abs(r.secondIn - 1.5) < 0.15 && r.audio, `in ${r.secondIn?.toFixed(2)}`);
}

// ---------- 12) XML 가져오기 ----------
if (want('xml')) {
  // 프리미어처럼 file://localhost/… (윈도우는 file://localhost/D:/… — 경로 구분자 \ 도 URL 로 바르게)
  const url = (p) => pathToFileURL(p).href.replace(/^file:\/\/\//, 'file://localhost/');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE xmeml><xmeml version="5"><sequence><name>XML 테스트</name><rate><timebase>30</timebase><ntsc>FALSE</ntsc></rate>
<media><video><format><samplecharacteristics><width>1920</width><height>1080</height></samplecharacteristics></format>
<track><clipitem id="c1"><name>talk</name><start>0</start><end>90</end><in>30</in><out>120</out><file id="f1"><pathurl>${url(talk)}</pathurl></file></clipitem>
<clipitem id="c2"><name>talk2</name><start>90</start><end>150</end><in>300</in><out>360</out><file id="f1"/></clipitem></track>
<track><clipitem id="c3"><name>red</name><start>30</start><end>75</end><in>0</in><out>45</out><file id="f2"><pathurl>${url(red)}</pathurl></file></clipitem></track></video>
<audio><track><clipitem id="a1"><start>0</start><end>90</end><in>30</in><out>120</out><file id="f1"/></clipitem></track></audio></media></sequence></xmeml>`;
  const fcp = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE fcpxml><fcpxml version="1.10"><resources><format id="r1" frameDuration="1/30s" width="1080" height="1920"/>
<asset id="r2" src="${url(talk)}" start="0s" duration="20s" hasVideo="1" hasAudio="1"/><asset id="r3" src="${url(red)}" start="0s" duration="0s" hasVideo="1"/></resources>
<library><event><project name="FCP 테스트"><sequence format="r1"><spine>
<asset-clip ref="r2" offset="0s" start="2s" duration="3s" name="a"><asset-clip ref="r3" lane="1" offset="3s" start="0s" duration="1s" name="logo"/></asset-clip>
<gap offset="3s" start="0s" duration="1s"/><asset-clip ref="r2" offset="4s" start="10s" duration="2s" name="b"/></spine></sequence></project></event></library></fcpxml>`;
  const r = await S(
    async ({ xml, fcp }) => {
      const h = window.__hanra;
      const res = {};
      await h.xmlImport.importTimelineXml(xml);
      let p = h.useEditor.getState().project;
      let main = p.tracks.find((t) => t.role === 'main').clips;
      res.x = { w: p.width, main: main.map((c) => [c.start, +c.in.toFixed(2), +c.duration.toFixed(2)]), over: p.tracks.filter((t) => t.kind === 'video' && t.role !== 'main').flatMap((t) => t.clips.map((c) => [c.start, c.duration])), audio: p.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips).length, mutedVideo: main[0]?.muted };
      await h.xmlImport.importTimelineXml(fcp);
      p = h.useEditor.getState().project;
      main = p.tracks.find((t) => t.role === 'main').clips;
      res.f = { w: p.width, h: p.height, main: main.map((c) => [c.start, c.in, c.duration]), over: p.tracks.filter((t) => t.kind === 'video' && t.role !== 'main').flatMap((t) => t.clips.map((c) => [c.start, c.duration])) };
      return res;
    },
    { xml, fcp },
  );
  ok('XML (Premiere/xmeml): clips, in-points, upper track and separate audio imported', r.x.w === 1920 && JSON.stringify(r.x.main) === '[[0,1,3],[3,10,2]]' && JSON.stringify(r.x.over) === '[[1,1.5]]' && r.x.audio === 1 && r.x.mutedVideo, JSON.stringify(r.x));
  ok('FCPXML (Final Cut): spine clips, gap and connected clip placed', r.f.w === 1080 && JSON.stringify(r.f.main) === '[[0,2,3],[4,10,2]]' && JSON.stringify(r.f.over) === '[[1,1]]', JSON.stringify(r.f));
}

// ---------- 13) 물체 오리기 ----------
if (want('cutout')) {
  await fresh('1:1');
  await S(async (img) => {
    const h = window.__hanra;
    await h.importPaths([img], true);
    const st = h.useEditor.getState();
    const c = st.project.tracks.find((t) => t.role === 'main').clips[0];
    st.updateClip(c.id, { fit: 'contain' }, false);
    st.setTime(0.3);
    h.cutout.startCutoutPick(c.id);
    const p = h.useEditor.getState().project;
    await h.cutout.pickCutoutAt(p.width * 0.5, p.height * 0.5); // 원 가운데
    h.useEditor.getState().select([]);
    h.useEditor.getState().setTime(0.31);
  }, circle);
  await new Promise((r) => setTimeout(r, 1500));
  await S(() => window.__hanra.useEditor.getState().setTime(0.32));
  const [center, bgArea] = await pix([[0.5, 0.5], [0.12, 0.5]]);
  ok('object cutout: clicked circle kept, surrounding grey removed', center[0] > 180 && center[1] < 80 && bgArea[0] < 30 && bgArea[1] < 30, `${center} / ${bgArea}`);
}

// ---------- 14) 입체 사진 ----------
if (want('depth')) {
  await fresh('1:1');
  const r = await S(async (img) => {
    const h = window.__hanra;
    await h.importPaths([img], true);
    const st = h.useEditor.getState();
    const c = st.project.tracks.find((t) => t.role === 'main').clips[0];
    const map = await window.api.depthMap('depth-test', st.project.media[c.mediaId].path);
    st.updateClip(c.id, { depth3d: { map, motion: 'zoomIn', amount: 1.5 }, duration: 4 }, false);
    st.select([]);
    return map;
  }, face);
  const dm = execFileSync(FF, ['-v', 'error', '-i', r, '-vf', 'scale=9:9', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  const centreD = dm[4 * 9 + 4];
  const cornerD = (dm[0] + dm[8] + dm[72] + dm[80]) / 4;
  await S(() => window.__hanra.useEditor.getState().setTime(0.02));
  const a = await pix([[0.5, 0.35], [0.5, 0.6], [0.3, 0.5]]);
  await S(() => window.__hanra.useEditor.getState().setTime(3.9));
  const b = await pix([[0.5, 0.35], [0.5, 0.6], [0.3, 0.5]]);
  const diff = a.reduce((s, p, i) => s + Math.abs(p[0] - b[i][0]) + Math.abs(p[1] - b[i][1]) + Math.abs(p[2] - b[i][2]), 0);
  ok('3D photo: depth map puts the face nearer than the corners', centreD > cornerD + 30, `centre ${centreD} vs corners ${cornerD.toFixed(0)}`);
  ok('3D photo: picture moves over time (zoom-in parallax)', diff > 40, `pixel change ${diff}`);
}

// ---------- 15) 6갈래 음원 분리 ----------
if (want('stems') && existsSync(song)) {
  await fresh('16:9');
  const r = await S(async (a) => {
    const h = window.__hanra;
    await h.importPaths([a], true);
    const st = h.useEditor.getState();
    const c = st.project.tracks.flatMap((t) => t.clips)[0];
    st.select([c.id]);
    await h.pro.separateStems6();
    const p = h.useEditor.getState().project;
    return { tracks: p.tracks.filter((t) => ['보컬', '드럼', '베이스', '기타', '피아노', '나머지 악기'].includes(t.name)).map((t) => t.name), muted: p.tracks.flatMap((t) => t.clips).find((x) => x.id === c.id)?.muted };
  }, song);
  ok('6-stem separation: rock song split into vocals·drums·bass·guitar tracks, original muted', ['보컬', '드럼', '베이스', '기타'].every((n) => r.tracks.includes(n)) && r.muted, r.tracks.join('·'));
}

// ---------- 16) AI 자동 포장 ----------
if (want('package')) {
  await fresh('9:16');
  const r = await S(async (v) => {
    const h = window.__hanra;
    await h.importPaths([v], true);
    const st = h.useEditor.getState();
    const c = st.project.tracks.find((t) => t.role === 'main').clips[0];
    st.select([c.id]);
    st.setTime(c.duration / 2);
    st.splitAt(c.duration / 2);
    st.select([]);
    await h.pro.aiPackage({ bgmCat: 'upbeat' });
    const p = h.useEditor.getState().project;
    const all = p.tracks.flatMap((t) => t.clips);
    const bgm = p.tracks.find((t) => t.role === 'bgm').clips;
    const end = h.useEditor.getState().duration();
    return { caps: all.filter((x) => x.caption).length, kw: all.filter((x) => x.caption && x.words?.some((w) => w.emph)).length, hook: all.find((x) => x.name === 'template-hook')?.text, sfx: all.filter((x) => x.name === 'AI 포장 효과음').length, bgmEnd: Math.max(...bgm.map((x) => x.start + x.duration)), bgmFade: bgm.at(-1)?.fadeOut, end, duck: p.ducking?.enabled, emoji: all.filter((x) => x.name === 'AI 이모지').length };
  }, talk);
  ok('AI packaging: captions + keywords + hook + whoosh at cut + emoji', r.caps > 2 && r.kw > 0 && r.hook && r.sfx >= 1 && r.emoji >= 1, JSON.stringify({ caps: r.caps, kw: r.kw, hook: r.hook, sfx: r.sfx, emoji: r.emoji }));
  ok('AI packaging: music trimmed to the video end with fade-out, ducking on', Math.abs(r.bgmEnd - r.end) < 0.05 && r.bgmFade > 0.5 && r.duck, `bgm end ${r.bgmEnd.toFixed(2)} / video ${r.end.toFixed(2)} · fade ${r.bgmFade}`);
}

ok('no renderer errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const fail = results.filter((r) => !r.pass);
console.log(`\n${results.length - fail.length}/${results.length} passed · ${lap()}`);
process.exit(fail.length ? 1 : 0);
