// 롱폼 → 숏츠 · 분야별 숏츠 자동편집 검증(네트워크·유튜브 없이 맥·윈도우 CI 에서 돈다).
// 「되는가」가 아니라 「맞게 되는가」를 정답 아는 재료로 잰다:
//  - 재료: test-media/longform/story4.mp4(+json) — 주제가 분명히 다른 이야기 4개(스쿼트/김치찌개/노트북/강아지), 문장 시각·훅 문장을 안다
//    (scripts/make-longform-fixture.mjs 로 한 번 만들어 저장소에 넣은 고정 파일. 윈도우 CI 는 다시 만들지 않는다)
//  - 다운로드: 로컬 http 서버가 mp4 를 내주고 yt-dlp(제너릭 추출기)로 받는다 — 크기·길이 같음, 진행률이 늘어남, 취소하면 조각이 안 남음
//  - 편 수: 3을 고르면 정확히 3편·3개 타임라인, 각 편 길이 목표 ±20%, 편끼리 원본 구간이 안 겹침, 컷이 문장 경계(또는 무음)에만,
//    각 편 자막 글에 한 이야기의 핵심어만, 훅 문장이 맨 앞, 군더더기 문장은 빠짐(점프컷) — 규칙 경로 · 언어 AI(있으면) · 엉터리 AI 답 고치기
//  - 분야: 같은 영상에 요리 / 게임 / 교육을 적용하면 필터·추적 대상·컷 수·평균 컷 길이·속도·전환·배경음 분류·자막 스타일이 레시피대로 다름(수치)
//  - 모두 내보내기: 편마다 mp4 와 txt, mp4 길이 = 타임라인 길이
//  - 실제 유튜브는 PBCUT_YT_TEST=1 일 때만(받은 파일은 지움)
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';

const fxDir = join(root, 'test-media', 'longform');
const VIDEO = join(fxDir, 'story4.mp4');
const FX = JSON.parse(readFileSync(join(fxDir, 'story4.json'), 'utf8'));
const out = join(root, 'test-media', 'out', 'longform');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);
const probeDur = (f) => +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();

const LEN = 30;
const storyOf = (i) => FX.sentences[i].story;
const STORY_KW = Object.fromEntries(FX.stories.map((s) => [s.id, s.keywords]));
const storiesIn = (text) => FX.stories.filter((s) => s.keywords.some((k) => text.includes(k))).map((s) => s.id);

const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis|음악을 받지|net::/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
const paths = await S(() => window.api.paths());
const ytCache = join(paths.userData, 'cache', 'youtube');

const fresh = () =>
  S(() => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const p = h.useEditor.getState().project;
    st.load({ ...structuredClone(p), sequences: undefined, activeSeq: undefined, longform: undefined, genreApplied: undefined, media: {}, tracks: p.tracks.map((t) => ({ ...t, clips: [] })).filter((t) => ['main', 'voice', 'bgm', 'caption'].includes(t.role) || t.name === '텍스트' || t.name === '오버레이') });
    st.setAspect('9:16');
  });

