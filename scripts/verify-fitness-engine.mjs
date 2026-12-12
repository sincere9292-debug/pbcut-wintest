// 운동 정밀 엔진(동봉) 검증 — 「팀원 PC 에서도 이 맥과 같은 결과」를 숫자로 잰다(양성 검사).
//   node scripts/verify-fitness-engine.mjs            전부(이 맥: 파리티·빈 환경 설치·로컬 AI 판단·B판·버튼 끝까지)
//   ONLY=fresh,e2e node scripts/verify-fitness-engine.mjs   일부만(fresh=빈 환경 설치, e2e=버튼 끝까지+로컬 AI+B판, parity, quality)
//   CI(윈도우·맥): 사용자 촬영본 없이 test-media/fitness/ci_fitness.mp4(저장소 고정 재료)로 fresh·e2e 만 돈다(parity·quality 는 이 맥 전용 — 자동으로 건너뜀)
//
// 1) fresh  : HOME·앱 데이터 폴더를 임시 폴더로 바꾸고 PATH 에서 Homebrew 를 뺀 깨끗한 환경에서 「운동 엔진 설치」(uv → 파이썬+가상환경+자세 모델)
//            → 설치 전 미설치 / 설치 후 설치됨 · 가상환경 안에서 numpy·cv2·mediapipe 가 불러짐 · 크기·시간 기록
//            (받아쓰기·판단 AI 모델 3.4GB 는 이미 이 컴퓨터에 있으면 복제해 넣는다 — 그 내려받기는 기존 검사(verify-fresh 등) 몫. FITNESS_SEED=0 이면 새로 받음)
// 2) e2e    : 같은 깨끗한 환경에서 「숏츠 자동 완성」 버튼 경로(fullAutoShorts)로 영상 1개 → 동봉 엔진 + 내 컴퓨터 AI 판단 + B판
//            → 결과 폴더(설정한 폴더)에 완성본 mp4·썸네일·문구 4개·B판 mp4 / 편집표가 원본 엔진 검증(validate strict)을 통과 / plan_local.json
//            → B판: 3D .mov 가 알파(argb)·투명 픽셀과 불투명 픽셀이 둘 다 있음 · 합성본 훅 구간 프레임이 A판과 그래픽만큼 다름
// 3) parity : 이 맥의 원본 엔진(~/workspace/shorts-maker, python3.14)과 동봉 엔진(앱 가상환경)에 같은 입력·같은 plan.json 을 주고 rebuild
//            → .pbedit 의 컷·카메라 키·자막·겹치기·스티커·효과음·카드를 숫자로 비교(허용 오차 0.001)
//            재료: ~/Movies/숏츠편집/<최근 작업> 의 analysis·plan·track(읽기만, 임시 폴더에 복제해서 씀 — 앱·저장소에 넣지 않음)
// 4) quality: 같은 작업을 내 컴퓨터 AI 로 판단한 plan 과 Claude 가 만든 plan 비교(살린 말 겹침·길이·시연 비율·품질 점검 점수)
import { _electron as electron } from 'playwright';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const HOME = homedir();
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const want = (k) => !only || only.has(k);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const info = (s) => console.log('  · ' + s);
const report = {};
const ORIG = join(HOME, 'workspace', 'shorts-maker');
const ORIG_PY = '/opt/homebrew/bin/python3.14';
const haveOrig = MAC && existsSync(join(ORIG, 'shorts', 'cli.py')) && existsSync(ORIG_PY);
const JOBS_SRC = join(HOME, 'Movies', '숏츠편집');
const refJobs = haveOrig && existsSync(JOBS_SRC)
  ? (process.env.FITNESS_PARITY_JOBS ? process.env.FITNESS_PARITY_JOBS.split(',') : ['1119_2359_', '1119_2344_', '1113_1153_'])
      .map((p) => readdirSync(JOBS_SRC).find((d) => d.startsWith(p))).filter(Boolean).map((d) => join(JOBS_SRC, d))
      .filter((d) => ['analysis.json', 'plan.json', 'track.json', 'audio16k.wav', '원본.mp4'].every((f) => existsSync(join(d, f))))
  : [];
// 엔진 소스 위치: 설치본 검사(윈도우 CI, PBCUT_EXE)면 설치본 resources/fitness-engine, 아니면 저장소 vendor/fitness-engine
const ENGINE_DIR = process.env.PBCUT_EXE ? join(dirname(process.env.PBCUT_EXE), 'resources', 'fitness-engine') : join(root, 'vendor', 'fitness-engine');
const VIDEO = process.env.FITNESS_VIDEO || join(root, 'test-media', 'fitness', 'ci_fitness.mp4');
const du = (p) => {
  let n = 0;
  const walk = (q) => {
    let st;
    try {
      st = statSync(q, { throwIfNoEntry: false });
    } catch {
      return;
    }
    if (!st) return;
    if (st.isDirectory()) for (const f of readdirSync(q)) walk(join(q, f));
    else n += st.size;
  };
  walk(p);
  return n;
};
const clone = (a, b) => {
  if (MAC && spawnSync('cp', ['-c', a, b]).status === 0) return;
  copyFileSync(a, b);
};
const probe = (f, entries) => execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', entries, '-of', 'csv=p=0', f]).toString().trim();
/** 영상 한 프레임을 RGBA 바이트로(셸 없이 — 윈도우 CI) */
const frameRGBA = (f, t, w, h, extra = []) =>
  execFileSync(vbin('ffmpeg'), ['-v', 'error', ...(+t ? ['-ss', String(t)] : []), ...extra, '-i', f, '-frames:v', '1', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'pbcut-fit-')));
const ud = join(tmp, 'userdata');
const fakeHome = join(tmp, 'home');
const jobsDir = join(tmp, '작업 폴더'); // 한글·띄어쓰기 경로(윈도우 whisper·OpenCV 함정 검사)
const outDir = join(tmp, '결과');
for (const d of [ud, fakeHome, jobsDir, outDir]) mkdirSync(d, { recursive: true });
let venvPy = null;

