// AI 연결(각자 ChatGPT·Claude·Grok·Gemini 계정 로그인) 검증 — 2026-12-07 (Gemini=agy 2026-12-11)
//   node scripts/verify-ai-providers.mjs
//   FITNESS_PY=<운동 엔진 가상환경 python>  엔진 검사에 쓸 파이썬(없으면 앱 데이터 폴더의 가상환경을 찾음 — 없으면 엔진 검사는 건너뜀)
//   E2E=1  앱 「숏츠 자동 완성」 경로(shorts:make)로 실제 영상 1개 — 고른 AI 가 도중에 못 쓰게 되면(응답 시간 1초로 강제)
//          엔진이 PBCUT 에 내 컴퓨터 AI 를 부탁하고(표준 입력 주고받기) 이어서 편집표를 만드는지. FITNESS_VENV=<가상환경 폴더> 를 복제해 씀
//
// 1) 화면  : 운동 엔진 설정 → 「AI 연결」에 5가지(내 컴퓨터 AI·ChatGPT·Claude·Grok·Gemini)+자기 API 키, 프로그램마다 설치·로그인 상태 표시가
//            main 의 상태 확인(ai:providers)과 같음, 고르면 설정(ai)에 저장, 「설치 방법」에 공식 설치 명령, 비밀번호·토큰은 설정 파일에 없음
//            로그인 안 된 환경(빈 HOME)에서는 모두 「연결됨」이 아님
// 2) 엔진  : 설치·로그인된 프로그램마다 짧은 질문 하나(aicli.call) → JSON 답을 받아 읽힘·걸린 시간
// 3) 대체  : 프로그램을 못 찾게(PATH 에서 뺌) 하면 → 엔진이 @@PBCUT_NEED_LOCAL_LLM 을 찍고 주소를 받아 내 컴퓨터 AI(가짜 서버)로 답함 ·
//            편집표 단계는 SwitchedToLocal(→ localplan.make_plan) · 주소를 못 받으면 한국어 오류 · 터미널 실행(대체 꺼짐)은 예전처럼 오류 ·
//            오류 글 분류(한도·로그인)
import { _electron as electron } from 'playwright';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { root, launchOpts, whisperModel } from './lib/env.mjs';

const WIN = process.platform === 'win32';
const HOME = homedir();
const results = [];
const ok = (name, cond, detail = '') => {
  results.push(!!cond);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const ENGINE = join(root, 'vendor', 'fitness-engine');
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'pbcut-ai-')));
const appData = WIN ? join(process.env.APPDATA || '', 'PBCUT') : join(HOME, 'Library/Application Support/PBCUT');
const venvPy = (v) => (WIN ? join(v, 'Scripts', 'python.exe') : join(v, 'bin', 'python'));
const PY = process.env.FITNESS_PY || [join(appData, 'fitness-engine', 'venv'), join(HOME, 'Library/Application Support/Electron/fitness-engine/venv')].map(venvPy).find(existsSync);

async function launch(ud, env = {}) {
  const lo = launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1', ...env } });
  lo.args = [...(lo.args || []), `--user-data-dir=${ud}`];
  const app = await electron.launch(lo);
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('.app');
  return { app, win, errors, S: (fn, a) => win.evaluate(fn, a) };
}
async function openSettings(win) {
  await win.locator('.tab[role=tab][title="AI 도구"]').first().click().catch(() => {});
  await win.locator('button', { hasText: '운동 엔진 설정' }).first().click();
  await win.locator('[data-ai-connect]').waitFor({ timeout: 10000 });
  // 프로그램 상태 확인(grok 은 4초쯤, agy usage 는 3초쯤)이 끝날 때까지
  await win.locator('[data-ai-provider=grok]').waitFor({ timeout: 40000 });
  await win.locator('[data-ai-provider=gemini]').waitFor({ timeout: 40000 });
}

