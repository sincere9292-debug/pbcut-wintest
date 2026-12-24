// 내보내기 확장 검증(캡컷 9.8 8K·ProRes 4444 알파·HEVC 알파/10비트·HDR + 프로 편집기 수준):
// 각 형식으로 짧게 내보내 ffprobe 로 코덱·픽셀 형식·fps(30000/1001 등)·색 메타데이터·자막 트랙을 확인하고,
// 투명 배경의 빈 곳 알파=0·도형 알파=255, HDR 의 흰색 코드값(HLG 75%·PQ 203니트), 비트레이트·음량 기준이 실제로 결과를 바꾸는지,
// 대기열 3개가 차례로 끝나는지·취소, XML(xmeml·FCPXML) 내보내기→가져오기 왕복 후 클립 수·시작·길이·in 이 같은지 잰다.
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const media = join(root, 'test-media');
const out = join(media, 'out', 'export2');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const FP = vbin('ffprobe');
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);
const probe = (f, extra = []) => JSON.parse(execFileSync(FP, ['-v', 'error', ...extra, '-show_entries', 'stream=codec_type,codec_name,profile,pix_fmt,r_frame_rate,width,height,color_transfer,color_primaries,color_space,bit_rate:stream_tags:format=duration,bit_rate', '-of', 'json', f]).toString());
const vstream = (j) => j.streams.find((s) => s.codec_type === 'video') ?? {};
/** 한 프레임을 원시 픽셀로(vp9 알파는 libvpx 디코더로 읽어야 알파가 나온다) */
const frameRaw = (f, pix, t = 0.5, dec = []) => spawnSync(FF, ['-v', 'error', ...dec, '-ss', String(t), '-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', pix, '-'], { maxBuffer: 1 << 30 }).stdout;
const alphaAt = (buf, W, x, y) => buf[(y * W + x) * 4 + 3];
const loudness = (f) => +(spawnSync(FF, ['-hide_banner', '-i', f, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/Summary:[\s\S]*?I:\s+(-?[\d.]+) LUFS/)?.[1] ?? NaN);

const app = await electron.launch(launchOpts({ env: { ...process.env, ELECTRON_RENDERER_URL: '' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app', { timeout: 20000 });
const S = (fn, arg) => win.evaluate(fn, arg);
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

// ---------- 재료: 16:9 · 메인 영상(소리 있음) + 가운데 노란 사각형(400×400) + 자막 2개 ----------
await S(async (paths) => {
  const h = window.__hanra;
  const st = h.useEditor.getState();
  st.setAspect('16:9');
  st.commit((p) => {
    p.tracks.forEach((t) => (t.clips = []));
    p.background = { mode: 'color', color: '#000000', blur: 40 };
    p.fps = 30;
  });
  await h.importPaths(paths, false);
  const P = () => h.useEditor.getState().project;
  const talk = Object.values(P().media).find((m) => m.name.startsWith('talk'));
  const main = P().tracks.find((t) => t.role === 'main');
  const id = h.useEditor.getState().placeMedia(talk.id, { trackId: main.id, start: 0 });
  h.useEditor.getState().updateClip(id, { in: 2, duration: 3 }, false);
  h.useEditor.getState().setTime(0);
  const sid = h.shapes.addShape('rect', { w: 400, h: 400, fill: { type: 'solid', color: '#ffd60a', opacity: 1 }, stroke: { color: '#000', width: 0, dash: 'solid' }, shadow: undefined });
  h.useEditor.getState().updateClip(sid, { start: 0, duration: 3, animIn: { type: 'none', duration: 0.1 }, animOut: { type: 'none', duration: 0.1 } }, false);
  const cap = P().tracks.find((t) => t.role === 'caption') ?? P().tracks.find((t) => t.kind === 'text');
  for (const [t, d, txt] of [[0.2, 1, '첫 번째 자막'], [1.4, 1.2, '두 번째 자막']]) {
    const c = h.useEditor.getState().addText(txt, 'basic', { start: t, duration: d, trackId: cap.id });
    h.useEditor.getState().updateClip(c, { caption: true, transform: { x: 0.5, y: 0.84, scale: 1, rotation: 0, opacity: 1 } }, false);
  }
}, [join(media, 'talk_landscape.mp4'), join(media, 'music.mp3'), join(media, 'vertical.mp4')]);

/** 내보내기 한 번: variant 'full'(영상 포함) · 'gfx'(영상 빼고 도형·자막만) · 'white'(gfx + 흰 배경) */
const exp = (name, patch, variant = 'full') =>
  S(
    async ({ path, patch, variant }) => {
      const h = window.__hanra;
      const p = structuredClone(h.useEditor.getState().project);
      if (variant !== 'full') p.tracks.forEach((t) => (t.clips = t.clips.filter((c) => c.type !== 'media')));
      if (variant === 'white') p.background = { mode: 'color', color: '#ffffff', blur: 0 };
      const phases = new Set();
      try {
        await h.exportProject(p, { path, width: 640, height: 360, fps: 30, bitrate: 4e6, loudnorm: false, range: { a: 0, b: 1.5 }, ...patch }, (pr) => phases.add(pr.phase), new AbortController().signal);
        return { ok: true, phases: [...phases] };
      } catch (e) {
        return { ok: false, err: String(e.message ?? e), phases: [...phases] };
      }
    },
    { path: join(out, name), patch, variant },
  );

// ---------- 1) ffmpeg 형식: 코덱·픽셀 형식·fps ----------
if (want('formats')) {
  const cases = [
    ['prores422hq.mov', { format: 'prores422hq', fps: 25 }, 'full', (v) => v.codec_name === 'prores' && v.profile === 'HQ' && v.pix_fmt === 'yuv422p10le' && v.r_frame_rate === '25/1' && v.color_transfer === 'bt709'],
    ['hevc10_2997.mp4', { format: 'hevc10', fps: 30000 / 1001 }, 'full', (v) => v.codec_name === 'hevc' && v.pix_fmt === 'yuv420p10le' && v.r_frame_rate === '30000/1001' && /Main 10/.test(v.profile)],
    ['av1_23976.mp4', { format: 'av1', fps: 24000 / 1001 }, 'full', (v) => v.codec_name === 'av1' && v.pix_fmt === 'yuv420p10le' && v.r_frame_rate === '24000/1001'],
    ['vp9_50.webm', { format: 'vp9', fps: 50 }, 'full', (v) => v.codec_name === 'vp9' && v.r_frame_rate === '50/1'],
  ];
  for (const [file, patch, variant, check] of cases) {
    const r = await exp(file, patch, variant);
    const j = r.ok ? probe(join(out, file)) : { streams: [] };
    const v = vstream(j);
    const a = j.streams.find((s) => s.codec_type === 'audio');
    ok(`${file}: ${v.codec_name}/${v.profile ?? ''} ${v.pix_fmt} ${v.r_frame_rate} + 소리 ${a?.codec_name ?? '없음'}`, r.ok && check(v) && !!a, r.ok ? JSON.stringify({ trc: v.color_transfer, dur: j.format?.duration }) : r.err);
  }
  console.log('형식', lap());
}

// ---------- 2) 브라우저 인코더 경로의 새 fps(59.94·23.976) ----------
if (want('fps')) {
  for (const [file, fps, want] of [['avc_5994.mp4', 60000 / 1001, '60000/1001'], ['avc_23976.mp4', 24000 / 1001, '24000/1001'], ['hevc_25.mp4', 25, '25/1']]) {
    const r = await exp(file, { format: file.startsWith('hevc') ? 'hevc' : 'avc', fps });
    const v = r.ok ? vstream(probe(join(out, file))) : {};
    ok(`WebCodecs ${file}: r_frame_rate ${v.r_frame_rate}`, r.ok && v.r_frame_rate === want, r.err ?? v.codec_name);
  }
  console.log('fps', lap());
}

// ---------- 3) 투명 배경: 빈 곳 알파 0 · 도형 알파 255 (양성 대조: 투명 끄면 빈 곳도 255) ----------
if (want('alpha')) {
  for (const [file, patch, dec, wantPix] of [
    ['prores4444_alpha.mov', { format: 'prores4444', transparent: true }, [], /^yuva444p1[02]le$/],
    ['vp9_alpha.webm', { format: 'vp9', transparent: true }, ['-c:v', 'libvpx-vp9'], /^yuva420p$/],
  ]) {
    const r = await exp(file, patch, 'gfx');
    const f = join(out, file);
    const v = r.ok ? vstream(probe(f, dec)) : {};
    const buf = r.ok ? frameRaw(f, 'rgba', 0.5, dec) : Buffer.alloc(0);
    const corner = alphaAt(buf, 640, 5, 5);
    const edge = alphaAt(buf, 640, 100, 180); // 도형 바깥(가로 가운데 줄)
    const center = alphaAt(buf, 640, 320, 180);
    const shape = buf.length ? [buf[(180 * 640 + 320) * 4], buf[(180 * 640 + 320) * 4 + 1], buf[(180 * 640 + 320) * 4 + 2]] : [];
    ok(`${file}: ${v.pix_fmt} · 빈 곳 알파 ${corner}/${edge} · 도형 알파 ${center} (색 ${shape})`, r.ok && wantPix.test(v.pix_fmt ?? '') && corner === 0 && edge === 0 && center === 255 && shape[0] > 200 && shape[2] < 80, r.err ?? JSON.stringify(v.tags ?? {}));
  }
  const r = await exp('prores4444_opaque.mov', { format: 'prores4444', transparent: false }, 'gfx');
  const buf = r.ok ? frameRaw(join(out, 'prores4444_opaque.mov'), 'rgba') : Buffer.alloc(0);
  const v = r.ok ? vstream(probe(join(out, 'prores4444_opaque.mov'))) : {};
  ok(`양성 대조: 투명 끄면 빈 곳 알파 ${alphaAt(buf, 640, 5, 5)} (${v.pix_fmt})`, r.ok && alphaAt(buf, 640, 5, 5) === 255 && !/^yuva/.test(v.pix_fmt ?? ''), r.err);
  // H.264 는 알파를 못 담는다: transparent 를 줘도 배경이 칠해져야(검게 빠지지 않음 — 흰 배경이 흰색으로)
  const r2 = await exp('avc_transparent_ignored.mp4', { format: 'avc', transparent: true }, 'white');
  const b2 = r2.ok ? frameRaw(join(out, 'avc_transparent_ignored.mp4'), 'rgba') : Buffer.alloc(0);
  ok(`알파 못 담는 형식(H.264)은 배경색 유지: 모서리 ${b2.length ? b2[(5 * 640 + 5) * 4] : '?'}`, r2.ok && b2[(5 * 640 + 5) * 4] > 240, r2.err);
  console.log('알파', lap());
}

// ---------- 4) HDR: 색 메타데이터 + 실제 변환(흰색 코드값) ----------
if (want('hdr')) {
  const y10 = (f) => {
    const b = frameRaw(f, 'yuv420p10le');
    return b.length ? b.readUInt16LE((5 * 640 + 5) * 2) : -1;
  };
  const sdr = await exp('sdr_white_hevc10.mp4', { format: 'hevc10' }, 'white');
  const ySdr = sdr.ok ? y10(join(out, 'sdr_white_hevc10.mp4')) : -1;
  for (const [file, fmt, trc, lo, hi] of [['hlg.mp4', 'hlg', 'arib-std-b67', 700, 740], ['pq.mp4', 'pq', 'smpte2084', 555, 590]]) {
    const r = await exp(file, { format: fmt }, 'white');
    const f = join(out, file);
    const v = r.ok ? vstream(probe(f)) : {};
    const y = r.ok ? y10(f) : -1;
    let side = '';
    if (r.ok && fmt === 'pq') side = execFileSync(FP, ['-v', 'error', '-select_streams', 'v', '-read_intervals', '%+#1', '-show_frames', '-show_entries', 'frame=side_data_list', '-of', 'json', f]).toString();
    const md = fmt !== 'pq' || (/Mastering display/i.test(side) && /Content light level/i.test(side));
    ok(`${file}: ${v.pix_fmt} · ${v.color_primaries}/${v.color_transfer}/${v.color_space} · 흰색 Y=${y} (SDR ${ySdr})${fmt === 'pq' ? ` · HDR10 정적 메타데이터 ${md ? '있음' : '없음'}` : ''}`, r.ok && v.pix_fmt === 'yuv420p10le' && v.color_transfer === trc && v.color_primaries === 'bt2020' && y >= lo && y <= hi && ySdr > 900 && md, r.err);
  }
  console.log('HDR', lap());
}

// ---------- 5) 8K: 하드웨어 인코더가 못 하면 ffmpeg 로 자동 전환 ----------
if (want('8k')) {
  const r = await exp('avc_8k.mp4', { format: 'avc', width: 7680, height: 4320, bitrate: 80e6, range: { a: 0, b: 0.2 } });
  const v = r.ok ? vstream(probe(join(out, 'avc_8k.mp4'))) : {};
  const viaFf = (r.phases ?? []).some((p) => /ffmpeg/.test(p));
  ok(`8K H.264: ${v.width}×${v.height} ${v.codec_name} (${viaFf ? '하드웨어 불가 → ffmpeg 소프트웨어' : '하드웨어'})`, r.ok && v.width === 7680 && v.height === 4320 && v.codec_name === 'h264', r.err);
  console.log('8K', lap());
}

// ---------- 6) 비트레이트 직접 입력이 실제 용량을 바꾼다 ----------
if (want('bitrate')) {
  const lo = await exp('br_2m.mp4', { format: 'avc', bitrate: 1.5e6, range: { a: 0, b: 3 } });
  const hi = await exp('br_12m.mp4', { format: 'avc', bitrate: 12e6, range: { a: 0, b: 3 } });
  const bl = lo.ok ? +vstream(probe(join(out, 'br_2m.mp4'))).bit_rate : 0;
  const bh = hi.ok ? +vstream(probe(join(out, 'br_12m.mp4'))).bit_rate : 0;
  ok(`비트레이트 1.5→12Mbps: 실측 ${(bl / 1e6).toFixed(2)} → ${(bh / 1e6).toFixed(2)}Mbps`, lo.ok && hi.ok && bh / bl > 1.5 && bl < 2.2e6, lo.err ?? hi.err);
}

// ---------- 7) 플랫폼 프리셋(인스타 피드 4:5): 해상도·fps·음량 기준 + 비율 다르면 가운데 맞춤 ----------
if (want('preset')) {
  const pr = await S(() => window.__hanra.exportFormats.PLATFORM_PRESETS.find((p) => p.id === 'feed45'));
  const r = await exp('preset_feed45.mp4', { format: pr.format, width: pr.w, height: pr.h, fps: pr.fps, bitrate: pr.mbps * 1e6, loudnorm: true, lufs: pr.lufs, range: { a: 0, b: 3 } });
  const f = join(out, 'preset_feed45.mp4');
  const v = r.ok ? vstream(probe(f)) : {};
  const buf = r.ok ? frameRaw(f, 'rgba', 1) : Buffer.alloc(0);
  const top = buf.length ? buf[(20 * pr.w + 540) * 4] + buf[(20 * pr.w + 540) * 4 + 1] : -1; // 위 여백(검은 배경)
  const mid = buf.length ? buf[(675 * pr.w + 540) * 4] + buf[(675 * pr.w + 540) * 4 + 1] : -1; // 가운데(노란 사각형)
  const L = r.ok ? loudness(f) : NaN;
  ok(`프리셋 인스타 피드: ${v.width}×${v.height} ${v.r_frame_rate} · 위 여백 ${top} · 가운데 ${mid} · 음량 ${L} LUFS(목표 ${pr.lufs})`, r.ok && v.width === 1080 && v.height === 1350 && v.r_frame_rate === '30/1' && top < 30 && mid > 300 && Math.abs(L - pr.lufs) < 1.5, r.err);
  // 양성 대조: 음량 기준을 -23 으로 바꾸면 결과도 -23 근처(ffmpeg 경로도 같은 규칙)
  const r2 = await exp('lufs23_hevc10.mp4', { format: 'hevc10', loudnorm: true, lufs: -23, range: { a: 0, b: 3 } });
  const L2 = r2.ok ? loudness(join(out, 'lufs23_hevc10.mp4')) : NaN;
  ok(`음량 기준 -23 LUFS(ffmpeg 경로): 실측 ${L2}`, r2.ok && Math.abs(L2 + 23) < 1.5, r2.err);
  console.log('프리셋', lap());
}

// ---------- 8) 자막: MP4 소프트 자막 트랙(mov_text) + SRT 파일 ----------
if (want('subs')) {
  for (const [file, fmt, codec] of [['subs_avc.mp4', 'avc', 'mov_text'], ['subs_hevc10.mp4', 'hevc10', 'mov_text'], ['subs_vp9.webm', 'vp9', 'webvtt']]) {
    const r = await exp(file, { format: fmt, range: { a: 0, b: 3 }, subs: { soft: true, sidecar: true } });
    const f = join(out, file);
    const j = r.ok ? probe(f) : { streams: [] };
    const s = j.streams.find((x) => x.codec_type === 'subtitle');
    // mov_text 는 자막 사이 빈 구간도 빈 표본으로 들어가므로 글자가 있는 자막만 센다
    const n = s ? execFileSync(FF, ['-v', 'error', '-i', f, '-map', '0:s:0', '-f', 'srt', '-']).toString().split(/\n\s*\n/).filter((b) => /-->[^\n]*\n\s*\S/.test(b)).length : 0;
    const srtPath = f.replace(/\.\w+$/, '.srt');
    const srt = existsSync(srtPath) ? readFileSync(srtPath, 'utf8') : '';
    const blocks = srt.split(/\n\s*\n/).filter((b) => b.includes('-->'));
    ok(`${file}: 자막 트랙 ${s?.codec_name ?? '없음'}(${s?.tags?.language ?? ''}) 자막 ${n}개 · SRT ${blocks.length}개 「${blocks[1]?.split('\n')[2] ?? ''}」 ${blocks[1]?.split('\n')[1] ?? ''}`, r.ok && s?.codec_name === codec && +n === 2 && blocks.length === 2 && blocks[1].includes('00:00:01,400 --> 00:00:02,600') && blocks[1].includes('두 번째 자막'), r.err);
  }
  // 범위 내보내기: 자막 시각이 범위 시작 기준으로 당겨진다
  const r = await exp('subs_range.mp4', { format: 'avc', range: { a: 1, b: 3 }, subs: { sidecar: true } });
  const srt = r.ok ? readFileSync(join(out, 'subs_range.srt'), 'utf8') : '';
  ok(`범위(1~3초) SRT 시각 이동: ${srt.split('\n').filter((l) => l.includes('-->')).join(' | ')}`, r.ok && srt.includes('00:00:00,000 --> 00:00:00,200') && srt.includes('00:00:00,400 --> 00:00:01,600'), r.err);
  console.log('자막', lap());
}

// ---------- 9) 대기열: 3개가 순서대로 끝나고, 취소가 되고, 취소 뒤에도 다음 작업이 돈다 ----------
if (want('queue')) {
  const r = await S(
    async ({ dir }) => {
      const h = window.__hanra;
      const q = h.exportQueue.useExportQueue.getState();
      q.clearDone();
      const p = h.useEditor.getState().project;
      const base = { width: 480, height: 270, fps: 30, bitrate: 3e6, loudnorm: false, range: { a: 0, b: 1 } };
      const ids = [
        q.add(p, { ...base, path: `${dir}/q1.mp4`, format: 'avc' }, 'q1'),
        q.add(p, { ...base, path: `${dir}/q2.mov`, format: 'prores422hq' }, 'q2'),
        q.add(p, { ...base, path: `${dir}/q3.webm`, format: 'vp9' }, 'q3'),
      ];
      const waitingAtStart = h.exportQueue.useExportQueue.getState().jobs.filter((j) => j.status === 'wait').length;
      const list = await h.exportQueue.waitQueueIdle();
      // 취소: 긴 작업 2개 → 2번째(대기 중) 취소 · 1번째(진행 중) 0.4초 뒤 취소 → 그 뒤 넣은 작업은 정상 완료
      q.clearDone();
      const c1 = q.add(p, { ...base, range: { a: 0, b: 6 }, path: `${dir}/c1.mp4`, format: 'hevc10' }, 'c1');
      const c2 = q.add(p, { ...base, range: { a: 0, b: 3 }, path: `${dir}/c2.mp4`, format: 'avc' }, 'c2');
      h.exportQueue.useExportQueue.getState().cancel(c2);
      // 고정 0.4초는 빠른 맥에서 c1 이 먼저 끝나 흔들렸다 → 실제로 진행 중(인코딩 시작)이 된 뒤 취소
      for (let i = 0; i < 100; i++) { const j = h.exportQueue.useExportQueue.getState().jobs.find((x) => x.id === c1); if (j && j.status === 'run' && j.ratio > 0.06) break; await new Promise((r) => setTimeout(r, 50)); }
      h.exportQueue.useExportQueue.getState().cancel(c1);
      const c3 = q.add(p, { ...base, path: `${dir}/c3.mp4`, format: 'avc' }, 'c3');
      const list2 = await h.exportQueue.waitQueueIdle();
      return { ids, waitingAtStart, list, list2, c: [c1, c2, c3] };
    },
    { dir: out.replace(/\\/g, '/') },
  );
  const L = r.list.filter((j) => r.ids.includes(j.id));
  const seq = L.every((j, i) => i === 0 || (j.started >= L[i - 1].finished && j.started > L[i - 1].started));
  ok(`대기열 3개: ${L.map((j) => `${j.label}:${j.status}`).join(' → ')} · 넣은 직후 대기 ${r.waitingAtStart}개 · 차례 실행 ${seq}`, L.length === 3 && L.every((j) => j.status === 'done') && seq && r.waitingAtStart >= 2 && ['q1.mp4', 'q2.mov', 'q3.webm'].every((f) => existsSync(join(out, f)) && statSync(join(out, f)).size > 1000));
  const st = Object.fromEntries(r.list2.map((j) => [j.label, j.status]));
  ok(`대기열 취소: c1(진행 중)=${st.c1} · c2(대기 중)=${st.c2} · c3=${st.c3} · 취소한 파일 남지 않음`, st.c1 === 'cancel' && st.c2 === 'cancel' && st.c3 === 'done' && !existsSync(join(out, 'c1.mp4')) && !existsSync(join(out, 'c2.mp4')) && existsSync(join(out, 'c3.mp4')));
  console.log('대기열', lap());
}

// ---------- 0) 화면: 내보내기 창에 새 형식·8K·fps·프리셋·투명·자막·대기열이 있고, 고른 설정이 .hcut 에 저장되어 다시 열면 그대로 ----------
if (want('ui')) {
  await win.click('button[title="내보내기 (⌘E)"]');
  await win.waitForSelector('.modal[aria-label="내보내기"]');
  await win.evaluate(() => (document.querySelector('.modal details.adv').open = true)); // 투명·fps·자막 파일은 「고급」 안에 있다
  await win.waitForTimeout(100);
  const info = await S(() => {
    const m = document.querySelector('.modal[aria-label="내보내기"]');
    const btns = [...m.querySelectorAll('button')].map((b) => b.textContent.trim());
    const opts = [...m.querySelectorAll('select[aria-label="내보내기 형식"] option')].map((o) => o.textContent.trim());
    return { btns, opts };
  });
  const need = ['8K', '23.976', '29.97', '59.94', '25', '50', '유튜브 4K', '유튜브 1080p', '유튜브 쇼츠', '틱톡', '인스타 릴스', '인스타 피드 4:5', '대기열에 추가'];
  const needOpt = ['ProRes 422 HQ', 'ProRes 4444', 'VP9', 'HEVC 10비트', 'HLG', 'PQ', 'AV1', '프리미어 XML', '파이널컷 FCPXML'];
  const miss = [...need.filter((n) => !info.btns.includes(n)), ...needOpt.filter((n) => !info.opts.some((o) => o.includes(n)))];
  ok(`내보내기 창: 형식 ${info.opts.length}개 · 버튼(8K·fps 8종·프리셋 6종·대기열)`, miss.length === 0, miss.join(','));
  const chkDisabled = () => S(() => document.querySelector('.modal details.adv input[type=checkbox]').disabled); // 「고급」의 첫 체크박스 = 투명 배경
  const offForMp4 = await chkDisabled();
  await win.selectOption('select[aria-label="내보내기 형식"]', 'prores4444');
  const onForProres = !(await chkDisabled());
  await win.click('.modal details.adv input[type=checkbox]');
  await win.click('.modal button:text-is("8K")');
  await win.click('.modal button:text-is("59.94")');
  const hint = await S(() => document.querySelector('.modal').textContent.match(/\d+×\d+ · [\d.]+fps · [^·]+/)?.[0]);
  await win.click('.modal button:text-is("닫기")');
  const saved = await S(() => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const json = JSON.stringify(p); // .hcut 저장 내용 그대로
    h.useEditor.getState().load(JSON.parse(json), null);
    return h.useEditor.getState().project.exportPrefs;
  });
  await win.click('button[title="내보내기 (⌘E)"]');
  await win.waitForSelector('.modal[aria-label="내보내기"]');
  const re = await S(() => {
    const m = document.querySelector('.modal[aria-label="내보내기"]');
    const pressed = [...m.querySelectorAll('button[aria-pressed=true]')].map((b) => b.textContent.trim());
    return { fmt: m.querySelector('select').value, pressed, alpha: m.querySelector('details.adv input[type=checkbox]').checked };
  });
  await win.click('.modal button:text-is("닫기")');
  ok(`투명 배경 칸: MP4 에선 꺼짐(${offForMp4}) · ProRes 4444 에선 켜짐(${onForProres}) · 안내 「${hint}」`, offForMp4 && onForProres && /^7680×4320 · 59\.94fps/.test(hint ?? ''));
  ok(`설정이 프로젝트에 저장·복원: ${JSON.stringify(saved)} → 다시 연 창 ${re.fmt} ${re.pressed.join('/')} 투명 ${re.alpha}`, saved?.format === 'prores4444' && saved?.res === '4320' && saved?.transparent === true && Math.abs(saved?.fps - 60000 / 1001) < 1e-6 && re.fmt === 'prores4444' && re.pressed.includes('8K') && re.pressed.includes('59.94') && re.alpha);
  // 정리: 다음 검사에 영향 없게 설정 지우기
  await S(() => window.__hanra.useEditor.setState((s) => ({ project: { ...s.project, exportPrefs: undefined } })));
}

// ---------- 10) 타임라인 XML 왕복(xmeml·FCPXML, 30fps·29.97fps) ----------
if (want('xml')) {
  for (const fps of [30, 30000 / 1001]) {
    const r = await S(
      async ({ fps }) => {
        const h = window.__hanra;
        const st = h.useEditor.getState();
        st.commit((p) => {
          p.tracks.forEach((t) => (t.clips = []));
          p.fps = fps;
        });
        const P = () => h.useEditor.getState().project;
        const m = (n) => Object.values(P().media).find((x) => x.name.startsWith(n));
        const main = P().tracks.find((t) => t.role === 'main');
        const place = (mediaId, trackId, start, inn, dur) => {
          const id = h.useEditor.getState().placeMedia(mediaId, { trackId, start });
          h.useEditor.getState().updateClip(id, { in: inn, duration: dur }, false);
        };
        place(m('talk').id, main.id, 0, 2, 3);
        place(m('talk').id, main.id, 3.5, 6, 2);
        h.useEditor.getState().addTrack('video', '오버레이');
        const over = P().tracks.find((t) => t.kind === 'video' && t.role !== 'main' && t.name === '오버레이');
        place(m('vertical').id, over.id, 1, 0.5, 2);
        const bgm = P().tracks.find((t) => t.role === 'bgm');
        place(m('music').id, bgm.id, 0.5, 1, 5);
        const src = structuredClone(P());
        const r3 = (x) => Math.round(x * 1000) / 1000;
        const clipsOf = (p, kind) => p.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips.filter((c) => c.type === 'media').map((c) => [p.media[c.mediaId].path, r3(c.start), r3(c.duration), r3(c.in)])).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
        const orig = { v: clipsOf(src, 'video'), a: clipsOf(src, 'audio'), linked: src.tracks.filter((t) => t.kind === 'video').flatMap((t) => t.clips).filter((c) => c.type === 'media' && !c.muted && src.media[c.mediaId].hasAudio).length };
        const outR = {};
        for (const kind of ['xmeml', 'fcpxml']) {
          const text = kind === 'xmeml' ? h.xmlExport.buildXmeml(src) : h.xmlExport.buildFcpxml(src);
          const seq = h.xmlImport.parseTimelineXml(text);
          const parsed = { v: seq.clips.filter((c) => c.kind === 'video').map((c) => [c.path, r3(c.start), r3(c.dur), r3(c.in)]).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])), a: seq.clips.filter((c) => c.kind === 'audio').map((c) => [c.path, r3(c.start), r3(c.dur), r3(c.in)]) };
          await h.xmlImport.importTimelineXml(text);
          const back = h.useEditor.getState().project;
          outR[kind] = { parsed, fps: seq.fps, w: seq.width, h: seq.height, back: { v: clipsOf(back, 'video'), a: clipsOf(back, 'audio'), fps: back.fps, w: back.width, h: back.height }, len: text.length };
          // 다음 형식을 위해 원래 프로젝트로 되돌린다
          h.useEditor.getState().load(structuredClone(src), null);
        }
        return { orig, out: outR };
      },
      { fps },
    );
    const tol = 1 / fps + 1e-3;
    const same = (A, B) => A.length === B.length && A.every((x, i) => x[0] === B[i][0] && Math.abs(x[1] - B[i][1]) < tol && Math.abs(x[2] - B[i][2]) < tol && Math.abs(x[3] - B[i][3]) < tol);
    const bgmIn = (A) => r.orig.a.every((o) => A.some((x) => x[0] === o[0] && Math.abs(x[1] - o[1]) < tol && Math.abs(x[2] - o[2]) < tol && Math.abs(x[3] - o[3]) < tol));
    for (const kind of ['xmeml', 'fcpxml']) {
      const o = r.out[kind];
      const audioCount = kind === 'xmeml' ? r.orig.a.length + r.orig.linked : r.orig.a.length; // 프리미어는 영상의 소리를 오디오 트랙에 따로 둔다
      const pass = same(r.orig.v, o.parsed.v) && same(r.orig.v, o.back.v) && bgmIn(o.back.a) && o.back.a.length === audioCount && Math.abs(o.back.fps - fps) < 0.01 && o.back.w === 1920 && o.back.h === 1080;
      ok(`XML 왕복 ${kind} @${fps.toFixed(3)}fps: 영상 ${r.orig.v.length}→${o.back.v.length}개 · 소리 ${r.orig.a.length}→${o.back.a.length}개(예상 ${audioCount}) · fps ${o.back.fps} · ${o.back.w}×${o.back.h}`, pass, pass ? '' : JSON.stringify({ orig: r.orig, back: o.back }));
    }
  }
  console.log('XML', lap());
}

await app.close();
ok('렌더러 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
const passed = results.filter((r) => r.pass).length;
console.log(`${passed}/${results.length} passed (${lap()})`);
process.exit(passed === results.length ? 0 : 1);