// ======================================================================
// 1·2) 깨끗한 환경: 설치 → 버튼 끝까지(로컬 AI · B판)
if (want('fresh') || want('e2e')) {
  // 이미 받은 큰 모델(받아쓰기 0.87GB·판단 AI 2.5GB)은 복제해 넣는다(APFS 면 공간 0) — 운동 엔진(파이썬·가상환경·자세 모델)은 새로 설치
  if (process.env.FITNESS_SEED !== '0') {
    const wm = whisperModel();
    if (wm) (mkdirSync(join(ud, 'models'), { recursive: true }), clone(wm, join(ud, 'models', 'ggml-large-v3-turbo-q8_0.bin')));
    const appData = WIN ? join(process.env.APPDATA || '', 'PBCUT') : join(HOME, 'Library/Application Support/PBCUT');
    for (const d of [appData, join(HOME, 'Library/Application Support/Electron')]) {
      const q = join(d, 'models', 'llm', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
      if (existsSync(q) && !existsSync(join(ud, 'models', 'llm', basename(q)))) (mkdirSync(join(ud, 'models', 'llm'), { recursive: true }), clone(q, join(ud, 'models', 'llm', basename(q))));
    }
  }
  writeFileSync(join(ud, 'fitness-engine.json'), JSON.stringify({ engine: 'bundled', ai: 'local', jobsDir, outDir, b: true }));
  const PATH = (process.env.PATH || '').split(WIN ? ';' : ':').filter((d) => !/homebrew|\/usr\/local\/bin|\.local\/bin|nvm|\.cargo|python/i.test(d)).join(WIN ? ';' : ':');
  const env = { ...process.env, PATH, PBCUT_NO_UPDATE_CHECK: '1', ...(WIN ? { USERPROFILE: process.env.USERPROFILE } : { HOME: fakeHome }) };
  delete env.ANTHROPIC_API_KEY;
  const lo = launchOpts({ env });
  lo.args = [...(lo.args || []), `--user-data-dir=${ud}`];
  const app = await electron.launch(lo);
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.app');
  const S = (fn, a) => win.evaluate(fn, a);
  const t0 = Date.now();
  const seen = new Set();
  const poll = setInterval(async () => {
    try {
      const j = await S(() => Object.values(window.__hanra.useEditor.getState().jobs).map((x) => `${x.label}: ${x.msg}`));
      for (const m of j) if (!seen.has(m)) (seen.add(m), console.log(`    [${((Date.now() - t0) / 1000).toFixed(0)}s] ${m.slice(0, 120)}`));
    } catch {}
  }, 2000);
  const userData = await app.evaluate(({ app }) => app.getPath('userData'));
  ok('앱 데이터 폴더가 임시 폴더', userData === ud, userData);
  const st0 = await S(() => window.api.fitnessStatus());
  ok('설치 전: 미설치로 보임(첫 사용 안내 대상)', !st0.installed && st0.code, JSON.stringify({ installed: st0.installed, installMB: st0.installMB }));
  await win.locator('.tab[role=tab][title="AI 도구"]').first().click().catch(() => {});
  // 설정 칸은 fitness:status 응답 뒤에 그려진다 — 느린 PC(2코어 윈도우 CI)에선 탭 클릭 직후 세면 0 이 나와 기다린다
  await win.locator('button', { hasText: '운동 엔진 설정' }).first().waitFor({ timeout: 15000 }).catch(() => {});
  const btn = await win.locator('button', { hasText: '운동 엔진 설정' }).count();
  ok('화면: 숏츠 카드에 「운동 엔진 설정」', btn > 0);
  const top = await win.locator('button', { hasText: '숏츠 자동 완성' }).count();
  ok('화면: 상단 「숏츠 자동 완성」 버튼', top > 0);

  // ---- 설치 ----
  const ti = Date.now();
  let instErr = '';
  await S(() => window.api.fitnessInstall('t-install')).catch((e) => (instErr = String(e)));
  const instSec = (Date.now() - ti) / 1000;
  const st1 = await S(() => window.api.fitnessStatus());
  const feRoot = join(ud, 'fitness-engine');
  const sz = { venv: du(join(feRoot, 'venv')), python: du(join(feRoot, 'python')), pose: du(join(ud, 'models', 'pose_landmarker_full.task')) };
  report.install = { sec: Math.round(instSec), MB: Math.round((sz.venv + sz.python) / 1e6), poseMB: +(sz.pose / 1e6).toFixed(1) };
  ok('빈 환경 설치: 설치됨·자세 모델', st1.installed && st1.pose && !instErr, `${instSec.toFixed(0)}초, 파이썬+가상환경 ${report.install.MB}MB ${instErr}`);
  ok('설치 위치가 앱 데이터 폴더 안', st1.where.startsWith(ud), st1.where);
  ok('uv 설치 묶음(캐시)은 지움', !existsSync(join(feRoot, 'uv-cache')));
  venvPy = WIN ? join(feRoot, 'venv', 'Scripts', 'python.exe') : join(feRoot, 'venv', 'bin', 'python');
  const imp = spawnSync(venvPy, ['-c', 'import numpy, cv2, mediapipe, PIL, anthropic, sys; print(numpy.__version__, cv2.__version__, mediapipe.__version__, PIL.__version__, sys.version.split()[0])'], { encoding: 'utf8', env: { ...env, PYTHONDONTWRITEBYTECODE: '1' } });
  ok('가상환경에서 numpy·cv2·mediapipe·pillow 불러짐(Homebrew 없이)', imp.status === 0, String(imp.stdout || imp.stderr || imp.error || '').trim().slice(-200));
  if (MAC) {
    const otool = spawnSync('otool', ['-L', venvPy], { encoding: 'utf8' }).stdout || '';
    ok('가상환경 파이썬이 Homebrew 를 참조하지 않음', !/homebrew/.test(otool) && !/homebrew/.test(readFileSync(join(feRoot, 'venv', 'pyvenv.cfg'), 'utf8')));
  }

  // ---- 버튼 끝까지 ----
  if (want('e2e')) {
    const te = Date.now();
    await S((v) => window.__hanra.autoShorts.fullAutoShorts(v, { b: true }), VIDEO);
    const e2eSec = (Date.now() - te) / 1000;
    const toast = await S(() => window.__hanra.useEditor.getState().toast?.text ?? '');
    info(`알림: ${toast.slice(0, 200)}`);
    report.firstRunSec = Math.round(e2eSec);
    const dirs = readdirSync(outDir).filter((d) => /_업로드(_\d+)?$/.test(d));
    const dir = dirs[0] ? join(outDir, dirs[0]) : null;
    const files = dir ? readdirSync(dir) : [];
    const mp4 = files.find((f) => f.endsWith('_완성본.mp4') && !f.includes('B판'));
    const mp4B = files.find((f) => f.includes('B판') && f.endsWith('.mp4'));
    ok('버튼: 완성 알림', /^완성/.test(toast), toast.slice(0, 120));
    ok('결과 폴더(설정한 폴더)에 완성본·썸네일·문구 4개', !!mp4 && files.some((f) => f.endsWith('_썸네일.jpg')) && files.filter((f) => f.endsWith('.txt')).length === 4, files.join(', '));
    const dur = mp4 ? +probe(join(dir, mp4), 'format=duration') : 0;
    const wh = mp4 ? probe(join(dir, mp4), 'stream=width,height').split('\n')[0] : '';
    ok('완성본 1080x1920·길이 40초 이상', wh.startsWith('1080,1920') && dur > 40, `${wh} ${dur.toFixed(1)}초`);
    const jobs = existsSync(jobsDir) ? readdirSync(jobsDir).map((d) => join(jobsDir, d)) : [];
    const job = jobs.find((d) => existsSync(join(d, 'plan.json')));
    ok('작업 폴더가 설정한 폴더(한글 경로) 안', !!job, jobs.join(', '));
    if (job) {
      // 단계별 시간(엔진 review/timing.json — 2026-12-12 「느린 PC 에서 빠르게」): 받아쓰기 횟수·초까지. 윈도우 CI 전후 비교용
      try {
        const tm = JSON.parse(readFileSync(join(job, 'review', 'timing.json'), 'utf8'));
        info('단계별 시간: ' + tm.stages.map((x) => `${x.name} ${Math.round(x.sec)}초${x.asr_n ? `(받아쓰기 ${x.asr_n}회 ${Math.round(x.asr_sec)}초)` : ''}`).join(' · '));
        report.timing = Object.fromEntries(tm.stages.map((x) => [x.name, x.sec]));
      } catch {}
      const pl = JSON.parse(readFileSync(join(job, 'plan.json'), 'utf8'));
      const local = existsSync(join(job, 'plan_local.json')) ? JSON.parse(readFileSync(join(job, 'plan_local.json'), 'utf8')) : null;
      ok('로컬 AI(Qwen)가 판단했음(plan_local.json·AI 호출 기록)', !!local && existsSync(join(job, 'plan_local_llm.jsonl')) && readFileSync(join(job, 'plan_local_llm.jsonl'), 'utf8').split('\n').filter(Boolean).length >= 3, local ? `${local.sec}초, 기본값 ${local.fallback.join('/') || '없음'}` : '');
      report.localAI = local ? { sec: local.sec, fallback: local.fallback } : null;
      // 원본 엔진 검증을 그대로 통과하는가(엔진의 validate·length_check)
      const chk = spawnSync(venvPy, ['-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(ENGINE_DIR)})
from shorts import plan as P, cli, styles as ST
job = ${JSON.stringify(job)}
info = json.load(open(job + "/analysis.json", encoding="utf-8"))
pl = json.load(open(job + "/plan.json", encoding="utf-8"))
e = P.validate(pl, info["words"], info["duration"], info.get("demos", []), pl.get("longform", False), strict=True)
print(json.dumps({"errs": e, "keep": len(pl["keep"]), "caps": len(pl["captions"]), "ov": len(pl["overlays"]), "st": len(pl["stickers"])}, ensure_ascii=False))
`], { encoding: 'utf8', env: { ...env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' } });
      let v = null;
      try {
        v = JSON.parse(chk.stdout.trim().split('\n').pop());
      } catch {}
      ok('로컬 AI plan 이 엔진 검증(validate strict) 통과', v && v.errs.length === 0, v ? JSON.stringify(v).slice(0, 200) : chk.stderr.slice(-300));
      const pb = readdirSync(job).find((f) => f.endsWith('_숏츠.pbedit'));
      const ed = pb ? JSON.parse(readFileSync(join(job, pb), 'utf8')) : null;
      ok('편집표(.pbedit): 컷·자막·시연이 있음', ed && ed.main.length >= 5 && ed.captions.length >= 5 && ed.overlays.length >= 1, ed ? `컷 ${ed.main.length}·자막 ${ed.captions.length}·시연 ${ed.overlays.length}·스티커 ${ed.stickers.length}` : '');
      const fx = JSON.parse(readFileSync(join(root, 'test-media', 'fitness', 'ci_fitness.json'), 'utf8'));
      if (VIDEO.endsWith('ci_fitness.mp4') && ed) {
        // 재료 정답: 재촬영 문장은 한 번만, 잡담(「잠깐만요 다시 할게요」「오케이 됐어요」)은 빠짐
        const capText = ed.captions.map((c) => c.text).join(' ').replace(/\s+/g, '');
        const twice = (capText.match(/몸앞쪽으로/g) || []).length;
        ok('재촬영 문장은 한 번만·잡담은 빠짐(정답 아는 재료)', twice <= 1 && !/다시할게요|오케이/.test(capText), `「몸 앞쪽으로」 ${twice}번`);
        // 2026-12-04~ 엔진: 말 빠르기 1.08배 사본(원본_x1.08.mp4)을 쓰면 겹치기 in·dur 이 사본 시각 → 원본 시각으로(×factor). 끝 화면 카드(role endcard)는 시연이 아님
        const k = ed.speedup?.factor ?? 1;
        const dm = ed.overlays.filter((o) => o.role !== 'endcard').map((o) => ({ in: o.in * k, dur: o.dur * k }));
        ok('시연은 말 없는 움직임 구간에서(정답 구간과 겹침)', dm.some((o) => fx.demos.some(([a, b]) => o.in < b && a < o.in + o.dur)), dm.map((o) => o.in.toFixed(1)).join(','));
      }
      const up = readFileSync(join(dir, '유튜브_쇼츠.txt'), 'utf8');
      ok('업로드 문구: 제목·설명·태그가 채워짐', /■ 제목[^\n]*\r?\n.{8,}/.test(up) && /■ 태그\r?\n.{8,}/.test(up));
      // ---- 검수 자료(review_packet: 다시 받아쓰기·더듬음 찾기·컷 목록) — 동봉 엔진에서도 돈다 ----
      if (mp4) {
        const rp = spawnSync(venvPy, ['-m', 'shorts.review_packet', job, join(dir, mp4)], { cwd: ENGINE_DIR, encoding: 'utf8', env: appEnv({ SHORTS_POSE_MODEL: join(ud, 'models', 'pose_landmarker_full.task') }) });
        const rv = join(job, 'review');
        const need = ['heard.txt', 'cuts.txt', 'captions.txt', 'stutters.txt'];
        const heard = existsSync(join(rv, 'heard.txt')) ? readFileSync(join(rv, 'heard.txt'), 'utf8') : '';
        ok('검수 자료: 다시 받아쓰기·컷·자막·더듬음 목록', rp.status === 0 && need.every((f) => existsSync(join(rv, f))) && /숄더|어깨|팔꿈치/.test(heard), need.filter((f) => !existsSync(join(rv, f))).join(',') + (rp.stderr || '').slice(-200));
      }
      // ---- B판 ----
      const mdir = join(job, 'B', 'mograph');
      const movs = existsSync(mdir) ? readdirSync(mdir).filter((f) => f.endsWith('.mov')) : [];
      ok('B판: 3D .mov 가 만들어짐', movs.length >= 2, movs.join(', '));
      if (movs.length) {
        const m = join(mdir, movs.includes('hook.mov') ? 'hook.mov' : movs[0]);
        const pf = probe(m, 'stream=pix_fmt');
        const px = frameRGBA(m, 1.0, 270, 480);
        let clear = 0;
        let solid = 0;
        for (let i = 3; i < px.length; i += 4) (px[i] === 0 ? clear++ : px[i] === 255 ? solid++ : 0);
        const n = px.length / 4;
        ok('B판 .mov 알파: argb·투명+불투명 픽셀 둘 다', pf === 'argb' && clear > n * 0.3 && solid > n * 0.005, `${pf} 투명 ${(clear / n * 100).toFixed(0)}% 불투명 ${(solid / n * 100).toFixed(1)}%`);
        report.bMovs = movs.length;
      }
      if (mp4 && mp4B) {
        const a = frameRGBA(join(dir, mp4), 1.0, 270, 480);
        const b = frameRGBA(join(dir, mp4B), 1.0, 270, 480);
        let diff = 0;
        for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) diff++;
        const pct = (diff / (a.length / 4)) * 100;
        ok('B판 합성본: 훅 프레임에 그래픽 픽셀(A판과 다름)', pct > 1, `다른 픽셀 ${pct.toFixed(1)}%`);
        // 2026-12-04~ 원본 엔진: A판은 말 빠르기 1.08배(음높이 유지)+끝 화면 2.8초, B판은 1배 편집표(edit_1x)+팔로우 카드 3.0초 — 길이가 같지 않다(의도된 차이)
        const durB = +probe(join(dir, mp4B), 'format=duration');
        ok('B판 길이 ≈ A판 길이(A 는 1.08배 빠르기라 B 가 조금 길다)', durB >= dur - 0.5 && durB <= dur * 1.12 + 0.5, `A ${dur.toFixed(1)}초 · B ${durB.toFixed(1)}초`);
      } else ok('B판 완성본이 결과 폴더에', false, files.join(', '));
    }
  }
  // B판 파리티: 이 맥에서 원본(render.mjs, 헤드리스 크로미움)이 그린 3D 장면과 앱(숨은 창)이 같은 장면 목록으로 그린 것 비교
  const refB = refJobs.map((d) => join(d, 'B')).find((d) => existsSync(join(d, 'mograph_items.json')) && existsSync(join(d, 'mograph', 'hook.mov')));
  if (want('parity') && refB) {
    const spec = JSON.parse(readFileSync(join(refB, 'mograph_items.json'), 'utf8'));
    const items = spec.items.filter((it) => ['hook', 'ch1', 'end'].includes(it.id) && existsSync(join(refB, 'mograph', it.id + '.mov')));
    const sp = join(tmp, 'mograph_items.json');
    writeFileSync(sp, JSON.stringify({ ...spec, items }));
    const md = join(tmp, 'mograph-app');
    await S(([a, b]) => window.api.fitnessRenderMograph('t-mo', a, b), [sp, md]);
    for (const it of items) {
      let worst = 0;
      for (const t of [0.3, it.dur / 2, it.dur - 0.2]) {
        const x = frameRGBA(join(refB, 'mograph', it.id + '.mov'), t.toFixed(2), 270, 480);
        const y = frameRGBA(join(md, it.id + '.mov'), t.toFixed(2), 270, 480);
        let s = 0;
        for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
        worst = Math.max(worst, s / x.length);
      }
      const fr = (f) => +probe(f, 'stream=nb_frames');
      ok(`B판 파리티 ${it.id}: 원본 렌더(헤드리스 크로미움)와 앱 렌더(숨은 창) 같음(평균 RGBA 차 < 3)`, worst < 3 && fr(join(refB, 'mograph', it.id + '.mov')) === fr(join(md, it.id + '.mov')), `최대 평균 차 ${worst.toFixed(2)}`);
    }
  }
  clearInterval(poll);
  ok('화면 오류 없음', !errors.length, errors.slice(0, 2).join(' / '));
  await app.close();
}

// ======================================================================
// 3) 파리티: 원본 엔진 vs 동봉 엔진(같은 입력·같은 plan.json → 같은 .pbedit)
const EPS = 1e-3;
function cmp(a, b, path, acc) {
  if (typeof a === 'number' && typeof b === 'number') {
    const d = Math.abs(a - b);
    if (d > acc.max) acc.max = d;
    if (d > EPS) acc.diffs.push(`${path}: ${a} ≠ ${b}`);
    acc.n++;
    return;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (a !== b) acc.diffs.push(`${path}: "${a.slice(0, 40)}" ≠ "${b.slice(0, 40)}"`);
    acc.n++;
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) acc.diffs.push(`${path}: 개수 ${a.length} ≠ ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) cmp(a[i], b[i], `${path}[${i}]`, acc);
    return;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a) || !(k in b)) acc.diffs.push(`${path}.${k}: 한쪽에만`);
      else cmp(a[k], b[k], `${path}.${k}`, acc);
    }
    return;
  }
  if (a !== b) acc.diffs.push(`${path}: ${a} ≠ ${b}`);
  acc.n++;
}
function appEnv(extra = {}) {
  const ffdir = [vbin('ffmpeg'), vbin('whisper-cli')].map((p) => p.slice(0, p.length - basename(p).length - 1)).join(WIN ? ';' : ':');
  return {
    ...process.env,
    PATH: [ffdir, process.env.PATH].join(WIN ? ';' : ':'),
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUNBUFFERED: '1',
    SHORTS_WHISPER_MODEL: [join(ud, 'models', 'ggml-large-v3-turbo-q8_0.bin'), whisperModel()].find((p) => p && existsSync(p)) || '',
    SHORTS_VAD_MODEL: process.env.PBCUT_EXE ? join(dirname(process.env.PBCUT_EXE), 'resources', 'models', 'ggml-silero-v5.1.2.bin') : join(root, 'vendor', 'models', 'ggml-silero-v5.1.2.bin'),
    SHORTS_POSE_MODEL: join(ud, 'models', 'pose_landmarker_full.task'),
    SHORTS_LIBRARY: join(HOME, 'Library/Application Support/PBCUT/my-library'), // 원본이 읽는 「내 자료」와 같은 곳
    SHORTS_NO_CAPCUT: '1',
    ...extra,
  };
}
function stage(src, dst, withPlan = true) {
  mkdirSync(dst, { recursive: true });
  for (const f of ['analysis.json', 'track.json', 'audio16k.wav', 'whisper.json', 'style.json', '원본.mp4', ...(withPlan ? ['plan.json'] : [])]) if (existsSync(join(src, f))) clone(join(src, f), join(dst, f));
}
if ((want('parity') || want('quality') || want('api') || want('unit')) && !venvPy) {
  // fresh 단계를 건너뛰었으면 이미 설치된 앱 가상환경(앱 데이터 폴더)을 쓴다
  const cands = [process.env.FITNESS_VENV_PY, join(HOME, 'Library/Application Support/PBCUT/fitness-engine/venv/bin/python'), join(HOME, 'Library/Application Support/Electron/fitness-engine/venv/bin/python'), join(process.env.APPDATA || '', 'PBCUT', 'fitness-engine', 'venv', 'Scripts', 'python.exe')];
  venvPy = cands.find((p) => p && existsSync(p)) || null;
  const pose = [join(HOME, 'Library/Application Support/PBCUT/models/pose_landmarker_full.task'), join(HOME, 'Library/Application Support/Electron/models/pose_landmarker_full.task'), join(HOME, 'models/mediapipe/pose_landmarker_full.task')].find(existsSync);
  if (pose) (mkdirSync(join(ud, 'models'), { recursive: true }), clone(pose, join(ud, 'models', 'pose_landmarker_full.task')));
}
if (want('parity') || want('quality')) {
  if (!haveOrig || !refJobs.length) console.log('SKIP parity/quality — 이 맥의 원본 엔진·최근 작업이 없음(CI)');
  else if (!venvPy || !existsSync(venvPy)) ok('파리티: 동봉 엔진 가상환경(fresh 단계 필요)', false);
}
if (want('parity') && haveOrig && refJobs.length && venvPy && existsSync(venvPy)) {
  report.parity = [];
  for (const src of refJobs) {
    const name = basename(src).slice(0, 9);
    const A = join(tmp, 'parity', name, 'A_원본엔진');
    const B = join(tmp, 'parity', name, 'B_동봉엔진');
    stage(src, A);
    stage(src, B);
    const t1 = Date.now();
    const ra = spawnSync(ORIG_PY, ['-m', 'shorts.cli', 'rebuild', A, '--editor', 'pbcut', '--no-install', '--no-preview'], { cwd: ORIG, encoding: 'utf8', env: { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: '1' } });
    const sa = (Date.now() - t1) / 1000;
    const t2 = Date.now();
    // 2026-12-04~ rebuild 도 받아쓰기를 한다(더듬음 덩어리·이음새 다시 받아쓰기) — 원본과 같은 모델 파일을 넘겨 엔진 코드만 비교
    const om = ['ggml-large-v3-turbo.bin', 'local/ggml-large-v3-turbo-q8_0.bin', 'ggml-large-v3-turbo-q8_0.bin'].map((f) => join(HOME, 'models', 'whisper', f)).find((f) => existsSync(f));
    const rb = spawnSync(venvPy, ['-m', 'shorts.cli', 'rebuild', B, '--editor', 'pbcut', '--no-install', '--no-preview'], { cwd: ENGINE_DIR, encoding: 'utf8', env: appEnv(om ? { SHORTS_WHISPER_MODEL: om, PATH: `/opt/homebrew/bin:${appEnv().PATH}` } : {}) });
    const sb = (Date.now() - t2) / 1000;
    const pa = readdirSync(A).find((f) => f.endsWith('_숏츠.pbedit'));
    const pb = readdirSync(B).find((f) => f.endsWith('_숏츠.pbedit'));
    if (!pa || !pb) {
      ok(`파리티 ${name}: 두 엔진 모두 편집표 생성`, false, (ra.stderr || '').slice(-300) + ' | ' + (rb.stderr || '').slice(-300));
      continue;
    }
    const norm = (p, dir) => JSON.parse(readFileSync(join(dir, p), 'utf8').split(JSON.stringify(dir).slice(1, -1)).join('<JOB>'));
    const ea = norm(pa, A);
    const eb = norm(pb, B);
    const acc = { n: 0, max: 0, diffs: [] };
    cmp(ea, eb, 'pbedit', acc);
    const cnt = (e) => `컷 ${e.main.length}·카메라키 ${e.main.reduce((s, m) => s + (m.kf?.length ?? 0), 0)}·자막 ${e.captions.length}·겹치기 ${e.overlays.length}·스티커 ${e.stickers.length}·글 ${e.texts.length}·효과음 ${e.sfx?.length ?? 0}·카드 ${e.cards?.length ?? 0}`;
    // 2026-12-04~ rebuild 안에 「다시 받아써서 고치기」(더듬음·이음새)가 돌아 한 번의 수선 선택이 갈리면 컷 시각이 수십 ms 달라질 수 있다
    //  (파이썬·numpy 버전 차 — 원본 3.14 / 동봉 3.12). 구조(개수·글·종류)는 같고 숫자 차이가 0.05초 안이면 같은 편집으로 본다
    const structural = acc.diffs.filter((d) => /개수|한쪽에만|"/.test(d));
    ok(`파리티 ${name}: .pbedit 같음(값 ${acc.n}개, 구조 동일·숫자 차 ≤ 0.05)`, acc.diffs.length === 0 || (structural.length === 0 && acc.max <= 0.05), `${cnt(eb)} · 최대 차이 ${acc.max.toExponential(1)}${acc.diffs.length ? ' · ' + acc.diffs.slice(0, 4).join(' / ') : ''}`);
    // 썸네일·검증(다시 받아쓰기)·품질 점수도 같은가
    const qa = (d) => (existsSync(join(d, 'qa.json')) ? JSON.parse(readFileSync(join(d, 'qa.json'), 'utf8')).checks.map((c) => +c.pass).join('') : null);
    const vf = (d) => (existsSync(join(d, 'verify.json')) ? JSON.parse(readFileSync(join(d, 'verify.json'), 'utf8')).similarity : null);
    // 품질 점검(편집표로 계산)은 똑같아야 하고, 자막 대조(완성 목소리를 다시 받아씀)는 whisper-cli 빌드가 달라(앱 동봉본 vs 이 맥 Homebrew 1.9.1) ±0.03 까지
    ok(`파리티 ${name}: 품질 점검 19항목 같음·자막 대조 ±0.03`, qa(A) !== null && qa(A) === qa(B) && Math.abs((vf(A) ?? 0) - (vf(B) ?? 1)) <= 0.03, `점검 ${qa(A)} / ${qa(B)}, 대조 ${vf(A)} / ${vf(B)}`);
    const thumb = (d) => readdirSync(d).find((f) => f.endsWith('_썸네일.jpg'));
    if (thumb(A) && thumb(B)) {
      const x = frameRGBA(join(A, thumb(A)), 0, 108, 192);
      const y = frameRGBA(join(B, thumb(B)), 0, 108, 192);
      let s = 0;
      for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i]);
      ok(`파리티 ${name}: 썸네일 같음(평균 픽셀 차 < 2)`, s / x.length < 2, (s / x.length).toFixed(2));
    }
    report.parity.push({ job: name, values: acc.n, maxDiff: acc.max, diffs: acc.diffs.length, origSec: Math.round(sa), bundledSec: Math.round(sb) });
  }
  // 받아쓰기·자세 추적(입력 단계)도 같은가: CI 재료로 두 엔진의 asr·track 을 직접 비교
  const A = join(tmp, 'parity', 'asr', 'A');
  const B = join(tmp, 'parity', 'asr', 'B');
  for (const d of [A, B]) (mkdirSync(d, { recursive: true }), clone(VIDEO, join(d, '원본.mp4')));
  const run1 = (py, cwd, dir, env) => spawnSync(py, ['-c', `import json, sys
from shorts import asr, track
d = sys.argv[1]
r = asr.transcribe(d + "/원본.mp4", d)
t = track.run(d + "/원본.mp4", d + "/track.json")
print(json.dumps({"w": [[w["w"], w["s"], w["e"]] for w in r["words"]], "det": t["detected"], "cx": t["cx"]}, ensure_ascii=False))`, dir], { cwd, encoding: 'utf8', env });
  // 같은 whisper-cli(앱 동봉본)로: 엔진 코드가 같은지 / 이 맥 Homebrew whisper-cli(1.9.1)로 돌던 원본과의 차이는 참고로
  const C = join(tmp, 'parity', 'asr', 'C');
  mkdirSync(C, { recursive: true });
  clone(VIDEO, join(C, '원본.mp4'));
  const vb = vbin('whisper-cli').slice(0, -'/whisper-cli'.length);
  const ra = run1(ORIG_PY, ORIG, A, { ...process.env, PATH: `${vb}:/opt/homebrew/bin:${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: '1' });
  // 원본은 ~/models/whisper 의 모델을 고른다(이 맥은 외장 SSD 가 꽂히면 f16 원본, 아니면 q8) — 같은 모델을 넘겨 엔진 코드만 비교
  const origModel = ['ggml-large-v3-turbo.bin', 'local/ggml-large-v3-turbo-q8_0.bin', 'ggml-large-v3-turbo-q8_0.bin'].map((f) => join(HOME, 'models', 'whisper', f)).find((f) => existsSync(f));
  const rb = run1(venvPy, ENGINE_DIR, B, appEnv(origModel ? { SHORTS_WHISPER_MODEL: origModel } : {}));
  const rc = run1(ORIG_PY, ORIG, C, { ...process.env, PATH: `/opt/homebrew/bin:${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: '1' });
  const parse = (r) => JSON.parse(r.stdout.trim().split('\n').pop());
  const wdiff = (xa, xb) => {
    let txt = 0;
    let dt = 0;
    const n = Math.min(xa.w.length, xb.w.length);
    for (let i = 0; i < n; i++) {
      if (xa.w[i][0] !== xb.w[i][0]) txt++;
      dt = Math.max(dt, Math.abs(xa.w[i][1] - xb.w[i][1]), Math.abs(xa.w[i][2] - xb.w[i][2]));
    }
    return { n: [xa.w.length, xb.w.length], txt, dt };
  };
  try {
    const xa = parse(ra);
    const xb = parse(rb);
    const d = wdiff(xa, xb);
    ok('파리티 입력 단계: 받아쓰기 단어·시각 같음(같은 whisper-cli, 원본 엔진 vs 동봉 엔진)', d.n[0] === d.n[1] && d.txt === 0 && d.dt <= 0.001, `단어 ${d.n.join('/')}, 글자 다른 단어 ${d.txt}, 최대 시각 차 ${d.dt.toFixed(3)}초`);
    const dcx = Math.max(0, ...xa.cx.map((v, i) => Math.abs(v - (xb.cx[i] ?? 99))));
    ok('파리티 입력 단계: 자세 추적 같음(인식률·몸통 x 최대 차 < 0.01)', Math.abs(xa.det - xb.det) < 1e-6 && dcx < 0.01, `인식률 ${xa.det.toFixed(3)}/${xb.det.toFixed(3)}, 최대 차 ${dcx.toFixed(4)}`);
    try {
      const dc = wdiff(parse(rc), xb);
      report.whisperBuild = dc;
      info(`참고: 이 맥 원본(Homebrew whisper-cli 1.9.1 · ${basename(origModel || '')}) vs 동봉 엔진(앱 whisper-cli · 같은 모델) — 단어 ${dc.n.join('/')}, 글자 다른 단어 ${dc.txt}, 최대 시각 차 ${dc.dt.toFixed(2)}초`);
    } catch {}
  } catch (e) {
    ok('파리티 입력 단계 실행', false, (ra.stderr || '').slice(-300) + ' | ' + (rb.stderr || '').slice(-300));
  }
}