// ======================================================================
// 1) 화면 — 실제 HOME(이 맥: 셋 다 설치·로그인되어 있음)
{
  const ud = join(tmp, 'ud1');
  mkdirSync(ud, { recursive: true });
  // aiSpeed: 엔진이 잰 편집 판단 시간(AI 마다 마지막 값) — 「AI 연결」에 속도로 보인다(2026-12-12)
  writeFileSync(join(ud, 'fitness-engine.json'), JSON.stringify({ engine: 'bundled', ai: 'local', aiSpeed: { cli: { sec: 190, video: 250, at: '2026-12-12T00:00:00Z' } } }));
  const { app, win, errors, S } = await launch(ud);
  await openSettings(win);
  const paceCli = await win.locator('[data-ai-pace=cli]').innerText().catch(() => '');
  const paceCodex = await win.locator('[data-ai-pace=codex]').innerText().catch(() => '');
  const paceGrok = await win.locator('[data-ai-pace=grok]').innerText().catch(() => '');
  ok('화면: 속도 안내 — ChatGPT·Claude 추천, Grok 가장 느림', /추천/.test(paceCodex) && /추천/.test(paceCli) && /가장 느림/.test(paceGrok) && !/추천/.test(paceGrok), `${paceCodex} / ${paceCli} / ${paceGrok}`);
  ok('화면: 이 PC 에서 잰 편집 판단 시간(Claude 3분 10초 · 영상 4분 10초)', /3분 10초/.test(paceCli) && /4분 10초/.test(paceCli), paceCli);
  const ids = await win.locator('[data-ai-provider]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ai-provider')));
  ok('화면: 내 컴퓨터 AI·ChatGPT·Claude·Grok·Gemini(+자기 API 키) 선택지', ['local', 'chatgpt', 'claude', 'grok', 'gemini'].every((k) => ids.includes(k)) && ids.includes('api'), ids.join(','));
  const label = await win.locator('[data-ai-provider=local]').innerText();
  ok('화면: 내 컴퓨터 AI 가 무료·기본으로 표시', /무료/.test(label) && /기본/.test(label));
  const note = await win.locator('[data-ai-connect]').innerText();
  ok('화면: 「각자 요금제 사용량을 씁니다(추가 결제 없음)」 안내', note.includes('각자 요금제 사용량을 씁니다(추가 결제 없음)'));
  const t0 = Date.now();
  const st = await S(() => window.api.aiProviders());
  const stSec = ((Date.now() - t0) / 1000).toFixed(1);
  for (const p of st) {
    const shown = await win.locator(`[data-ai-provider=${p.id}] [data-status]`).getAttribute('data-status');
    const want = !p.installed ? 'missing' : p.loggedIn ? 'ready' : 'login';
    ok(`화면: ${p.name} 상태 표시 = 실제 상태`, shown === want, `${shown} · ${p.detail}${p.path ? ' · ' + p.path : ''}`);
  }
  console.log(`  · 상태 확인 ${st.length}개 ${stSec}초`);
  // 고르기 → 설정에 저장(이름만)
  for (const [id, ai] of [['chatgpt', 'codex'], ['grok', 'grok'], ['gemini', 'gemini'], ['claude', 'cli'], ['local', 'local']]) {
    // 라디오는 저장 → 상태 다시 읽기로 켜진다(비동기) — 누르고 저장·화면이 따라오는지 본다
    await win.locator(`[data-ai-provider=${id}] input[type=radio]`).first().click();
    await win.waitForTimeout(600);
    const s = await S(() => window.api.fitnessStatus());
    const on = await win.locator(`[data-ai-provider=${id}] input[type=radio]`).first().isChecked();
    ok(`고르기: ${id} → 설정 ai=${ai}·화면 선택됨`, s.ai === ai && on, s.ai);
  }
  const saved = readFileSync(join(ud, 'fitness-engine.json'), 'utf8');
  ok('설정 파일에 비밀번호·토큰·이메일 없음(고른 AI 이름만)', !/token|password|refresh|@|sk-/i.test(saved), saved.replace(/\s+/g, ' ').slice(0, 200));
  // 설치 방법
  for (const p of st) {
    await win.locator(`[data-ai-provider=${p.id}] button`, { hasText: '설치 방법' }).click();
    const how = await win.locator(`[data-howto=${p.id}]`).innerText();
    const official = { chatgpt: 'chatgpt.com/codex/install', claude: 'claude.ai/install', grok: 'x.ai/cli/install', gemini: 'antigravity.google/cli/install' }[p.id];
    ok(`설치 방법: ${p.name} 공식 설치 명령`, how.includes(official) && how.includes(p.install), how.split('\n')[1]?.slice(0, 80));
    await win.locator(`[data-ai-provider=${p.id}] button`, { hasText: '설치 방법' }).click();
  }
  const btn = await win.locator('button', { hasText: '운동 엔진 설정' }).first().innerText();
  ok('설정 버튼 요약에 고른 AI 이름', btn.includes('내 컴퓨터 AI'), btn);
  ok('화면 오류 없음', errors.length === 0, errors.join(' | '));
  await app.close();
}

