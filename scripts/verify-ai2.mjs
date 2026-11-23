// AI·정리 기능 검증(캡컷 9.8 Omni Agent/EditPilot · Smart organizer · 내용 검색 · Auto B-roll · Camera tracking · 폰 QR 가져오기).
// 「되는가」가 아니라 「맞게 되는가」를 정답 아는 재료로 잰다:
//  - 도우미: 고정 지시를 언어 AI 에 넣어 프로젝트 상태·화면 픽셀이 바뀌는지, 한 번에 되돌려지는지. 언어 AI 없이도 파서·실행기를 고정 JSON 으로
//  - 내용 검색: 빨간 사과 vs 파란 바다 사진에서 「빨간 과일」이 사과를 1위로(반대 질의도)
//  - 자동 B롤: 문장 수만큼 놓이고, 문장 뜻에 맞는 그림이 놓였는지 + 화면에 실제로 보이는지
//  - 추적 움직임: 움직이는 얼굴(합성)·사람 몸이 화면 가운데에 머무는지(키프레임 수식 + 미리보기 픽셀 + 내보내기 픽셀)
//  - 폰 QR: 토큰 없는/틀린 요청 403, 맞는 요청 200, 올린 파일이 미디어에 들어옴, 크기·종류 제한, QR 을 실제로 읽으면 같은 주소, 창을 닫으면 서버 종료
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const fx = join(root, 'test-media', 'ai2');
const out = join(root, 'test-media', 'out', 'ai2');
mkdirSync(fx, { recursive: true });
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