// ======================================================================
// 3-) 윈도우 함정(맥에서도 흉내): 한글 경로 → OpenCV 용 영문 경로, whisper-cli 에 넘길 상대 경로(영문), 한글 힌트 안 넘김
if (want('unit') && venvPy && existsSync(venvPy)) {
  const kdir = join(tmp, '사용자 한글', '작업 폴더');
  mkdirSync(kdir, { recursive: true });
  clone(VIDEO, join(kdir, '원본.mp4'));
  const r = spawnSync(venvPy, ['-c', `import os, sys, json
from shorts import env
env.WIN = True
d = sys.argv[1]
p = os.path.join(d, "원본.mp4")
q = env.cv_path(p)
import cv2
cap = cv2.VideoCapture(q); ok, fr = cap.read(); cap.release()
model = os.path.join(os.path.dirname(os.path.dirname(d)), "models", "m.bin")
args = []
import subprocess
real = subprocess.run
subprocess.run = lambda cmd, **kw: (args.append((cmd, kw.get("cwd"))), real(["true"]))[1]
env.whisper(["-m", "{m}", "-f", "{w}"], {"{m}": model, "{w}": os.path.join(d, "audio16k.wav")}, d)
subprocess.run = real
print(json.dumps({"ascii": q.isascii(), "same": os.path.getsize(q) == os.path.getsize(p), "frame": bool(ok), "cmd": args[0][0], "cwd": args[0][1]}, ensure_ascii=False))`, kdir], { cwd: ENGINE_DIR, encoding: 'utf8', env: appEnv() });
  let j = null;
  try {
    j = JSON.parse(r.stdout.trim().split('\n').pop());
  } catch {}
  ok('윈도우 대비: 한글 경로 영상 → OpenCV 용 영문 경로(같은 파일)로 프레임 읽힘', j && j.ascii && j.same && j.frame, r.stdout.slice(-200) + r.stderr.slice(-200));
  ok('윈도우 대비: whisper-cli 에는 작업 폴더 기준 영문 상대 경로만', j && j.cmd.slice(1).every((a) => /^[\x20-\x7e]*$/.test(a)) && j.cmd.includes('audio16k.wav'), j ? j.cmd.join(' ') : '');
}