// 1b) 로그인 안 된 환경(빈 HOME — 맥은 로그인 셸 PATH 도 비어 프로그램을 못 찾음): 모두 「연결됨」이 아니어야
//     (agy 는 인증이 키체인에 있어도 빈 HOME 이면 「Please sign in」 — 2026-12-11 실측)
if (!WIN) {
  const ud = join(tmp, 'ud2');
  const fakeHome = join(tmp, 'home');
  mkdirSync(ud, { recursive: true });
  mkdirSync(fakeHome, { recursive: true });
  // PATH 에서도 nvm·~/.local·homebrew 를 빼서 프로그램을 못 찾게(설치 안 된 팀원 PC 흉내)
  const PATH = (process.env.PATH || '').split(':').filter((d) => !/homebrew|\/usr\/local\/bin|\.local\/bin|nvm|\.grok|\.cargo/i.test(d)).join(':');
  const { app, win, S } = await launch(ud, { HOME: fakeHome, PATH });
  await openSettings(win);
  const st = await S(() => window.api.aiProviders());
  ok('로그인 안 된 환경: 모두 연결됨 아님', st.every((p) => !p.loggedIn), st.map((p) => `${p.name}:${p.installed ? '설치' : '미설치'}/${p.loggedIn ? '로그인' : '로그인 안 됨'}`).join(' '));
  // ⚠️ 설치된 프로그램에는 절대 로그인을 부르지 않는다 — `grok login` 은 지금 로그인을 지우고 새로 시작한다(2026-12-07 검사가 실제 로그인을 풀어 버린 사고)
  const missing = st.find((p) => !p.installed);
  if (missing) {
    const err = await S((id) => window.api.aiLogin(id).then(() => '', (e) => String(e.message || e)), missing.id);
    ok(`미설치 프로그램(${missing.name}) 「로그인」 → 설치 먼저 하라는 한국어 안내(창을 열지 않음)`, /설치/.test(err), err.slice(0, 100));
  } else console.log('  · 미설치 프로그램이 없어 「로그인」 거절 검사는 건너뜀(실제 로그인 창을 열지 않으려고)');
  await win.locator('[data-ai-provider=chatgpt] button', { hasText: '설치 방법' }).click();
  const canInstall = await win.locator('[data-howto=chatgpt] button', { hasText: '바로 설치' }).count();
  ok('미설치면 「설치 방법」 안에 바로 설치 버튼', st.find((p) => p.id === 'chatgpt').installed || canInstall === 1);
  await app.close();
}