// ---------- 재료(정답을 아는 합성) ----------
const apple = join(fx, 'apple.png');
if (!existsSync(apple)) {
  const IN = 'lt(hypot(X-256\\,Y-290)\\,150)';
  const STEM = 'between(X\\,248\\,264)*between(Y\\,104\\,150)';
  const LEAF = 'lt(hypot((X-305)/42\\,(Y-118)/17)\\,1)';
  const HI = 'exp(-hypot(X-200\\,Y-230)/45)';
  ff('-f', 'lavfi', '-i', 'color=c=white:s=512x512', '-vf', `format=rgb24,geq=r='if(${LEAF}\\,70\\,if(${STEM}\\,110\\,if(${IN}\\,190+60*${HI}\\,246)))':g='if(${LEAF}\\,170\\,if(${STEM}\\,70\\,if(${IN}\\,25+170*${HI}\\,246)))':b='if(${LEAF}\\,60\\,if(${STEM}\\,30\\,if(${IN}\\,35+170*${HI}\\,246)))'`, '-frames:v', '1', apple);
}
const sea = join(fx, 'sea.png');
if (!existsSync(sea)) {
  ff('-f', 'lavfi', '-i', 'color=c=white:s=640x480', '-vf', "format=rgb24,geq=r='if(lt(Y\\,190)\\,150+Y/4\\,15+12*sin(X/9+Y/3))':g='if(lt(Y\\,190)\\,195+Y/8\\,80+25*sin(X/9+Y/3))':b='if(lt(Y\\,190)\\,250\\,165+40*sin(X/9+Y/3))'", '-frames:v', '1', sea);
}
const face = join(root, 'test-media', 'pro', 'face.png');
const movingFace = join(fx, 'moving_face.mp4');
if (!existsSync(movingFace)) {
  // 얼굴 중심 x: 448 → 832 px (원본 0.35 → 0.65), y 360(0.5) 고정, 4초
  ff('-f', 'lavfi', '-i', 'color=c=0x808080:s=1280x720:d=4:r=30', '-i', face, '-filter_complex', "[1]scale=260:260[f];[0][f]overlay=x='318+384*t/4':y=230", '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingFace);
}
const movingBody = join(fx, 'moving_body.mp4');
if (!existsSync(movingBody)) {
  // 실제 사람(상반신) 영상을 가로로 미끄러뜨린다: 몸 중심 x 0.29 → 0.71
  ff('-f', 'lavfi', '-i', 'color=c=0x808080:s=1280x720:d=4:r=30', '-ss', '1', '-i', join(root, 'test-media', 'pro', 'face_front.mp4'), '-filter_complex', "[1]scale=540:540,setpts=PTS-STARTPTS[f];[0][f]overlay=x='100+540*t/4':y=180", '-t', '4', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movingBody);
}
const talk = join(root, 'test-media', 'talk_landscape.mp4');
const gaps = join(root, 'test-media', 'speech_gaps.mp4');

const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
const fresh = (aspect = '16:9') =>
  S((aspect) => {
    const st = window.__hanra.useEditor.getState();
    st.setAspect(aspect);
    st.commit((p) => {
      p.tracks.forEach((t) => (t.clips = []));
      p.tracks = p.tracks.filter((t) => ['main', 'voice', 'bgm', 'caption'].includes(t.role) || t.name === '텍스트' || t.name === '오버레이');
      p.background = { mode: 'color', color: '#000000', blur: 40 };
      p.media = {};
      delete p.multicam;
    });
    window.__hanra.useEditor.setState({ past: [], future: [] });
    st.select([]);
    st.setTime(0);
  }, aspect);
/** 미리보기 캔버스 통계: 평균 RGB, 색 있는 픽셀(회색 아님)의 무게중심 x·y와 비율, 빨강 우세 비율 */
const stats = (t) =>
  S(async (t) => {
    const st = window.__hanra.useEditor.getState();
    st.setPlaying(false);
    st.setTime(t);
    await new Promise((r) => setTimeout(r, 900));
    const c = document.querySelector('.stage canvas');
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let r = 0, gg = 0, b = 0, n = 0, cx = 0, cy = 0, cn = 0, red = 0;
    for (let y = 0; y < c.height; y += 2)
      for (let x = 0; x < c.width; x += 2) {
        const i = (y * c.width + x) * 4;
        r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        if (mx - mn > 40) { cx += x; cy += y; cn++; }
        if (d[i] > 150 && d[i + 1] < 90 && d[i + 2] < 90) red++;
      }
    return { r: r / n, g: gg / n, b: b / n, lum: (r * 0.3 + gg * 0.59 + b * 0.11) / n, cx: cn ? cx / cn / c.width : -1, cy: cn ? cy / cn / c.height : -1, color: cn / n, red: red / n };
  }, t);
const waitIdle = () => S(async () => { for (let i = 0; i < 600 && Object.keys(window.__hanra.useEditor.getState().jobs).length; i++) await new Promise((r) => setTimeout(r, 200)); });

// ======================================================================
// 1) 편집 도우미 — 고정 JSON(언어 AI 없이): 파서·실행기·한 번에 되돌리기·선택 대상
// ======================================================================
if (want('agent')) {
  await fresh('16:9');
  const r = await S(async (talk) => {
    const h = window.__hanra;
    const A = h.assist.agent;
    await h.importPaths([talk], true);
    const st = h.useEditor.getState();
    const raw = '알겠습니다! 아래처럼 할게요.\n```json\n{"reply":"필터와 속도","calls":[{"tool":"apply_filter","args":"{\\"filter\\":\\"따뜻하게\\",\\"target\\":\\"all\\"}"},{"tool":"make_coffee","args":{}},{"name":"set_speed","arguments":{"speed":"2배","target":"all"}},],}\n```\n끝.';
    const plan = A.parseAgentReply(raw);
    const before = JSON.stringify(st.project);
    const dur0 = st.duration();
    const res = await A.runPlan(plan.calls, { selection: [] });
    const p = h.useEditor.getState().project;
    const main = p.tracks.find((t) => t.role === 'main').clips;
    const after = { filters: main.map((c) => c.filter), speed: main[0].speed, dur: h.useEditor.getState().duration() };
    h.useEditor.getState().undo(); // 실행 취소 한 번
    const undone = JSON.stringify(h.useEditor.getState().project) === before;
    // 규칙 해석
    const rp = A.ruleParse('3초부터 5초 자막 크게 하고 전체에 흑백 필터, 음악 깔고 끝에 페이드');
    // 선택 대상: 메인을 5초에서 나누고 오른쪽만 선택 → 오른쪽만 흑백
    const st2 = h.useEditor.getState();
    st2.select([]);
    st2.splitAt(5);
    const clips = h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips;
    h.useEditor.getState().select([clips[1].id]);
    const ctx = A.currentCtx();
    const sp = A.normalizePlan({ calls: [{ tool: 'apply_filter', args: { filter: '흑백' } }] });
    await A.runPlan(sp.calls, ctx);
    const c2 = h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips;
    return { calls: plan.calls, problems: plan.problems, reply: plan.reply, res: { done: res.done.length, errors: res.errors }, after, dur0, undone, rp: rp.calls, ctx, selFilters: c2.map((c) => c.filter), label: A.describeCall(sp.calls[0], ctx) };
  }, talk);
  ok('agent/json: fenced JSON with stringified args, trailing commas, aliases is parsed', r.calls.length === 2 && r.calls[0].args.filter === 'warm' && r.calls[1].tool === 'set_speed' && r.calls[1].args.speed === 2 && r.problems.length === 1, JSON.stringify(r.calls) + ' ' + r.problems.join('|'));
  ok('agent/json: executor changes the project (warm filter, 2x speed halves length)', r.after.filters.every((f) => f === 'warm') && r.after.speed === 2 && Math.abs(r.after.dur - r.dur0 / 2) < 0.05, JSON.stringify(r.after) + ` dur0 ${r.dur0.toFixed(2)}`);
  ok('agent/json: one undo reverts the whole multi-step run', r.undone);
  ok('agent/rules: offline rule parser keeps order and ranges', r.rp.map((c) => c.tool).join(',') === 'style_text,apply_filter,add_music,fade' && r.rp[0].args.start === 3 && r.rp[0].args.end === 5 && r.rp[0].args.size === 'larger' && r.rp[1].args.filter === 'mono' && r.rp[1].args.start === undefined && r.rp[3].args.where === 'end', JSON.stringify(r.rp));
  ok('agent/selection: instruction targets only the selected clip', r.ctx.selection.length === 1 && r.selFilters[0] !== 'mono' && r.selFilters[1] === 'mono' && /선택한 클립 1개/.test(r.label), `${r.selFilters} · ${r.label}`);
  console.log('  ', lap());
}

// ======================================================================
// 2) 편집 도우미 — 언어 AI(Qwen3-4B)로 고정 지시 4개
// ======================================================================
if (want('llm')) {
  const llm = await S(() => window.api.llmReady());
  if (!llm) ok('agent/llm: local language model available (skipped instructions)', false, '언어 AI 모델 파일이 없어 LLM 지시 검사를 못 함');
  else {
    await fresh('16:9');
    // 회색 배경의 사람 영상 두 번(8초): 테스트 패턴처럼 이미 꽉 찬 원색이 아니라 따뜻한 필터가 화면에 드러난다
    await S(async (v) => {
      const h = window.__hanra;
      const [id] = await h.importPaths([v], true);
      h.useEditor.getState().placeMedia(id);
      const st = h.useEditor.getState();
      // 정답을 아는 자막 3개(1~2.5 · 3.2~4.5 · 6~7.5초)
      const mk = (s, e, text) => {
        const id = st.addText(text, 'variety', { start: s, duration: e - s, trackId: h.useEditor.getState().project.tracks.find((t) => t.role === 'caption').id });
        h.useEditor.getState().updateClip(id, { caption: true });
      };
      mk(1, 2.5, '첫 번째 자막.');
      mk(3.2, 4.5, '두 번째 자막.');
      mk(6, 7.5, '세 번째 자막.');
      h.useEditor.getState().select([]);
      h.useEditor.setState({ past: [], future: [] });
    }, movingBody);
    const before = await stats(2);
    // (1) 화면(UI)으로: 도우미 탭에 입력 → 계획 → 실행
    await win.click('button[role=tab][title="도우미"]');
    await win.fill('textarea[aria-label="도우미에게 지시"]', '전체에 따뜻한 필터 넣어줘');
    await win.press('textarea[aria-label="도우미에게 지시"]', 'Enter');
    await win.waitForSelector('.agent-plan[data-state=ready]', { timeout: 240000 });
    const planText = await win.textContent('.agent-plan[data-state=ready]');
    await win.click('.agent-plan[data-state=ready] button:has-text("실행")');
    await win.waitForSelector('.agent-plan[data-state=done]', { timeout: 120000 });
    const f1 = await S(() => window.__hanra.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips.map((c) => c.filter));
    const after = await stats(2);
    ok('agent/llm #1 (UI) 「전체에 따뜻한 필터」: plan shown, all clips warm, picture warmer', f1.length > 0 && f1.every((f) => f === 'warm') && after.r - after.b > before.r - before.b + 4, `plan「${planText.slice(0, 80)}」 filters ${f1} · R-B ${(before.r - before.b).toFixed(1)} → ${(after.r - after.b).toFixed(1)}`);
    // (2) 3초부터 5초 자막 크게
    const run = (text) =>
      S(async (text) => {
        const A = window.__hanra.assist.agent;
        const ctx = A.currentCtx();
        const plan = await A.planFromInstruction(text, ctx, { useLlm: true });
        const res = await A.runPlan(plan.calls, ctx);
        return { via: plan.via, calls: plan.calls, errors: res.errors, raw: plan.raw?.slice(0, 300) };
      }, text);
    const sizes0 = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.caption).sort((a, b) => a.start - b.start).map((c) => c.style.size));
    const r2 = await run('3초부터 5초 자막 크게 해줘');
    const sizes1 = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.caption).sort((a, b) => a.start - b.start).map((c) => c.style.size));
    ok('agent/llm #2 「3초부터 5초 자막 크게」: only the 3.2~4.5s caption grows', r2.via === 'llm' && sizes1[1] > sizes0[1] * 1.2 && sizes1[0] === sizes0[0] && sizes1[2] === sizes0[2], `${r2.via} ${JSON.stringify(r2.calls)} sizes ${sizes0.map((x) => x.toFixed(3))} → ${sizes1.map((x) => x.toFixed(3))}`);
    // (3) 음악 깔고 끝에 페이드
    const end = await S(() => window.__hanra.useEditor.getState().duration());
    const lumMid = (await stats(end - 2)).lum;
    const r3 = await run('음악 깔고 끝에 페이드 해줘');
    await waitIdle();
    const p3 = await S(() => {
      const p = window.__hanra.useEditor.getState().project;
      const bgm = p.tracks.find((t) => t.role === 'bgm').clips;
      const main = p.tracks.find((t) => t.role === 'main').clips;
      return { n: bgm.length, end: bgm.length ? Math.max(...bgm.map((c) => c.start + c.duration)) : 0, fade: bgm.at(-1)?.fadeOut ?? 0, op: main.at(-1).keyframes.opacity ?? [] };
    });
    const lumEnd = (await stats(end - 0.03)).lum;
    ok('agent/llm #3 「음악 깔고 끝에 페이드」: music to the end with fade-out, picture fades to black', r3.via === 'llm' && p3.n >= 1 && Math.abs(p3.end - end) < 0.1 && p3.fade > 0.3 && p3.op.at(-1)?.v === 0 && lumEnd < lumMid * 0.35, `${JSON.stringify(r3.calls)} music ${p3.n} end ${p3.end.toFixed(2)}/${end.toFixed(2)} fade ${p3.fade} · luma ${lumMid.toFixed(0)} → ${lumEnd.toFixed(0)} ${r3.errors.join('|')}`);
    // 되돌리기 한 번: 음악·페이드는 사라지고, 앞의 자막 크기는 남는다
    const u = await S(() => {
      const h = window.__hanra;
      h.assist.agent.undoLastRun();
      const p = h.useEditor.getState().project;
      return { bgm: p.tracks.find((t) => t.role === 'bgm').clips.length, op: p.tracks.find((t) => t.role === 'main').clips.at(-1).keyframes.opacity, size: p.tracks.flatMap((t) => t.clips).filter((c) => c.caption).sort((a, b) => a.start - b.start)[1].style.size };
    });
    ok('agent/llm: 「되돌리기」 undoes just that run (music+fade gone, earlier edits kept)', u.bgm === 0 && !u.op && Math.abs(u.size - sizes1[1]) < 1e-9, JSON.stringify(u));
    // (4) 무음 다 잘라줘(말 사이가 빈 실제 녹음)
    await fresh('16:9');
    await S(async (g) => {
      await window.__hanra.importPaths([g], true);
      window.__hanra.useEditor.getState().select([]);
    }, gaps);
    const d0 = await S(() => window.__hanra.useEditor.getState().duration());
    const r4 = await run('무음 다 잘라줘');
    const d1 = await S(() => window.__hanra.useEditor.getState().duration());
    ok('agent/llm #4 「무음 다 잘라줘」: silent gaps removed (shorter, more pieces)', r4.via === 'llm' && r4.calls[0]?.tool === 'cut_silence' && d1 < d0 - 1, `${JSON.stringify(r4.calls)} ${d0.toFixed(1)}s → ${d1.toFixed(1)}s`);
  }
  console.log('  ', lap());
}

