// 기능 전수 검증: 모든 전환·효과·필터·텍스트 애니메이션이 오류 없이 그려지는지, AI·오디오 기능이 실제로 동작하는지
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const media = join(root, 'test-media');
const out = join(media, 'out');
mkdirSync(out, { recursive: true });
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
await S(() => window.__hanra.useEditor.getState().load(window.__hanra.useEditor.getState().project));

// ---------- 원클릭 숏츠(가로 영상 → 세로 숏츠) ----------
await S(async (p) => {
  const st = window.__hanra.useEditor.getState();
  st.setAspect('16:9');
  await window.__hanra.importPaths(p, true);
}, [join(media, 'talk_landscape.mp4')]);
const t0 = Date.now();
await S(async () => window.__hanra.actions.autoShorts('karaoke'));
const shorts = await S(() => {
  const p = window.__hanra.useEditor.getState().project;
  const main = p.tracks.find((t) => t.role === 'main');
  return {
    w: p.width,
    h: p.height,
    pieces: main.clips.length,
    reframe: main.clips.every((c) => c.reframe?.length > 0 && c.fit === 'cover'),
    caps: p.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.caption)).length,
    hook: p.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.preset === 'hook')).map((c) => c.text),
    duck: p.ducking.enabled,
    // 무음 자르기로 생긴 조각 경계에서 자막이 두 번 나오거나 겹치면 안 된다
    capDup: (() => {
      const caps = p.tracks.flatMap((t) => t.clips.filter((c) => c.type === 'text' && c.caption)).sort((a, b) => a.start - b.start);
      let bad = 0;
      for (let i = 1; i < caps.length; i++) if (caps[i].text === caps[i - 1].text || caps[i].start < caps[i - 1].start + caps[i - 1].duration - 1e-3) bad++;
      return bad;
    })(),
  };
});
ok('auto shorts: switched to 9:16', shorts.w === 1080 && shorts.h === 1920);
ok('auto shorts: silence cut into pieces', shorts.pieces >= 2, `${shorts.pieces}`);
ok('auto shorts: face-follow reframe on landscape source', shorts.reframe);
ok('auto shorts: captions made', shorts.caps >= 3, `${shorts.caps}`);
ok('auto shorts: no duplicated/overlapping captions across cut pieces', shorts.capDup === 0, `${shorts.capDup}`);
ok('auto shorts: hook title from first sentence', shorts.hook.length === 1 && shorts.hook[0].length > 3, JSON.stringify(shorts.hook));
ok('auto shorts: ducking on', shorts.duck, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
await S(() => window.__hanra.useEditor.getState().setTime(1.0));
await win.waitForTimeout(1200);
await win.screenshot({ path: join(out, '10-autoshorts.png') });

// ---------- 음성 변조 8종 ----------
for (const kind of ['high', 'low', 'chipmunk', 'robot', 'phone', 'megaphone', 'echo', 'hall']) {
  const r = await S(async (k) => {
    try {
      const m = Object.values(window.__hanra.useEditor.getState().project.media)[0];
      const p = await window.api.voiceFx(m.audioWav, k);
      return { ok: !!p, p };
    } catch (e) {
      return { ok: false, err: String(e) };
    }
  }, kind);
  ok(`voice fx: ${kind}`, r.ok, r.err ?? '');
}

// ---------- 잡음 제거 / TTS ----------
const dn = await S(async () => {
  const m = Object.values(window.__hanra.useEditor.getState().project.media)[0];
  return window.api.denoise(m.audioWav, 0.6);
});
ok('denoise: output file', !!dn && existsSync(dn));
const ttsPath = await S(async () => window.api.tts('피비컷 테스트 음성입니다.', 'Yuna', 190));
ok('tts: korean voice file', !!ttsPath && existsSync(ttsPath));

// ---------- 모든 전환·효과·필터·텍스트 애니메이션을 그려 본다 ----------
const sweep = await S(async () => {
  const { useEditor } = window.__hanra;
  const st = useEditor.getState();
  const p = st.project;
  const main = p.tracks.find((t) => t.role === 'main');
  const ids = main.clips.map((c) => c.id);
  const errs = [];
  const canvas = document.querySelector('.stage canvas');
  const sample = () => {
    const d = canvas.getContext('2d').getImageData(canvas.width / 2 - 40, canvas.height / 2 - 40, 80, 80).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s / (d.length / 4) / 3;
  };
  const draw = async (t) => {
    useEditor.getState().setTime(t);
    await new Promise((r) => setTimeout(r, 350));
  };
  const second = main.clips[1];
  const P = window.__hanra.presets;
  for (const tr of P.TRANSITIONS.map((x) => x.id)) {
    try {
      useEditor.getState().updateClip(second.id, { transition: { type: tr, duration: 0.6 } });
      await draw(second.start);
      if (!(sample() >= 0)) errs.push('transition ' + tr);
    } catch (e) {
      errs.push(`transition ${tr}: ${e}`);
    }
  }
  for (const fx of P.EFFECTS.map((x) => x.id)) {
    try {
      useEditor.getState().updateClip(ids[0], { effects: [{ type: fx, intensity: 0.8 }] });
      await draw(0.2);
    } catch (e) {
      errs.push(`effect ${fx}: ${e}`);
    }
  }
  for (const f of P.FILTERS.map((x) => x.id)) {
    try {
      useEditor.getState().updateClip(ids[0], { effects: [], filter: f, filterAmount: 1 });
      await draw(0.5);
    } catch (e) {
      errs.push(`filter ${f}: ${e}`);
    }
  }
  const textId = useEditor.getState().addText('애니메이션 테스트 문장', 'title-big', { start: 0, duration: 2 });
  for (const a of ['fade', 'pop', 'slideUp', 'slideDown', 'typewriter', 'bounce', 'zoom', 'blur', 'wordPop']) {
    try {
      useEditor.getState().updateClip(textId, { animIn: { type: a, duration: 0.5 }, animOut: { type: a === 'wordPop' || a === 'typewriter' ? 'fade' : a, duration: 0.3 } });
      await draw(0.25);
      await draw(1.85);
    } catch (e) {
      errs.push(`text anim ${a}: ${e}`);
    }
  }
  return { errs, luma: sample(), counts: [P.TRANSITIONS.length, P.EFFECTS.length, P.FILTERS.length, P.TEXT_ANIMS.length] };
});
ok(`render sweep: ${sweep.counts[0]} transitions · ${sweep.counts[1]} effects · ${sweep.counts[2]} filters · text anims without errors`, sweep.errs.length === 0 && sweep.counts[0] >= 25 && sweep.counts[1] >= 25 && sweep.counts[2] >= 35, sweep.errs.join(' | '));

// ---------- 크로마키 / 배경 제거 / 사진 / 역재생·배속 ----------
const comp = await S(async (paths) => {
  const { useEditor, importPaths } = window.__hanra;
  const ids = await importPaths(paths);
  const st = useEditor.getState();
  const overlay = st.project.tracks.find((t) => t.kind === 'video' && t.role !== 'main');
  const photoClip = st.placeMedia(ids[0], { trackId: overlay.id, start: 0 });
  useEditor.getState().updateClip(photoClip, { transform: { x: 0.5, y: 0.3, scale: 0.4, rotation: 8, opacity: 1 }, chroma: { color: '#00ff00', similarity: 0.35, smoothness: 0.15 } });
  const main = useEditor.getState().project.tracks.find((t) => t.role === 'main');
  useEditor.getState().updateClip(main.clips[0].id, { bgRemove: true, filter: 'none', speed: 1.5, duration: main.clips[0].duration / 1.5 });
  useEditor.getState().updateClip(main.clips[1].id, { reverse: true });
  useEditor.getState().setTime(0.6);
  await new Promise((r) => setTimeout(r, 2500)); // 세그멘터 첫 로드
  useEditor.getState().setTime(0.7);
  await new Promise((r) => setTimeout(r, 800));
  return { photoClip };
}, [join(media, 'photo.jpg')]);
ok('composite: photo overlay placed', !!comp.photoClip);
await win.screenshot({ path: join(out, '11-composite.png') });

// ---------- 내보내기(1080p) ----------
const outPath = join(out, 'features.mp4');
if (existsSync(outPath)) rmSync(outPath);
const te = Date.now();
const expErr = await S(async (path) => {
  try {
    const p = window.__hanra.useEditor.getState().project;
    await window.__hanra.exportProject(p, { path, width: 1080, height: 1920, fps: 30, bitrate: 12e6, loudnorm: true }, () => {}, new AbortController().signal);
    return null;
  } catch (e) {
    return String(e?.message ?? e);
  }
}, outPath);
ok('export 1080p with bg removal, chroma, reverse, speed', !expErr && existsSync(outPath), expErr ?? `${((Date.now() - te) / 1000).toFixed(1)}s`);
if (existsSync(outPath)) {
  const pr = JSON.parse(execFileSync(vbin('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath]).toString());
  const v = pr.streams.find((s) => s.codec_type === 'video');
  ok('export: 1080x1920', v.width === 1080 && v.height === 1920, `${v.width}x${v.height}`);
  for (const t of [0.5, 2, 4]) execFileSync(vbin('ffmpeg'), ['-y', '-loglevel', 'error', '-ss', String(t), '-i', outPath, '-frames:v', '1', '-vf', 'scale=270:-1', join(out, `feat_${t}.png`)]);
  const vol = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', outPath, '-af', 'ebur128', '-f', 'null', '-']).stderr.toString();
  const lufs = vol.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop();
  ok('export: audio present and normalized', lufs && Math.abs(parseFloat(lufs.replace(/[^-\d.]/g, '')) + 14) < 2.5, lufs);
}

const real = errors.filter((e) => !/DevTools|Autofill|GPU stall|WebGL|INFO:/.test(e));
ok('no renderer errors', real.length === 0, real.slice(0, 6).join(' | '));
await app.close();
const fails = results.filter((r) => !r.pass);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
process.exit(fails.length ? 1 : 0);