// ======================================================================
// 2·3) 엔진 — aicli.py
function py(code, env, onLine) {
  return new Promise((resolve) => {
    const p = spawn(PY, ['-c', code], { cwd: ENGINE, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let buf = '';
    p.stdout.on('data', (d) => {
      out += d;
      buf += d;
      const ls = buf.split(/\r?\n/);
      buf = ls.pop();
      ls.forEach((l) => onLine?.(l, p));
    });
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}
const lastJson = (s) => {
  for (const l of s.trim().split('\n').reverse())
    try {
      return JSON.parse(l);
    } catch {}
  return null;
};

if (!PY) console.log('SKIP 엔진 검사: 운동 엔진 가상환경이 없습니다(FITNESS_PY 로 지정)');
else {
  const job = join(tmp, 'job');
  mkdirSync(job, { recursive: true });
  // 2) 설치·로그인된 프로그램마다 짧은 질문
  const PATH = await new Promise((res) => (WIN ? res(process.env.PATH) : spawn('/bin/zsh', ['-lic', 'printf %s "$PATH"']).stdout.on('data', (d) => res(String(d).trim().split('\n').pop()))));
  const live = await (async () => {
    const ud = join(tmp, 'ud3');
    mkdirSync(ud, { recursive: true });
    const { app, S } = await launch(ud);
    const st = await S(() => window.api.aiProviders());
    await app.close();
    return st;
  })();
  for (const p of live) {
    if (!p.installed || !p.loggedIn) {
      console.log(`  · ${p.name}: ${p.detail} — 엔진 호출 건너뜀`);
      continue;
    }
    const be = { chatgpt: 'codex', claude: 'claude-cli', grok: 'grok', gemini: 'gemini' }[p.id];
    const code = `
import json, time
from shorts import plan as P
t=time.time()
text, sid, used = P.call_llm('운동 숏츠 편집 판단 테스트. 설명 없이 JSON 한 줄만 출력: {"ok": true, "n": 3}', ${JSON.stringify(job)})
print(json.dumps({"text": text, "sec": round(time.time()-t,1), "used": used, "plan": P.extract_json(text)}, ensure_ascii=False))`;
    const r = await py(code, { PATH, SHORTS_LLM: be });
    const j = lastJson(r.out);
    ok(`엔진: ${p.name} 짧은 질문 → JSON 답`, j?.plan?.ok === true && j.plan.n === 3, j ? `${j.sec}초 · ${j.used.join(',')}` : (r.err || r.out).slice(-300));
  }

  // 3) 대체: 프로그램을 못 찾게 하고 가짜 내 컴퓨터 AI 서버로
  let hits = 0;
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      hits++;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '{"ok": true, "n": 3, "from": "local"}' } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/v1/chat/completions`;
  const noCli = { PATH: dirname(PY), SHORTS_FALLBACK_LOCAL: '1' };
  for (const be of ['codex', 'grok', 'gemini', 'claude-cli']) {
    let marks = 0;
    const code = `
import json
from shorts import plan as P, aicli
out = {}
text, sid, used = P.call_llm('JSON 한 줄: {"ok": true, "n": 3}', ${JSON.stringify(job)})
out["text"] = text; out["backend"] = P.BACKEND
P.BACKEND = ${JSON.stringify(be)}
try:
    P.call_llm('편집표', ${JSON.stringify(job)}, plan_step=True)
    out["plan"] = "no-switch"
except aicli.SwitchedToLocal:
    out["plan"] = "switched"
print(json.dumps(out, ensure_ascii=False))`;
    const r = await py(code, { ...noCli, SHORTS_LLM: be }, (l, p) => {
      if (l.trim() === '@@PBCUT_NEED_LOCAL_LLM') (marks++, p.stdin.write(url + '\n'));
    });
    const j = lastJson(r.out);
    const warn = r.out.split('\n').find((l) => l.startsWith('⚠')) || '';
    ok(`대체(${be} 없음): 내 컴퓨터 AI 를 부탁하고 그 답을 씀`, marks === 2 && j?.backend === 'local' && /"from": "local"/.test(j?.text || ''), `요청 ${marks}회 · ${warn.slice(0, 90)}`);
    ok(`대체(${be} 없음): 편집표 단계는 내 컴퓨터 AI 방식(localplan)으로 다시`, j?.plan === 'switched', j?.plan);
  }
  ok('대체: 가짜 내 컴퓨터 AI 서버가 실제로 불림', hits >= 3, `${hits}회`);
  // 주소를 못 받으면(내 컴퓨터 AI 도 못 켬) → 한국어 오류
  {
    const r = await py(`from shorts import plan as P\nP.call_llm('x', ${JSON.stringify(job)})`, { ...noCli, SHORTS_LLM: 'codex' }, (l, p) => l.trim() === '@@PBCUT_NEED_LOCAL_LLM' && p.stdin.write('\n'));
    ok('대체 실패(주소 없음): 한국어 오류로 멈춤', r.code !== 0 && /설치되어 있지 않습니다/.test(r.err), r.err.trim().split('\n').pop().slice(0, 120));
  }
  // 터미널 실행(SHORTS_FALLBACK_LOCAL 없음)은 예전처럼 오류 — 표준 입력을 기다리지 않는다
  {
    const r = await py(`from shorts import plan as P\nP.call_llm('x', ${JSON.stringify(job)})`, { PATH: dirname(PY), SHORTS_LLM: 'grok' });
    ok('터미널 실행: 대체 없이 오류(멈춰 기다리지 않음)', r.code !== 0 && !r.out.includes('@@PBCUT') && /Grok/.test(r.err), r.err.trim().split('\n').pop().slice(0, 120));
  }
  srv.close();
  // 오류 글 분류
  {
    const r = await py(
      `import json\nfrom shorts import aicli as A\nprint(json.dumps([A.reason("ChatGPT","You've hit your usage limit. Try again later."), A.reason("Claude","Not logged in · Please run /login"), A.reason("Grok","You are not authenticated."), A.reason("Grok","HTTP 429 Too Many Requests"), A.reason("Gemini","authentication failed or timed out"), A.reason("Gemini","RESOURCE_EXHAUSTED: quota")], ensure_ascii=False))`,
      {},
    );
    const j = lastJson(r.out) || [];
    ok('오류 분류: 한도·로그인을 쉬운 한국어로', /한도/.test(j[0]) && /로그인/.test(j[1]) && /로그인/.test(j[2]) && /한도/.test(j[3]) && /로그인/.test(j[4]) && /한도/.test(j[5]), j.join(' | '));
  }

  // ---- E2E: 앱 「숏츠 자동 완성」 경로, 고른 AI(ChatGPT)가 도중에 못 쓰게 됨 → 내 컴퓨터 AI 로 이어서 ----
  if (process.env.E2E === '1') {
    const VENV = process.env.FITNESS_VENV || dirname(dirname(PY));
    const ud = join(tmp, 'ud4');
    const fe = join(ud, 'fitness-engine');
    mkdirSync(join(ud, 'models', 'llm'), { recursive: true });
    cpSync(VENV, join(fe, 'venv'), { recursive: true, verbatimSymlinks: true });
    const hash = createHash('sha1').update(readFileSync(join(ENGINE, 'requirements-fitness.txt'))).digest('hex').slice(0, 12);
    writeFileSync(join(fe, `env-${hash}.ok`), 'seed');
    const wm = whisperModel();
    if (wm) cpSync(wm, join(ud, 'models', 'ggml-large-v3-turbo-q8_0.bin'));
    for (const p of [join(appData, 'models', 'pose_landmarker_full.task'), join(HOME, 'models', 'mediapipe', 'pose_landmarker_full.task')]) if (existsSync(p)) (cpSync(p, join(ud, 'models', 'pose_landmarker_full.task')), 0);
    for (const d of [appData, join(HOME, 'Library/Application Support/Electron')]) {
      const q = join(d, 'models', 'llm', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf');
      if (existsSync(q) && !existsSync(join(ud, 'models', 'llm', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'))) cpSync(q, join(ud, 'models', 'llm', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'));
    }
    const jobs = join(tmp, '작업');
    writeFileSync(join(ud, 'fitness-engine.json'), JSON.stringify({ engine: 'bundled', ai: 'codex', jobsDir: jobs, outDir: join(tmp, '결과') }));
    const { app, S } = await launch(ud, { SHORTS_AI_TIMEOUT: '1' });
    const VIDEO = process.env.FITNESS_VIDEO || join(root, 'test-media', 'fitness', 'ci_fitness.mp4');
    const t0 = Date.now();
    const msgs = new Set();
    const poll = setInterval(async () => {
      try {
        for (const m of await S(() => Object.values(window.__hanra.useEditor.getState().jobs).map((x) => x.msg))) if (!msgs.has(m)) (msgs.add(m), console.log(`    [${((Date.now() - t0) / 1000).toFixed(0)}s] ${m.slice(0, 110)}`));
      } catch {}
    }, 2000);
    let res = null;
    let err = '';
    try {
      res = await S((v) => {
        window.__hanra.useEditor.getState().setJob('t-e2e', { label: 'e2e', msg: '시작', ratio: 0 });
        return window.api.shortsMake('t-e2e', v, {});
      }, VIDEO);
    } catch (e) {
      err = String(e);
    }
    clearInterval(poll);
    const r = res?.[0];
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    ok('E2E: ChatGPT 가 도중에 실패해도 편집표 완성(내 컴퓨터 AI 로 이어서)', r && existsSync(r.pbedit), `${sec}초 ${err.slice(0, 200)}`);
    ok('E2E: 결과 알림에 「내 컴퓨터 AI 로 바꿔서」', !!r?.warnings.some((w) => w.includes('내 컴퓨터 AI 로 바꿔서')), (r?.warnings || []).join(' / ').slice(0, 200));
    ok('E2E: 진행 표시에 바꾸는 중 안내', [...msgs].some((m) => m.includes('내 컴퓨터 AI 로 바꾸는 중')));
    await app.close();
  }
}

rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
const n = results.filter(Boolean).length;
console.log(`\n${n}/${results.length} checks passed`);
process.exit(n === results.length ? 0 : 1);