// ======================================================================
// 3) 스마트 정리·내용 검색(CLIP)
// ======================================================================
if (want('search')) {
  await fresh('16:9');
  const r = await S(async ({ apple, sea, movingFace }) => {
    const h = window.__hanra;
    const M = h.assist.smartMedia;
    const [ia, is, iv] = await h.importPaths([apple, sea, movingFace]);
    const n = await M.organizeAll({ speech: false });
    const red = await M.smartSearch('빨간 과일');
    const blue = await M.smartSearch('파란 바다');
    const en = await M.smartSearch('red fruit');
    const faceHit = (await M.smartSearch('웃는 사람 얼굴')).find((x) => x.mediaId === iv);
    const media = h.useEditor.getState().project.media;
    // 검색 결과 누르기 → 타임라인에 없으면 그 시각부터 넣고 재생 헤드 이동
    M.goToHit({ mediaId: iv, t: 2, score: 1, kind: 'scene' });
    const st = h.useEditor.getState();
    const placed = st.project.tracks.flatMap((t) => t.clips).find((c) => c.mediaId === iv);
    return { n, ia, is, iv, red: red.map((x) => [x.mediaId, +x.score.toFixed(3)]), blue: blue.map((x) => [x.mediaId, +x.score.toFixed(3)]), en: en[0]?.mediaId, gloss: M.glossKoEn('빨간 과일'), tags: { a: media[ia].tags, s: media[is].tags, v: media[iv].tags }, shot: media[ia].shotAt, faceHit: !!faceHit, placed: placed && { in: placed.in, start: placed.start }, time: st.time };
  }, { apple, sea, movingFace });
  const gap = r.red.length > 1 ? r.red[0][1] - r.red.find((x) => x[0] !== r.red[0][0])[1] : 0;
  ok('search: 「빨간 과일」 ranks the red apple photo first', r.red[0]?.[0] === r.ia && gap > 0.01, `${JSON.stringify(r.red.slice(0, 3))} gloss「${r.gloss.en}」 margin ${gap.toFixed(3)}`);
  ok('search: reverse query 「파란 바다」 ranks the sea photo first', r.blue[0]?.[0] === r.is, JSON.stringify(r.blue.slice(0, 3)));
  ok('search: English query works too', r.en === r.ia);
  ok('organize: scene tags + shooting date are written on media', r.tags.a?.some((t) => /과일|음식/.test(t)) && r.tags.s?.some((t) => /바다|하늘|자연/.test(t)) && r.tags.a?.some((t) => /^\d{4}-\d{2}-\d{2}$/.test(t)) && r.shot > 0, JSON.stringify(r.tags));
  ok('search: click a hit → clip placed from that moment and playhead moved there', r.placed && Math.abs(r.placed.in - 1.5) < 0.05 && Math.abs(r.time - r.placed.start) < 0.05, JSON.stringify(r.placed) + ` t=${r.time}`);
  // 대사 검색(받아쓰기): 말소리가 있는 짧은 영상
  const sp = await S(async (talk) => {
    const h = window.__hanra;
    const M = h.assist.smartMedia;
    const [id] = await h.importPaths([talk]);
    await M.indexMedia(id, { speech: true });
    const idx = M.indexOf(h.useEditor.getState().project.media[id]);
    const word = idx?.speech?.find((s) => s.text.length > 3)?.text.split(/\s+/).find((w) => w.length >= 2);
    const hits = word ? await M.smartSearch(word) : [];
    return { segs: idx?.speech?.length ?? 0, word, hit: hits.find((x) => x.kind === 'speech')?.mediaId === id, tags: h.useEditor.getState().project.media[id].tags };
  }, talk);
  ok('organize/speech: transcript indexed and searchable by spoken words', sp.segs > 0 && sp.hit && sp.tags?.includes('말소리'), JSON.stringify(sp));
  console.log('  ', lap());
}