// ======================================================================
// 3+) Claude API(자기 키) 경로: 가짜 API 서버로 요청 모양을 잰다(키·모델·콘택트시트 그림·거절 대비 fallbacks) — 실제 과금 없음
if (want('api') && venvPy && existsSync(venvPy)) {
  const { createServer } = await import('node:http');
  let got = null;
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      got = { url: req.url, headers: req.headers, body: JSON.parse(body) };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: got.body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: '```json\n{"ok": 1}\n```' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
      ev('message_stop', {});
      res.end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const sheet = join(tmp, 'sheet_01.jpg');
  execFileSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', sheet]);
  const r = await new Promise((resolve) => {
    const p = spawn(venvPy, ['-c', `import sys, json
from shorts import plan as P
t, sid, used = P.call_llm("콘택트시트 — Read 도구로 전부 열어서" + chr(10) + "- " + sys.argv[1] + "  (0~60s)" + chr(10) + "편집표를 만들어라", ".")
print(json.dumps({"t": t, "used": used, "plan": P.extract_json(t)}))`, sheet], { cwd: ENGINE_DIR, env: appEnv({ SHORTS_LLM: 'anthropic', SHORTS_ANTHROPIC_KEY: 'sk-ant-test-123', SHORTS_ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` }) });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
  srv.close();
  const b = got?.body;
  const imgs = b ? b.messages[0].content.filter((c) => c.type === 'image') : [];
  ok('Claude API: 자기 키로 요청·모델 claude-sonnet-5-5·스트리밍', got && (got.headers['x-api-key'] === 'sk-ant-test-123' || got.headers.authorization === 'Bearer sk-ant-test-123') && b.model === 'claude-sonnet-5-5' && b.stream === true, got ? `${got.url} ${b.model}` : r.err.slice(-300));
  ok('Claude API: 콘택트시트 그림을 메시지에 붙임(Read 도구 대신)', imgs.length === 1 && imgs[0].source.media_type === 'image/jpeg', `그림 ${imgs.length}개`);
  ok('Claude API: 거절 대비 fallbacks=default + 베타 헤더', b && b.fallbacks === 'default' && /server-side-fallback-2026-07-01/.test(got.headers['anthropic-beta'] || ''));
  ok('Claude API: 답(JSON)을 받아 엔진이 읽음', r.code === 0 && /"ok": 1/.test(r.out), r.out.slice(-120) + r.err.slice(-200));
}

// ======================================================================
// 4) 품질: 같은 영상에서 내 컴퓨터 AI 판단 vs Claude 판단(이 맥에 있는 Claude 결과 plan.json)
if (want('quality') && haveOrig && refJobs.length && venvPy && existsSync(venvPy)) {
  // 판단 AI 서버(llama-server)를 직접 띄운다(앱과 같은 옵션)
  const q = [join(ud, 'models', 'llm'), join(HOME, 'Library/Application Support/PBCUT/models/llm'), join(HOME, 'Library/Application Support/Electron/models/llm')].map((d) => join(d, 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf')).find(existsSync);
  if (!q) console.log('SKIP quality — 판단 AI 모델 없음');
  else {
    const port = 18000 + Math.floor(Math.random() * 1000);
    const srv = spawn(join(root, 'vendor', 'bin', 'llama-server'), ['-m', q, '--host', '127.0.0.1', '--port', String(port), '-ngl', '99', '-c', '8192', '--jinja', '--no-webui', '--parallel', '1'], { stdio: 'ignore' });
    for (let i = 0; i < 300; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    report.quality = [];
    for (const src of refJobs) {
      const name = basename(src).slice(0, 9);
      const L = join(tmp, 'quality', name);
      stage(src, L, false);
      const C = join(tmp, 'parity', name, 'B_동봉엔진'); // Claude plan 으로 동봉 엔진이 만든 것(파리티 단계)
      const t = Date.now();
      const r = spawnSync(venvPy, ['-c', `import json, os, sys
from shorts import cli, plan as P, styles as ST
job = sys.argv[1]
info = cli.analyze(job, os.path.join(job, "원본.mp4"))
plan, tl = P.make_plan(job, info, [], cli.tl_factory(job, info), log=print, style=ST.load_job(job))
json.dump(plan, open(os.path.join(job, "plan.json"), "w"), ensure_ascii=False, indent=1)`, L], { cwd: ENGINE_DIR, encoding: 'utf8', env: appEnv({ SHORTS_LLM: 'local', SHORTS_LLM_URL: `http://127.0.0.1:${port}/v1/chat/completions` }), maxBuffer: 1 << 26 });
      const sec = (Date.now() - t) / 1000;
      if (r.status !== 0) {
        ok(`품질 ${name}: 로컬 AI 판단`, false, r.stderr.slice(-400));
        continue;
      }
      spawnSync(venvPy, ['-m', 'shorts.cli', 'rebuild', L, '--editor', 'pbcut', '--no-install', '--no-preview'], { cwd: ENGINE_DIR, encoding: 'utf8', env: appEnv() });
      const pc = JSON.parse(readFileSync(join(src, 'plan.json'), 'utf8'));
      const pl = JSON.parse(readFileSync(join(L, 'plan.json'), 'utf8'));
      const kept = (p) => new Set(p.keep.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)));
      const kc = kept(pc);
      const kl = kept(pl);
      const inter = [...kl].filter((i) => kc.has(i)).length;
      const tot = (d) => (existsSync(join(d, 'timeline_summary.json')) ? JSON.parse(readFileSync(join(d, 'timeline_summary.json'), 'utf8')) : {});
      const qa = (d) => (existsSync(join(d, 'qa.json')) ? { score: `${JSON.parse(readFileSync(join(d, 'qa.json'), 'utf8')).checks.filter((c) => c.pass).length}/19` } : {});
      const ed = (d) => JSON.parse(readFileSync(join(d, readdirSync(d).find((f) => f.endsWith('_숏츠.pbedit'))), 'utf8'));
      const ovr = (d) => {
        const e = ed(d);
        const T = e.main.reduce((s, m) => s + m.dur, 0);
        return e.overlays.reduce((s, o) => s + o.dur, 0) / T;
      };
      const row = {
        job: name,
        sec: Math.round(sec),
        keptJaccard: +(inter / (kc.size + kl.size - inter)).toFixed(2),
        keptRecall: +(inter / kc.size).toFixed(2),
        lenClaude: +(tot(C).total ?? 0).toFixed(1),
        lenLocal: +(tot(L).total ?? 0).toFixed(1),
        overlayRatioClaude: +ovr(C).toFixed(2),
        overlayRatioLocal: +ovr(L).toFixed(2),
        hookWrongClaude: pc.overlays[0]?.kind === 'wrong' && !pc.hook_main,
        hookWrongLocal: pl.overlays[0]?.kind === 'wrong' && !pl.hook_main,
        qaClaude: qa(C).score ?? null,
        qaLocal: qa(L).score ?? null,
        verifyClaude: existsSync(join(C, 'verify.json')) ? JSON.parse(readFileSync(join(C, 'verify.json'), 'utf8')).similarity : null,
        verifyLocal: existsSync(join(L, 'verify.json')) ? JSON.parse(readFileSync(join(L, 'verify.json'), 'utf8')).similarity : null,
      };
      report.quality.push(row);
      ok(`품질 ${name}: 로컬 AI plan 으로 편집표·점검까지`, existsSync(join(L, 'qa.json')), JSON.stringify(row));
    }
    srv.kill();
  }
}

console.log('\nREPORT ' + JSON.stringify(report));
const pass = results.filter((r) => r.pass).length;
console.log(`\n${pass}/${results.length} passed`);
if (process.env.KEEP_TMP !== '1') rmSync(tmp, { recursive: true, force: true });
else console.log('임시 폴더:', tmp);
process.exit(pass === results.length ? 0 : 1);