// ======================================================================
// 1) 다운로드: 로컬 서버 + yt-dlp 제너릭 추출기 · 진행률 · 취소
// ======================================================================
if (want('download')) {
  const size = statSync(VIDEO).size;
  const server = createServer((req, res) => {
    const slow = req.url.startsWith('/slow/');
    const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
    const a = range ? +range[1] : 0;
    const b = range && range[2] ? +range[2] : size - 1;
    res.writeHead(range ? 206 : 200, { 'Content-Type': 'video/mp4', 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes', ...(range ? { 'Content-Range': `bytes ${a}-${b}/${size}` } : {}) });
    if (req.method === 'HEAD') return res.end();
    const st = createReadStream(VIDEO, { start: a, end: b, highWaterMark: slow ? 16384 : 65536 });
    if (!slow) return st.pipe(res);
    // 느린 서버: 16KB 마다 60ms 쉼(전체 약 5초) — 취소 검사용
    st.on('data', (c) => {
      st.pause();
      res.write(c);
      setTimeout(() => st.resume(), 60);
    });
    st.on('end', () => res.end());
    req.on('close', () => st.destroy());
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  for (const f of existsSync(ytCache) ? readdirSync(ytCache) : []) if (/^lf(clip|slow)/.test(f)) rmSync(join(ytCache, f), { force: true });
  const ver = await S(() => window.api.ytVersion());
  ok('다운로드 도구(yt-dlp) 실행됨', /^\d{4}\.\d{2}\.\d{2}/.test(ver.version), `${ver.version} · ${ver.path.split(/[\\/]/).slice(-2).join('/')}`);
  const r = await S(async (url) => {
    const prog = [];
    const off = window.api.onProgress((p) => p.id === 't-dl' && prog.push(+p.ratio.toFixed(3)));
    try {
      const res = await window.api.ytDownload('t-dl', url);
      return { ...res, prog };
    } catch (e) {
      return { err: e.message, prog };
    } finally {
      off();
    }
  }, `http://127.0.0.1:${port}/v/lfclip.mp4`);
  const got = r.path && existsSync(r.path) ? statSync(r.path).size : 0;
  ok('로컬 서버 mp4 를 yt-dlp 로 받음(크기 같음)', got === size, `${r.err ?? ''} ${got} / ${size} B`);
  ok('받은 영상 길이 = 원본', r.path && Math.abs(probeDur(r.path) - probeDur(VIDEO)) < 0.1, r.path ? `${probeDur(r.path).toFixed(2)}s` : '');
  ok('제목 메타데이터', r.info?.title === 'lfclip', `title=${r.info?.title} id=${r.info?.id}`);
  const inc = r.prog.filter((x, i, a) => i === 0 || x >= a[i - 1]).length === r.prog.length;
  ok('진행률이 늘어나며 여러 번 옴', r.prog.length >= 3 && inc && Math.max(...r.prog) >= 0.95, `${r.prog.length}번 ${r.prog.slice(0, 4).join(',')}…${r.prog.slice(-2).join(',')}`);
  // 취소: 느린 서버에서 받는 중에 취소 → 오류(취소)·조각 없음
  const c = await S(async (url) => {
    const prog = [];
    let cancelled = false;
    const off = window.api.onProgress((p) => {
      if (p.id !== 't-dl2') return;
      prog.push(p.ratio);
      if (!cancelled && p.ratio > 0.08) {
        cancelled = true;
        window.api.longformCancel('t-dl2');
      }
    });
    const t = performance.now();
    try {
      await window.api.ytDownload('t-dl2', url);
      return { done: true, prog, ms: performance.now() - t };
    } catch (e) {
      return { err: e.message, prog, ms: performance.now() - t, maxRatio: Math.max(...prog) };
    } finally {
      off();
    }
  }, `http://127.0.0.1:${port}/slow/lfslow.mp4`);
  const left = existsSync(ytCache) ? readdirSync(ytCache).filter((f) => f.startsWith('lfslow')) : [];
  ok('받는 중 취소 → 멈추고 조각이 안 남음', !c.done && /취소/.test(c.err ?? '') && c.maxRatio < 0.9 && left.length === 0, `${c.err} · 취소 시점 ${Math.round((c.maxRatio ?? 0) * 100)}% · 남은 파일 ${left.join(',') || '없음'}`);
  server.close();
  for (const f of existsSync(ytCache) ? readdirSync(ytCache) : []) if (/^lf(clip|slow)/.test(f)) rmSync(join(ytCache, f), { force: true });

  if (process.env.PBCUT_YT_TEST === '1') {
    // 실제 유튜브: ① 크리에이티브 커먼즈 영상의 정보(라이선스·길이) ② 공개(퍼블릭 도메인) 해설 영상을 받아 → 받아쓰기 → 하이라이트 2편 → 타임라인 → 내보내기.
    // 받은 원본·결과는 검사 후 지운다
    const cc = await S((u) => window.api.ytInfo('t-yt0', u).catch((e) => ({ err: e.message })), 'https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    ok('실제 유튜브 정보(CC 영상: 제목·길이·라이선스)', cc.duration > 0 && /Creative Commons/i.test(cc.license ?? ''), `${cc.err ?? ''}${cc.title} · ${cc.duration}s · ${cc.license}`);
    const url = process.env.PBCUT_YT_URL || 'https://www.youtube.com/watch?v=HBtdbaSKexU';
    await fresh();
    const ytOut = join(out, 'youtube');
    const y = await S(
      async ({ url, dir }) => {
        const h = window.__hanra;
        const L = h.longform;
        const prog = [];
        const t = performance.now();
        try {
          const useAI = await window.api.longformLlmReady();
          const an = await L.analyze({ url }, { count: 2, len: 45, genre: 'education', useAI }, (m, r) => prog.push([m, +r.toFixed(2)]), 't-yt');
          const tA = performance.now() - t;
          await L.buildEpisodes(an, an.plan.episodes, { genre: 'education', len: 45 });
          const files = await L.exportEpisodes(dir, { width: 360, height: 640, bitrate: 1.5e6 });
          const jobs = await h.exportQueue.waitQueueIdle(900_000);
          const p = h.useEditor.getState().project;
          const durs = (p.longform?.episodes ?? []).map((e) => h.types.projectDuration(L.projectForSeq(p, e.seqId)));
          return { path: an.path, title: an.title, duration: an.duration, sents: an.sents.length, via: an.plan.via, note: an.plan.note, eps: an.plan.episodes.map((e) => ({ title: e.title, hook: e.hook, ranges: e.ranges, est: e.est, first: an.sents[e.order[0]].text })), files, jobs: jobs.slice(-files.length).map((j) => j.status), durs, prog: prog.length, msAnalyze: tA, ms: performance.now() - t };
        } catch (e) {
          return { err: e.message, prog: prog.slice(-3) };
        }
      },
      { url, dir: ytOut },
    );
    const yd = y.path && existsSync(y.path) ? probeDur(y.path) : 0;
    ok('실제 유튜브 받기(PBCUT_YT_TEST)', yd > 0 && Math.abs(yd - y.duration) < 2, `${y.err ?? ''} ${y.title} · ${y.duration}s · 받은 길이 ${yd.toFixed(1)}s`);
    const made = (y.files ?? []).map((f) => (existsSync(f.mp4) ? probeDur(f.mp4) : 0));
    ok('실제 유튜브 → 받아쓰기 → 하이라이트 2편 → 내보내기', y.eps?.length === 2 && made.length === 2 && made.every((d, k) => d > 0 && Math.abs(d - y.durs[k]) < 0.2) && y.durs.every((d) => d >= 45 * 0.8 && d <= 45 * 1.2), `${y.sents}문장 · ${y.via} · 분석 ${Math.round((y.msAnalyze ?? 0) / 1000)}초 · 전체 ${Math.round((y.ms ?? 0) / 1000)}초 · 길이 ${(y.durs ?? []).map((d) => d.toFixed(1)).join('/')}`);
    for (const e of y.eps ?? []) console.log(`    「${e.title}」 훅 「${e.hook}」 · ${e.est}s · 첫 문장: ${e.first.slice(0, 70)}`);
    if (y.note) console.log('    ' + y.note);
    if (y.path) rmSync(y.path, { force: true });
    rmSync(ytOut, { recursive: true, force: true });
  }
  console.log('—', lap());
}

// ======================================================================
// 2) 하이라이트 고르기 → 편마다 타임라인 → 분야 편집 → 검사
// ======================================================================
/** 지금 프로젝트의 롱폼 결과를 정답과 맞춰 본다 */
async function checkEpisodes(tag, plan, { strictHook }) {
  const r = await S(() => {
    const h = window.__hanra;
    const p = h.useEditor.getState().project;
    const L = h.longform;
    const eps = (p.longform?.episodes ?? []).map((e) => {
      const q = L.projectForSeq(p, e.seqId);
      const main = q.tracks.find((t) => t.role === 'main').clips;
      const caps = q.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text' && c.caption).sort((a, b) => a.start - b.start);
      return {
        seqId: e.seqId,
        dur: h.types.projectDuration(q),
        spans: e.spans,
        ranges: e.ranges,
        clips: main.map((c) => ({ a: c.in, b: c.in + c.duration * c.speed })),
        capText: caps.map((c) => c.text).join(' '),
        firstCap: caps[0]?.text ?? '',
        hook: e.hook,
        title: e.title,
      };
    });
    return { nSeq: p.sequences?.length ?? 1, eps, audioWav: Object.values(p.media).find((m) => m.kind === 'video')?.audioWav };
  });
  ok(`${tag}: 3편 · 타임라인 3개`, plan.episodes.length === 3 && r.eps.length === 3 && r.nSeq === 3, `계획 ${plan.episodes.length}편 · 타임라인 ${r.nSeq}개 · ${plan.via}`);
  const durs = r.eps.map((e) => e.dur);
  ok(`${tag}: 각 편 길이 목표(${LEN}초) ±20%`, durs.length === 3 && durs.every((d) => d >= LEN * 0.8 && d <= LEN * 1.2), durs.map((d) => d.toFixed(1) + 's').join(' / '));
  // 원본 구간이 편끼리 안 겹침
  const iv = r.eps.flatMap((e, k) => e.clips.map((c) => ({ ...c, k })));
  let overlap = 0;
  for (const x of iv) for (const y of iv) if (x.k < y.k && x.a < y.b - 0.01 && y.a < x.b - 0.01) overlap++;
  ok(`${tag}: 편끼리 원본 구간이 안 겹침`, overlap === 0, `겹친 쌍 ${overlap}`);
  // 문장 경계: 계획 구간은 문장 시각 그대로(앞 0.05초·뒤 0.15초 여유 안), 편집 뒤 컷은 문장 경계 또는 무음에만
  const S0 = FX.sentences;
  let badSpan = 0;
  for (const e of r.eps)
    e.ranges.forEach(([a, b], k) => {
      const sp = e.spans[k];
      if (!(sp.a <= S0[a].t0 + 1e-3 && sp.a >= S0[a].t0 - 0.06 && sp.b >= S0[b].t1 - 1e-3 && sp.b <= S0[b].t1 + 0.16)) badSpan++;
    });
  const sil = await S((w) => window.api.silence(w, -38, 0.2), r.audioWav);
  const nearB = (x) => S0.some((s, i) => Math.abs(x - s.t0) < 0.3 || Math.abs(x - s.t1) < 0.3 || (i + 1 < S0.length && x > s.t1 && x < S0[i + 1].t0));
  const inSil = (x) => sil.some((s) => x >= s.start - 0.06 && x <= s.end + 0.06);
  const cuts = r.eps.flatMap((e) => e.clips.flatMap((c) => [c.a, c.b]));
  const midWord = cuts.filter((x) => !nearB(x) && !inSil(x));
  ok(`${tag}: 모든 컷이 문장 경계(받아쓰기 시각)·무음에만`, badSpan === 0 && midWord.length === 0, `구간 ${r.eps.reduce((s, e) => s + e.ranges.length, 0)}개 중 경계 밖 ${badSpan} · 컷 ${cuts.length}개 중 말 중간 ${midWord.length}${midWord.length ? ' @' + midWord.slice(0, 3).map((x) => x.toFixed(2)).join(',') : ''}`);
  // 한 주제: 그 편 자막 글에 한 이야기의 핵심어만
  const topics = r.eps.map((e) => storiesIn(e.capText));
  const planStories = plan.episodes.map((e) => [...new Set(e.order.map(storyOf))]);
  ok(`${tag}: 각 편이 한 주제만(자막 글의 핵심어가 한 이야기)`, topics.every((t) => t.length === 1) && planStories.every((s) => s.length === 1) && new Set(topics.map((t) => t[0])).size === 3, topics.map((t) => t.join('+')).join(' / '));
  // 훅이 맨 앞
  const hookFirst = plan.episodes.map((e, k) => {
    const s = S0[e.order[0]];
    const firstWord = s.text.split(' ')[0].replace(/[,.?]/g, '');
    const capOk = r.eps[k]?.firstCap.startsWith(firstWord);
    const isHook = strictHook ? s.kind === 'hook' : s.kind === 'hook' || s.kind === 'end' || /\?|이유|비결|결론|핵심|진짜|정말|왜/.test(s.text);
    return { capOk, isHook, startsAtHook: Math.abs(r.eps[k]?.clips[0].a - e.spans?.[0]?.a) < 0.01 || Math.abs(r.eps[k]?.clips[0].a - (s.t0 - 0.05)) < 0.35 };
  });
  ok(`${tag}: 훅 문장이 맨 앞(첫 자막·첫 컷)`, hookFirst.every((x) => x.capOk && x.isHook && x.startsAtHook), JSON.stringify(hookFirst.map((x) => +x.capOk + +x.isHook + +x.startsAtHook)) + ' · ' + plan.episodes.map((e) => `[${e.order[0]}]${S0[e.order[0]].text.slice(0, 14)}`).join(' / '));
  // 군더더기(들어가는 말·군말 문장)는 빠지고, 중간을 건너뛴 점프컷이 있다
  const junk = plan.episodes.flatMap((e) => e.order.filter((i) => S0[i].kind === 'filler' || S0[i].kind === 'intro'));
  const jumps = plan.episodes.filter((e) => e.ranges.length > 1).length;
  ok(`${tag}: 군더더기 문장 빠짐 · 점프컷`, junk.length === 0 && jumps >= 1, `군더더기 ${junk.length}개 · 여러 구간을 이은 편 ${jumps}/3`);
  ok(`${tag}: 편마다 제목·훅(20자 안팎)·해시태그`, plan.episodes.every((e) => e.title && e.hook && Array.from(e.hook).length <= 24 && e.tags.length >= 3 && e.tags.every((t) => t.startsWith('#'))), plan.episodes.map((e) => `「${e.hook}」`).join(' '));
  return r;
}

async function runPlan(tag, mode) {
  await fresh();
  const plan = await S(
    async ({ video, sents, mode, LEN }) => {
      const h = window.__hanra;
      const L = h.longform;
      const ss = L.toSents(sents);
      let calls = 0;
      if (mode === 'mock') {
        // 엉터리 언어 AI 답: 다른 이야기 문장 섞기·너무 길게·없는 번호·겹치는 후보·너무 짧게 → 코드가 고쳐야 한다
        L.setLLM(async (msgs) => {
          calls++;
          const u = msgs[msgs.length - 1].content;
          if (u.includes('Candidates (id:')) {
            const ids = [...u.matchAll(/^(c\d+):/gm)].map((m) => m[1]);
            return 'OK!\n```json\n' + JSON.stringify({ picks: ids.slice(0, 5).map((id, k) => ({ id, title: `엉터리 제목 ${k + 1}`, hook: `훅 문구 ${k + 1}번입니다`, desc: '한 줄 설명', tags: ['#하나', '둘', '#셋'] })) }) + '\n```';
          }
          return JSON.stringify({ summary: '네 가지 이야기', candidates: [
            { hook: 1, ranges: [[1, 4], [13, 15]], topic: '스쿼트', reason: '섞임', score: 9 },
            { hook: 25, ranges: [[24, 35]], topic: '노트북', reason: '너무 김', score: 8 },
            { hook: 999, ranges: [[100, 120]], topic: '없음', reason: '없는 번호', score: 10 },
            { hook: 30, ranges: [[28, 33]], topic: '노트북2', reason: '겹침', score: 7 },
            { hook: 37, ranges: [[37, 39]], topic: '강아지', reason: '너무 짧음', score: 6 },
          ] }) + ',';
        });
      } else L.setLLM(null);
      const plan = await L.planEpisodes(ss, { count: 3, len: LEN, genre: 'education', useAI: mode !== 'rule' });
      L.setLLM(null);
      // 타임라인 만들기(분야: 교육 — 무음 컷이 약해 길이 검사가 엄격)
      const [mediaId] = await h.importPaths([video]);
      const an = { mediaId, path: video, title: 'story4', duration: 191.5, sents: ss, plan };
      h.genres.setTranscript(video, ss);
      await L.buildEpisodes(an, plan.episodes, { genre: 'education', len: LEN, bgm: false });
      return { ...plan, calls };
    },
    { video: VIDEO, sents: FX.sentences, mode, LEN },
  );
  console.log(`  ${tag}: ${plan.via} · ${plan.note || ''} ${plan.calls ? `· AI 호출 ${plan.calls}번` : ''}`);
  return plan;
}

/** .hcut(JSON) 저장에 편 목록·분야 기록이 남는지 */
async function hcutCheck(tag) {
  const rt = await S(() => {
    const p = window.__hanra.useEditor.getState().project;
    const back = JSON.parse(JSON.stringify(p));
    return { eps: back.longform?.episodes?.length ?? 0, applied: Object.keys(back.genreApplied ?? {}).length };
  });
  ok(`${tag}: .hcut(JSON) 에 편 목록·분야 기록 저장`, rt.eps === 3 && rt.applied === 3, `편 ${rt.eps} · 기록 ${rt.applied}`);
}

if (want('rule')) {
  const plan = await runPlan('규칙', 'rule');
  ok('규칙: 언어 AI 없이 대체 경로로 골랐다고 표시', plan.via === 'rule' && /규칙/.test(plan.note), plan.note);
  await checkEpisodes('규칙', plan, { strictHook: true });
  await hcutCheck('규칙');
  console.log('—', lap());
}

if (want('mock')) {
  const plan = await runPlan('AI답 고치기', 'mock');
  ok('엉터리 AI 답: 2번 호출(덩어리 1 + 고르기) · AI 경로', plan.calls === 2 && plan.via !== 'rule', `${plan.calls}번 · ${plan.via}`);
  await checkEpisodes('AI답 고치기', plan, { strictHook: false });
  ok('엉터리 AI 답: AI 가 쓴 제목·훅 사용, 해시태그 # 보정', plan.episodes.filter((e) => e.via === 'ai').every((e) => /^엉터리 제목/.test(e.title) && e.tags.includes('#둘')), plan.episodes.map((e) => `${e.via}:${e.title}`).join(' / '));
  console.log('—', lap());
}

if (want('export')) {
  // 위 프로젝트(3편)를 모두 내보내기 → 편마다 mp4 + txt, 길이 = 타임라인
  const r = await S(async (dir) => {
    const h = window.__hanra;
    const L = h.longform;
    const p = h.useEditor.getState().project;
    const durs = Object.fromEntries((p.longform?.episodes ?? []).map((e) => [e.seqId, h.types.projectDuration(L.projectForSeq(p, e.seqId))]));
    const files = await L.exportEpisodes(dir, { width: 360, height: 640, bitrate: 1.5e6 });
    const jobs = await h.exportQueue.waitQueueIdle(900_000);
    return { files, durs, jobs };
  }, out);
  ok('모두 내보내기: 대기열 3개 모두 완료', r.jobs.length >= 3 && r.jobs.slice(-3).every((j) => j.status === 'done'), r.jobs.map((j) => `${j.status}${j.error ? ':' + j.error : ''}`).join(','));
  const made = r.files.map((f) => ({ ...f, mp4ok: existsSync(f.mp4), txtok: existsSync(f.txt), d: existsSync(f.mp4) ? probeDur(f.mp4) : 0, want: r.durs[f.seqId], txt: existsSync(f.txt) ? readFileSync(f.txt, 'utf8') : '' }));
  ok('편마다 mp4 와 txt(제목·설명·해시태그)', made.length === 3 && made.every((m) => m.mp4ok && m.txtok && /제목: .+/.test(m.txt) && /해시태그: #/.test(m.txt) && /설명: /.test(m.txt)), made.map((m) => m.mp4.split(/[\\/]/).pop()).join(' · '));
  ok('mp4 길이 = 타임라인 길이', made.length === 3 && made.every((m) => Math.abs(m.d - m.want) < 0.15), made.map((m) => `${m.d.toFixed(2)}/${m.want.toFixed(2)}`).join(' '));
  console.log('—', lap());
}

if (want('ai')) {
  const ready = await S(() => window.api.longformLlmReady());
  if (!ready || process.env.LF_SKIP_AI === '1') console.log('SKIP 언어 AI 실제 경로(모델 없음 또는 LF_SKIP_AI=1) — 엉터리 답 고치기·규칙 경로로 대신 검사함');
  else {
    const plan = await runPlan('언어 AI', 'ai');
    ok('언어 AI: 실제 모델로 골랐음', plan.via === 'ai' || plan.via === 'mixed', `${plan.via} ${plan.note}`);
    await checkEpisodes('언어 AI', plan, { strictHook: false });
    console.log('—', lap());
  }
}

// ======================================================================
// 3) 분야: 같은 영상(첫 이야기 48초)에 요리 / 게임 / 교육 → 레시피대로 다름
// ======================================================================
if (want('genre')) {
  const rows = {};
  for (const g of ['cooking', 'game', 'education']) {
    await fresh();
    rows[g] = await S(
      async ({ video, sents, g }) => {
        const h = window.__hanra;
        const L = h.longform;
        const ss = L.toSents(sents).filter((s) => s.t1 < 48.5);
        const [mid] = await h.importPaths([video]);
        h.genres.setTranscript(video, ss);
        h.useEditor.getState().commit((p) => {
          const m = p.media[mid];
          const tr = p.tracks.find((t) => t.role === 'main');
          const c = { id: 'gclip', type: 'media', mediaId: mid, name: 'story', start: 0, duration: 48.4, in: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, muted: false, fit: 'contain', flipH: false, flipV: false, crop: { l: 0, t: 0, r: 0, b: 0 }, filter: 'none', filterAmount: 1, adjust: { ...h.types.ZERO_ADJUST }, effects: [], bgRemove: false, transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }, keyframes: {} };
          void m;
          tr.clips = [c];
        });
        const rec = await h.genres.applyGenreRecipe(g, {});
        const p = h.useEditor.getState().project;
        const main = p.tracks.find((t) => t.role === 'main').clips;
        const caps = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text' && c.caption);
        const bgm = p.tracks.find((t) => t.role === 'bgm').clips;
        const recipe = h.genres.genreOf(g).recipe;
        // 미리보기 픽셀: 3초 화면의 평균 R-B(따뜻함)
        const st = h.useEditor.getState();
        st.setPlaying(false);
        // 색만 비교하려고 메인 트랙만 보이게(자막·스티커·훅 제목 가림) — 재고 나서 되돌린다
        const hid = p.tracks.filter((t) => t.role !== 'main' && !t.hidden).map((t) => t.id);
        st.commit((pp) => pp.tracks.forEach((t) => hid.includes(t.id) && (t.hidden = true)));
        const shot = async () => {
          st.setTime(2.9);
          await new Promise((r) => setTimeout(r, 300));
          st.setTime(3);
          await new Promise((r) => setTimeout(r, 900));
          const cv = document.querySelector('.stage canvas');
          return cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data.slice();
        };
        const withFx = await shot();
        // 같은 화면(같은 카메라)에서 필터·보정만 끈 것과 비교 → 분야 색 보정이 실제 픽셀을 바꾸는지
        st.commit((pp) => pp.tracks.find((t) => t.role === 'main').clips.forEach((c) => ((c.filter = 'none'), (c.adjust = { ...h.types.ZERO_ADJUST }), (c.retouch = undefined))));
        const noFx = await shot();
        // 따뜻한 색(피부: 필터 끈 화면에서 빨강 > 파랑)인 픽셀만 골라 R-B 를, 전체에서 채도를 잰다
        let warmN = 0, wFx = 0, wNo = 0, sFx = 0, sNo = 0, n = 0;
        for (let i = 0; i < noFx.length; i += 16) {
          const sat = (d) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
          sFx += sat(withFx);
          sNo += sat(noFx);
          n++;
          if (noFx[i] > noFx[i + 2] + 15 && noFx[i] > 80) {
            warmN++;
            wFx += withFx[i] - withFx[i + 2];
            wNo += noFx[i] - noFx[i + 2];
          }
        }
        h.useEditor.getState().undo();
        h.useEditor.getState().undo();
        const kx = main.flatMap((c) => c.keyframes.x ?? []);
        return {
          rec,
          recipe: { filter: recipe.filter.id, target: recipe.camera.target, cap: recipe.caption.preset, bgm: recipe.bgm.cat, speed: recipe.speed, tr: recipe.transition.type },
          filters: [...new Set(main.map((c) => c.filter))],
          speeds: [...new Set(main.map((c) => c.speed))],
          trans: [...new Set(main.slice(1).map((c) => c.transition?.type ?? 'none'))],
          cuts: main.length,
          avgCut: main.reduce((s, c) => s + c.duration, 0) / main.length,
          dur: h.types.projectDuration(p),
          capPresets: [...new Set(caps.map((c) => c.preset))],
          capY: caps[0]?.transform.y,
          hl: caps[0]?.style.highlightColor,
          bgmNames: [...new Set(bgm.map((c) => c.name))],
          kxSpan: kx.length ? Math.max(...kx.map((k) => k.v)) - Math.min(...kx.map((k) => k.v)) : 0,
          kxN: kx.length,
          scaleKf: main.reduce((n, c) => n + (c.keyframes.scale ?? []).length, 0),
          stickers: p.tracks.flatMap((t) => t.clips).filter((c) => c.name === '분야 스티커').length,
          sfx: p.tracks.flatMap((t) => t.clips).filter((c) => c.name === '분야 효과음').length,
          endCard: p.tracks.flatMap((t) => t.clips).some((c) => c.name === 'genre-endcard'),
          hook: p.tracks.flatMap((t) => t.clips).find((c) => c.name === 'template-hook')?.text,
          saved: !!p.genreApplied?.[p.activeSeq || 'main'],
          warm: warmN > 50 ? (wFx - wNo) / warmN : 0,
          warmN,
          sat: (sFx - sNo) / n,
        };
      },
      { video: VIDEO, sents: FX.sentences, g },
    );
    const x = rows[g];
    console.log(`  ${g}: 필터 ${x.filters} · 대상 ${x.rec.target}(${x.rec.camera}, x키 ${x.kxN}개 폭 ${x.kxSpan.toFixed(3)}) · 컷 ${x.cuts}개 평균 ${x.avgCut.toFixed(2)}s · 길이 ${x.dur.toFixed(1)}s · 속도 ${x.speeds} · 전환 ${x.trans} · 자막 ${x.capPresets}(y ${x.capY}) · 배경음 ${x.bgmNames.join(',') || '(못 받음)'} · 스티커 ${x.stickers} · 효과음 ${x.sfx} · 필터로 피부 R-B ${x.warm >= 0 ? '+' : ''}${x.warm.toFixed(1)}(${x.warmN}점) 채도 ${x.sat >= 0 ? '+' : ''}${x.sat.toFixed(1)}`);
    ok(`분야 ${g}: 레시피대로 적용(필터·자막 스타일·속도·전환·배경음 분류·끝 카드·훅·기록)`,
      x.filters.length === 1 && x.filters[0] === x.recipe.filter && x.capPresets.length === 1 && x.capPresets[0] === x.recipe.cap && x.speeds.every((s) => s === x.recipe.speed) && x.trans.every((t) => t === x.recipe.tr) && x.rec.bgmCat === x.recipe.bgm && (!x.bgmNames.length || x.bgmNames.every((n) => n.endsWith(x.recipe.bgm))) && x.endCard && !!x.hook && x.saved && x.rec.target === x.recipe.target,
      `bgm ${x.rec.bgm ? '깔림' : '못 받음(인터넷)'}`);
  }
  const { cooking: C, game: G, education: E } = rows;
  if (C && G && E) {
    ok('분야 차이: 필터가 셋 다 다름', new Set([C.filters[0], G.filters[0], E.filters[0]]).size === 3, `${C.filters[0]} / ${G.filters[0]} / ${E.filters[0]}`);
    ok('분야 차이: 추적 대상(요리=손, 게임·교육=얼굴)', C.rec.target === 'hand' && G.rec.target === 'face' && E.rec.target === 'face', `${C.rec.target}/${G.rec.target}/${E.rec.target}`);
    ok('분야 차이: 얼굴을 실제로 따라감(교육·게임 위치 키프레임 x 가 얼굴 움직임만큼 움직임)', E.rec.camera === 'tracked' && G.rec.camera === 'tracked' && E.kxSpan > 0.05 && G.kxSpan > 0.05, `교육 ${E.kxSpan.toFixed(3)} · 게임 ${G.kxSpan.toFixed(3)} · 요리 ${C.rec.camera}`);
    ok('분야 차이: 컷 수 게임 > 교육, 평균 컷 길이 게임 < 교육', G.cuts > E.cuts && G.avgCut < E.avgCut, `컷 ${G.cuts} vs ${E.cuts} · 평균 ${G.avgCut.toFixed(2)}s vs ${E.avgCut.toFixed(2)}s`);
    ok('분야 차이: 게임은 1.1배 빠르고 더 짧음', G.speeds[0] === 1.1 && G.dur < E.dur * 0.95, `${G.dur.toFixed(1)}s vs 교육 ${E.dur.toFixed(1)}s`);
    ok('분야 차이: 자막 스타일·위치·강조색이 셋 다 다름', new Set([C.capPresets[0], G.capPresets[0], E.capPresets[0]]).size === 3 && new Set([C.hl, G.hl, E.hl]).size === 3, `${C.capPresets[0]}/${G.capPresets[0]}/${E.capPresets[0]}`);
    ok('분야 차이: 배경음 분류(요리 lofi · 게임 retro · 교육 calm)', C.rec.bgmCat === 'lofi' && G.rec.bgmCat === 'retro' && E.rec.bgmCat === 'calm', `${C.rec.bgmCat}/${G.rec.bgmCat}/${E.rec.bgmCat} · 실제로 깔림 ${[C, G, E].filter((x) => x.rec.bgm).length}/3`);
    ok('분야 차이: 스티커·효과음 밀도(게임 > 요리 > 교육=0 스티커)', G.stickers >= C.stickers && E.stickers === 0 && G.sfx > E.sfx, `스티커 ${G.stickers}/${C.stickers}/${E.stickers} · 효과음 ${G.sfx}/${C.sfx}/${E.sfx}`);
    ok('분야 차이: 미리보기 픽셀 — 같은 화면에서 필터만 끈 것과 비교: 요리는 따뜻한 색(피부) R-B↑, 게임 채도↑가 교육보다 큼', C.warm > 2 && G.sat > 2 && G.sat > E.sat + 5, `요리 피부 R-B +${C.warm.toFixed(1)} · 채도 게임 +${G.sat.toFixed(1)} 교육 +${E.sat.toFixed(1)}`);
  }
  console.log('—', lap());
}

// 3-2) 원클릭(분야 고르기) — 실제 받아쓰기(whisper 모델이 있을 때만): 말하는 가로 영상 → 리뷰 편집법
if (want('auto')) {
  if (!whisperModel()) console.log('SKIP 원클릭 분야 편집 실제 받아쓰기(받아쓰기 모델 없음)');
  else {
    await fresh();
    const a = await S(async (video) => {
      const h = window.__hanra;
      const st = h.useEditor.getState();
      st.setAspect('16:9');
      const [id] = await h.importPaths([video]);
      h.useEditor.getState().placeMedia(id, { start: 0 });
      await h.genres.genreAutoShorts('review');
      const p = h.useEditor.getState().project;
      const caps = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'text' && c.caption);
      const main = p.tracks.find((t) => t.role === 'main').clips;
      return { w: p.width, h: p.height, caps: caps.length, text: caps.map((c) => c.text).join(' ').slice(0, 60), preset: [...new Set(caps.map((c) => c.preset))], filters: [...new Set(main.map((c) => c.filter))], rec: p.genreApplied?.[p.activeSeq || 'main'], saved: localStorage.getItem('pbcut.genre') };
    }, join(root, 'test-media', 'talk_landscape.mp4'));
    ok('원클릭 숏츠(리뷰 분야): 받아쓰기 → 세로·자막·필터·기록·분야 기억', a.w < a.h && a.caps > 0 && a.preset[0] === 'variety' && a.filters[0] === 'crisp' && a.rec?.genre === 'review' && a.saved === 'review', `${a.w}×${a.h} · 자막 ${a.caps}개 「${a.text}」 · ${a.filters} · 컷 ${a.rec?.cuts}`);
  }
}

// ======================================================================
// 4) 화면: AI 도구 탭 맨 위 카드 · 대화상자 · 분야 고르기(기억)
// ======================================================================
if (want('ui')) {
  await win.click('button.tab[title="AI 도구"]');
  const first = await S(() => document.querySelector('.left .card b')?.textContent);
  ok('AI 도구 탭 맨 위 카드 = 롱폼 → 숏츠', first === '롱폼 → 숏츠', first);
  await win.selectOption('#genre-pick', 'game');
  const remembered = await S(() => localStorage.getItem('pbcut.genre'));
  const gOpts = await S(() => document.querySelectorAll('#genre-pick option').length);
  ok('원클릭 숏츠 카드: 분야 12개·고른 분야 기억', gOpts === 12 && remembered === 'game', `${gOpts}개 · 기억 ${remembered}`);
  await win.click('[data-testid="longform-open"]');
  await win.waitForSelector('[role="dialog"][aria-label="롱폼에서 숏츠 만들기"]');
  const d = await S(() => ({
    count: document.querySelectorAll('#lf-count option').length,
    len: [...document.querySelectorAll('#lf-len option')].map((o) => o.value).join(','),
    genres: document.querySelectorAll('#lf-genre option').length,
    caps: document.querySelectorAll('#lf-cap option').length,
    warn: document.querySelector('[role="dialog"]').textContent.includes('본인 채널 영상이나 허락받은 영상만'),
    update: [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent.includes('다운로드 도구 업데이트')),
    startDisabled: document.querySelector('[data-testid="lf-start"]').disabled,
  }));
  await win.fill('[data-testid="lf-url"]', 'https://www.youtube.com/watch?v=abc');
  const enabled = await S(() => !document.querySelector('[data-testid="lf-start"]').disabled);
  ok('롱폼 대화상자: 편 수 1~10 · 길이 30/45/60/90 · 분야 12 · 자막 스타일 · 저작권 안내 · 도구 업데이트', d.count === 10 && d.len === '30,45,60,90' && d.genres === 12 && d.caps >= 20 && d.warn && d.update && d.startDisabled && enabled, JSON.stringify(d));
  await win.click('[role="dialog"] button[aria-label="닫기"]');
}

ok('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const pass = results.filter((r) => r.pass).length;
console.log(`\n${pass}/${results.length} 통과 (${lap()})`);
process.exit(pass === results.length ? 0 : 1);