// ======================================================================
// 4) 자동 B롤
// ======================================================================
if (want('broll')) {
  await fresh('16:9');
  // 말하는 화면(A롤)은 회색 배경의 사람 영상 — 테스트 패턴처럼 빨간 막대가 없어 사과가 보이는지 픽셀로 잴 수 있다
  const r = await S(async ({ aroll, apple, sea, movingFace }) => {
    const h = window.__hanra;
    await h.importPaths([aroll], true);
    const [ia, is, iv] = await h.importPaths([apple, sea, movingFace]);
    const st = h.useEditor.getState();
    const cap = h.useEditor.getState().project.tracks.find((t) => t.role === 'caption').id;
    const lines = [[0.5, 2.5, '빨간 사과 맛있는 과일.'], [3, 5.5, '파란 바다 하늘 구름.'], [6, 8.5, '하얀 얼굴 웃는 사람.']];
    for (const [s, e, text] of lines) {
      const id = st.addText(text, 'variety', { start: s, duration: e - s, trackId: cap });
      h.useEditor.getState().updateClip(id, { caption: true });
    }
    h.useEditor.getState().select([]);
    const sents = h.assist.broll.captionSentences().length;
    const n = await h.assist.broll.autoBroll('cut');
    const p = h.useEditor.getState().project;
    const tr = p.tracks.find((t) => t.name === 'B롤');
    const order = p.tracks.map((t) => t.role ?? t.name);
    return { sents, n, clips: tr?.clips.map((c) => ({ m: c.mediaId, s: c.start, d: c.duration, muted: c.muted })), ids: { ia, is, iv }, aboveMain: order.indexOf('B롤') === order.indexOf('main') - 1 };
  }, { aroll: movingBody, apple, sea, movingFace });
  ok('broll: one B-roll per caption sentence on a B롤 track right above main', r.n === r.sents && r.sents === 3 && r.clips?.length === 3 && r.aboveMain, JSON.stringify(r.clips));
  ok('broll: each sentence gets the matching picture (apple · sea · face video)', r.clips?.[0].m === r.ids.ia && r.clips?.[1].m === r.ids.is && r.clips?.[2].m === r.ids.iv, JSON.stringify(r.clips?.map((c) => c.m)) + ' ' + JSON.stringify(r.ids));
  ok('broll/cut: short cutaways (≤1.5s) starting at each sentence, muted', r.clips?.every((c, i) => c.d <= 1.51 && Math.abs(c.s - [0.5, 3, 6][i]) < 0.01 && c.muted), '');
  const inA = await stats(1.2);
  const outA = await stats(2.2);
  ok('broll: the apple is actually on screen during sentence 1 and gone after the cut', inA.red > 0.08 && outA.red < inA.red / 3, `red ${inA.red.toFixed(3)} → ${outA.red.toFixed(3)}`);
  const pip = await S(async () => {
    const h = window.__hanra;
    await h.assist.broll.autoBroll('pip');
    const c = h.useEditor.getState().project.tracks.find((t) => t.name === 'B롤').clips;
    return { n: c.length, scale: c[0].transform.scale, x: c[0].transform.x, d: c[0].duration };
  });
  const pipS = await stats(1.5);
  ok('broll/pip: picture-in-picture style (small window, whole sentence), main still visible', pip.n === 3 && pip.scale < 0.5 && pip.x > 0.6 && pip.d > 1.9 && pipS.red > 0.01 && pipS.red < inA.red, JSON.stringify(pip) + ` red ${pipS.red.toFixed(3)}`);
  // 저장/불러오기: B롤·태그가 .hcut JSON 에 남는지
  const saved = await S(() => {
    const h = window.__hanra;
    const json = JSON.stringify(h.useEditor.getState().project);
    h.useEditor.getState().load(JSON.parse(json));
    const p = h.useEditor.getState().project;
    return { broll: p.tracks.find((t) => t.name === 'B롤')?.clips.length, tags: Object.values(p.media).filter((m) => m.tags?.length).length };
  });
  ok('broll: survives project save/load (.hcut JSON) with media tags', saved.broll === 3 && saved.tags >= 3, JSON.stringify(saved));
  console.log('  ', lap());
}

// ======================================================================
// 5) 카메라 추적 움직임
// ======================================================================
if (want('motion')) {
  await fresh('16:9');
  await S(async (v) => {
    await window.__hanra.importPaths([v], true);
    window.__hanra.useEditor.getState().select([]);
  }, movingFace);
  const base = [await stats(0.3), await stats(3.7)];
  const m = await S(async () => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const c = p.tracks.find((t) => t.role === 'main').clips[0];
    const n = await h.assist.cameraMotion.cameraMotion({ target: 'face', preset: 'follow', strength: 1, clipId: c.id });
    const k = h.useEditor.getState().find(c.id).clip.keyframes;
    // 수식: 화면에서 얼굴 중심 x = X(t)·W + (u(t)−0.5)·w0·S(t),  u(t)=0.35+0.3·t/4 (합성 정답), w0=W(16:9 를 16:9 에 맞춤)
    const sample = (arr, t) => {
      if (t <= arr[0].t) return arr[0].v;
      for (let i = 0; i < arr.length - 1; i++) if (t <= arr[i + 1].t) return arr[i].v + ((arr[i + 1].v - arr[i].v) * (t - arr[i].t)) / (arr[i + 1].t - arr[i].t);
      return arr.at(-1).v;
    };
    let maxErr = 0, baseErr = 0;
    const xs = [];
    for (let t = 0.2; t <= 3.8; t += 0.2) {
      const u = 0.35 + (0.3 * t) / 4;
      const X = sample(k.x, t), Sc = sample(k.scale, t);
      maxErr = Math.max(maxErr, Math.abs(X + (u - 0.5) * Sc - 0.5));
      baseErr = Math.max(baseErr, Math.abs(u - 0.5));
      xs.push([u, X]);
    }
    const mu = xs.reduce((s, q) => s + q[0], 0) / xs.length, mx = xs.reduce((s, q) => s + q[1], 0) / xs.length;
    let cov = 0, vu = 0, vx = 0;
    for (const [u, x] of xs) { cov += (u - mu) * (x - mx); vu += (u - mu) ** 2; vx += (x - mx) ** 2; }
    return { n, kx: k.x.length, ks: k.scale.length, scale: k.scale[0].v, maxErr, baseErr, corr: cov / Math.sqrt(vu * vx || 1), id: c.id };
  });
  ok('motion/face: keyframes follow the moving face (x moves opposite to the face, r<−0.95)', m.n > 1 && m.corr < -0.95 && m.scale > 1.3, JSON.stringify({ kx: m.kx, ks: m.ks, scale: m.scale, corr: +m.corr.toFixed(3) }));
  ok('motion/face: face stays at screen centre by the keyframe math (err < 0.04 vs ~0.14 untracked)', m.maxErr < 0.04 && m.baseErr > 0.12, `max err ${m.maxErr.toFixed(3)} / untracked ${m.baseErr.toFixed(3)}`);
  const tracked = [await stats(0.3), await stats(3.7)];
  ok('motion/face: preview pixels — the face is centred at both ends instead of drifting 0.35→0.65', Math.abs(tracked[0].cx - 0.5) < 0.07 && Math.abs(tracked[1].cx - 0.5) < 0.07 && base[1].cx - base[0].cx > 0.2, `untracked cx ${base[0].cx.toFixed(2)}→${base[1].cx.toFixed(2)} · tracked ${tracked[0].cx.toFixed(2)}→${tracked[1].cx.toFixed(2)}`);
  // 내보내기도 같은 합성기: t=3.7 한 프레임을 파일로 내보내 같은 위치인지
  const png = join(out, 'motion-export.png');
  const tmp = join(out, 'motion-export.mp4');
  await S(async ({ tmp, png }) => {
    const h = window.__hanra;
    await h.exportProject(h.useEditor.getState().project, { path: tmp, width: 640, height: 360, fps: 30, bitrate: 20e6, loudnorm: false, range: { a: 3.7, b: 3.7 + 2 / 30 } }, () => {}, new AbortController().signal);
    await window.api.exportStill(tmp, png);
  }, { tmp, png });
  let ex = -1;
  if (existsSync(png)) {
    const raw = execFileSync(FF, ['-v', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let cx = 0, cn = 0;
    for (let i = 0; i < raw.length; i += 3) {
      const mx = Math.max(raw[i], raw[i + 1], raw[i + 2]), mn = Math.min(raw[i], raw[i + 1], raw[i + 2]);
      if (mx - mn > 40) { cx += (i / 3) % 640; cn++; }
    }
    ex = cn ? cx / cn / 640 : -1;
  }
  ok('motion/export: exported frame matches the preview (face centred in the file too)', Math.abs(ex - tracked[1].cx) < 0.05 && Math.abs(ex - 0.5) < 0.08, `export cx ${ex.toFixed(3)} · preview ${tracked[1].cx.toFixed(3)}`);
  const push = await S(async (id) => {
    const h = window.__hanra;
    await h.assist.cameraMotion.cameraMotion({ target: 'face', preset: 'pushIn', strength: 0.6, clipId: id });
    const s1 = h.useEditor.getState().find(id).clip.keyframes.scale;
    await h.assist.cameraMotion.cameraMotion({ target: 'face', preset: 'handheld', strength: 0.6, clipId: id });
    const k2 = h.useEditor.getState().find(id).clip.keyframes;
    await h.assist.cameraMotion.cameraMotion({ target: 'face', preset: 'punch', strength: 0.6, clipId: id });
    const s3 = h.useEditor.getState().find(id).clip.keyframes.scale;
    return { first: s1[0].v, last: s1.at(-1).v, rot: k2.rotation?.length ?? 0, punchMax: Math.max(...s3.map((k) => k.v)), punchMin: Math.min(...s3.map((k) => k.v)) };
  }, m.id);
  ok('motion/presets: push-in zooms in over time, handheld adds sway, punch zooms in pulses', push.last > push.first * 1.3 && push.rot > 3 && push.punchMax > push.punchMin * 1.2, JSON.stringify(push));
  // 몸: 실제 사람 영상이 가로로 지나가도 가운데
  await fresh('16:9');
  await S(async (v) => {
    await window.__hanra.importPaths([v], true);
    window.__hanra.useEditor.getState().select([]);
  }, movingBody);
  const body = await S(async () => {
    const h = window.__hanra;
    const c = h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips[0];
    const n = await h.assist.cameraMotion.cameraMotion({ target: 'body', preset: 'follow', strength: 1, clipId: c.id });
    const k = h.useEditor.getState().find(c.id).clip.keyframes;
    return { n, x0: k.x?.[0]?.v, x1: k.x?.at(-1)?.v };
  });
  ok('motion/body: tracks a real person sliding across (x keyframes move against the body)', body.n > 1 && body.x0 - body.x1 > 0.3, JSON.stringify(body));
  console.log('  ', lap());
}

// ======================================================================
// 6) 폰에서 가져오기(QR)
// ======================================================================
if (want('phone')) {
  await fresh('16:9');
  const dir = join(out, 'phone');
  rmSync(dir, { recursive: true, force: true });
  const info = await S((dir) => window.__hanra.assist.phoneImport.startPhone({ dir, maxMB: 1 }), dir);
  const base = new URL(info.url);
  const noTok = await fetch(`${base.origin}/`).then((r) => r.status);
  const badTok = await fetch(`${base.origin}/?t=${'0'.repeat(info.token.length)}`).then((r) => r.status);
  const page = await fetch(info.url);
  const html = await page.text();
  const up = (name, body, tok = info.token) => fetch(`${base.origin}/upload?t=${tok}&name=${encodeURIComponent(name)}`, { method: 'POST', body }).then((r) => r.status);
  const appleBytes = readFileSync(apple);
  const upNoTok = await up('apple.png', appleBytes, '');
  const upOk = await up('apple.png', appleBytes);
  const upBig = await up('big.mp4', Buffer.alloc(1.5e6, 7));
  const upExe = await up('virus.exe', Buffer.from('MZ'));
  await S(async () => { for (let i = 0; i < 100 && !Object.values(window.__hanra.useEditor.getState().project.media).some((m) => m.name.endsWith('apple.png') && m.status === 'ready'); i++) await new Promise((r) => setTimeout(r, 100)); });
  const media = await S(() => Object.values(window.__hanra.useEditor.getState().project.media).map((m) => ({ name: m.name, status: m.status, w: m.width })));
  ok('phone: requests without / with a wrong token are refused (403)', noTok === 403 && badTok === 403 && upNoTok === 403, `${noTok} ${badTok} ${upNoTok}`);
  ok('phone: page with the token opens (200) and is the Korean upload page', page.status === 200 && html.includes('사진·영상 고르기'), String(page.status));
  ok('phone: upload with token → 200 and the file lands in Media (ready, 512px)', upOk === 200 && media.some((m) => m.name.endsWith('apple.png') && m.status === 'ready' && m.w === 512), `${upOk} ${JSON.stringify(media)}`);
  ok('phone: size limit (413) and non-media types (415) enforced', upBig === 413 && upExe === 415, `${upBig} ${upExe}`);
  ok('phone: URL points to a private LAN address (same Wi-Fi only)', /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(base.hostname), base.hostname);
  // 화면: 미디어 탭의 버튼 → QR 창. QR 을 실제로 읽어 같은 주소인지
  await win.click('button[role=tab][title="미디어"]');
  await win.click('button:has-text("폰에서 가져오기(QR)")');
  await win.waitForSelector('[data-testid=phone-qr] svg');
  const decoded = await S(async () => {
    const svg = document.querySelector('[data-testid=phone-qr] svg');
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.outerHTML);
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth * 2;
    c.height = img.naturalHeight * 2;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, c.width, c.height);
    if (!('BarcodeDetector' in window)) return { png: c.toDataURL('image/png') };
    try {
      const r = await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(c);
      return { text: r[0]?.rawValue ?? null, png: c.toDataURL('image/png') };
    } catch {
      return { png: c.toDataURL('image/png') };
    }
  });
  let qrText = decoded.text ?? null;
  let how = 'BarcodeDetector';
  if (!qrText) {
    // 이 컴퓨터의 Chromium 에 QR 읽기가 없으면 OpenCV 로(검사 전용, uv 가 있을 때)
    const qrPng = join(out, 'phone-qr.png');
    writeFileSync(qrPng, Buffer.from(decoded.png.split(',')[1], 'base64'));
    try {
      qrText = execFileSync(join(root, 'vendor', 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv'), ['run', '-q', '--with', 'opencv-python-headless', 'python', '-c', `import cv2;print(cv2.QRCodeDetector().detectAndDecode(cv2.imread(r"${qrPng}"))[0])`], { encoding: 'utf8', timeout: 300000 }).trim();
      how = 'OpenCV';
    } catch (e) {
      how = 'no decoder: ' + String(e.message).slice(0, 80);
    }
  }
  ok('phone: the QR in the dialog decodes to the same upload URL', qrText === info.url, `${how}: ${qrText}`);
  await win.click('[role=dialog][aria-label="폰에서 가져오기"] button:has-text("닫기")');
  await new Promise((r) => setTimeout(r, 300));
  const after = await fetch(info.url).then((r) => r.status).catch(() => 'closed');
  ok('phone: closing the dialog shuts the upload server', after === 'closed', String(after));
  console.log('  ', lap());
}

ok('no renderer errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const fail = results.filter((r) => !r.pass);
console.log(`\n${results.length - fail.length}/${results.length} passed · ${lap()}`);
process.exit(fail.length ? 1 : 0);
