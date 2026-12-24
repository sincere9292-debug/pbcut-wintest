// 윈도우 자동 업데이트 실기 검사(설치본). 공개 저장소는 건드리지 않는다:
//   설치된 옛 버전 A(C:\PBCUT) 를 켜고, 이 PC 의 작은 웹 서버가 새 버전 B(latest.yml·exe·blockmap)를 내준다(PBCUT_UPDATE_FEED).
//   0) 서버에 latest.yml 이 없으면 → 예전 「받기」 알림으로 물러나는가
//   1) A 가 B 를 뒤에서 받아 「새 버전 B 준비됨」 창 → 「나중에」 → PBCUT 을 끄면 조용히 설치되어 B 가 되는가
//   2) A 를 다시 깔고, 저장 안 한 작업이 있는 상태에서 「지금 다시 시작해 설치」 → 「저장하고 다시 시작」 → 저장되고, B 로 설치·자동 재실행되는가
//   3) 「이 버전 건너뛰기」 → 끌 때 설치 안 함·다시 켜도 안 받음·메뉴 「업데이트 확인」이면 다시 받음
//   PBCUT_EXE=C:\PBCUT\PBCUT.exe PBCUT_TAG=<A 릴리스> [PBCUT_FEED_TAG=<B 릴리스>] node scripts/verify-autoupd.mjs
// 맥(개발본)에서는 화면 쪽 연결(window.__pbcutUpdate)·맥은 자동 업데이트를 안 쓰는지·만든 latest.yml/app-update.yml 짝만 본다:
//   node scripts/verify-autoupd.mjs
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { launchOpts, EXE, root } from './lib/env.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, step = 1000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
};
const win32 = process.platform === 'win32';

// ─── 맥/개발본: 화면 연결 + 만든 파일 짝 ───
if (!win32 || !EXE) {
  const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
  const w = await app.firstWindow();
  await w.waitForSelector('.app');
  ok(await w.evaluate(() => typeof window.__pbcutUpdate?.dirty === 'function' && typeof window.__pbcutUpdate?.save === 'function'), '화면이 저장 여부·저장 함수를 내준다(window.__pbcutUpdate)');
  ok((await w.evaluate(() => window.__pbcutUpdate.dirty())) === false, '새 프로젝트 → 저장 안 한 작업 없음');
  await w.evaluate(() => window.__hanra.useEditor.setState({ dirty: true }));
  ok((await w.evaluate(() => window.__pbcutUpdate.dirty())) === true, '고치면 → 저장 안 한 작업 있음');
  // 저장: 저장 창을 가로채 임시 경로로
  const dest = join(tmpdir(), `pbcut-autoupd-${Date.now()}.hcut`);
  await app.evaluate(({ dialog }, d) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: d })), dest);
  ok((await w.evaluate(() => window.__pbcutUpdate.save())) === true && existsSync(dest), `저장하고 → true, 파일 생김`);
  await w.evaluate(() => window.__hanra.useEditor.setState({ dirty: true }));
  await w.evaluate(() => window.__hanra.useEditor.setState({ projectPath: null }));
  await app.evaluate(({ dialog }) => (dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' })));
  ok((await w.evaluate(() => window.__pbcutUpdate.save())) === false, '저장 창에서 취소 → false(설치 미룸)');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((b) => b.destroy()));
  await app.close().catch(() => {});
  rmSync(dest, { force: true });
  // dist:win 으로 만든 파일이 있으면 짝 확인
  const rel = join(root, 'release');
  if (existsSync(join(rel, 'latest.yml'))) {
    const y = readFileSync(join(rel, 'latest.yml'), 'utf8');
    const v = y.match(/^version: (.+)$/m)?.[1];
    const exe = `PBCUT-${v}-win-x64.exe`;
    ok(new RegExp(`url: ${exe.replace(/\./g, '\\.')}$`, 'm').test(y) && new RegExp(`^path: ${exe.replace(/\./g, '\\.')}$`, 'm').test(y), `latest.yml 의 파일 이름 = ${exe}`);
    ok(existsSync(join(rel, exe)) && existsSync(join(rel, exe + '.blockmap')), 'exe·blockmap 이 있음');
    const sha = y.match(/^sha512: (.+)$/m)?.[1];
    const real = existsSync(join(rel, exe)) ? execFileSync('openssl', ['dgst', '-sha512', '-binary', join(rel, exe)]).toString('base64') : '';
    ok(sha && sha === real, 'latest.yml sha512 = exe 실제 값');
    const au = join(rel, 'win-unpacked/resources/app-update.yml');
    const a = existsSync(au) ? readFileSync(au, 'utf8') : '';
    ok(/provider: github/.test(a) && /repo: pbcut/.test(a) && /owner: sincere9292-debug/.test(a), '설치본 app-update.yml → GitHub sincere9292-debug/pbcut');
    ok(a && !/publisherName/.test(a), 'app-update.yml 에 publisherName 없음 → 서명 검사 건너뜀(서명 없는 설치본도 업데이트)');
  } else console.log('(release/latest.yml 없음 — npm run dist:win 뒤에 다시 돌리면 짝도 본다)');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

// ─── 윈도우 설치본 ───
const INST = join(process.env.PBCUT_EXE, '..');
const work = join(root, 'autoupd');
const feedDir = join(work, 'feed');
const aDir = join(work, 'a');
rmSync(work, { recursive: true, force: true });
mkdirSync(feedDir, { recursive: true });
mkdirSync(join(work, 'empty'), { recursive: true });
const FEED_TAG = process.env.PBCUT_FEED_TAG || 'autoupd-b';
const repo = process.env.GITHUB_REPOSITORY || 'sincere9292-debug/pbcut-wintest';
execFileSync('gh', ['release', 'download', FEED_TAG, '--repo', repo, '-D', feedDir], { stdio: 'inherit' });
execFileSync('gh', ['release', 'download', process.env.PBCUT_TAG, '--repo', repo, '-p', '*.exe', '-D', aDir], { stdio: 'inherit' });
const yml = readFileSync(join(feedDir, 'latest.yml'), 'utf8');
const B = yml.match(/^version: (.+)$/m)[1].trim();
console.log('feed', readdirSync(feedDir), 'B =', B);
const aExe = join(aDir, readdirSync(aDir).find((f) => f.endsWith('.exe')));

// 작은 웹 서버: /feed/ = B, /empty/ = 아무것도 없음, /api = 알림용 가짜 GitHub API. 무엇을 받아 갔는지 기록
const hits = [];
const srv = createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  hits.push(`${q.method} ${u}${q.headers.range ? ' ' + q.headers.range : ''}`);
  if (u === '/api') {
    r.writeHead(200, { 'Content-Type': 'application/json' });
    return r.end(JSON.stringify({ tag_name: 'v99.0.0', body: '알림 경로', assets: [{ name: 'PBCUT-win-x64.exe' }] }));
  }
  const m = u.match(/^\/feed\/(.+)$/);
  const f = m && join(feedDir, m[1]);
  if (!f || !existsSync(f)) return r.writeHead(404).end();
  const size = statSync(f).size;
  const rg = q.headers.range?.match(/bytes=(\d+)-(\d*)/);
  if (rg) {
    const s = +rg[1], e = rg[2] ? +rg[2] : size - 1;
    r.writeHead(206, { 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' });
    return createReadStream(f, { start: s, end: e }).pipe(r);
  }
  r.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes' });
  createReadStream(f).pipe(r);
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const fileVer = () => {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${process.env.PBCUT_EXE}').VersionInfo.ProductVersion`], { encoding: 'utf8' });
  return (r.stdout || '').trim();
};
const running = (name) => (spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/NH'], { encoding: 'utf8' }).stdout || '').toLowerCase().includes(name.toLowerCase());
const anyInstaller = () => (spawnSync('tasklist', ['/NH'], { encoding: 'utf8' }).stdout || '').split(/\r?\n/).some((l) => /^PBCUT-[\d.]+-win-x64\.exe/i.test(l) || /^Un_A\.exe|^Au_\.exe/i.test(l));

/** 설치본을 켠다: 창은 가로채 기록하고 정해 둔 답을 누른다(answers: 메시지 정규식 → 버튼 번호) */
async function launch(feed, answers, extraEnv = {}) {
  const env = { ...process.env, PBCUT_UPDATE_FEED: feed, PBCUT_UPDATE_URL: `${base}/api` };
  delete env.PBCUT_NO_UPDATE_CHECK; // 켤 때 확인이 돌아야 한다
  Object.assign(env, extraEnv);
  Object.assign(env, { PBCUT_ASK: '1', PBCUT_LOCK: '1' }); // 직원 PC 와 같게: 닫기 확인·한 번만 켜기까지 켠 채로
  const app = await electron.launch(launchOpts({ env }));
  await app.evaluate(({ dialog }, ans) => {
    globalThis.__boxes = [];
    dialog.showMessageBox = async (...a) => {
      const o = a.length > 1 ? a[1] : a[0];
      globalThis.__boxes.push({ message: o.message, detail: o.detail, buttons: o.buttons });
      const hit = ans.find(([re]) => new RegExp(re).test(o.message));
      return { response: hit ? hit[1] : o.cancelId ?? 1, checkboxChecked: false };
    };
  }, answers);
  const win = await app.firstWindow();
  await win.waitForSelector('.app', { timeout: 120000 });
  return { app, win };
}
const boxes = (app) => app.evaluate(() => globalThis.__boxes).catch(() => []);
const quit = async (app) => {
  const closed = new Promise((r) => app.process().once('exit', (code) => r(code)));
  await app.evaluate(({ app }) => app.quit()).catch(() => {});
  return Promise.race([closed, sleep(30000).then(() => 'timeout')]);
};
const appVersion = async () => {
  const { app } = await launch(`${base}/empty/`, [], { PBCUT_NO_UPDATE_CHECK: '1' });
  const v = await app.evaluate(({ app }) => app.getVersion());
  await quit(app);
  return v;
};

const A = await appVersion();
console.log('설치된 버전 A =', A, '| 새 버전 B =', B);
ok(A !== B && A.split('.').map(Number)[2] < B.split('.').map(Number)[2], `A(${A}) 가 B(${B}) 보다 옛 버전`);

// 0) latest.yml 없는 서버 → 알림(받기)으로 물러남
{
  hits.length = 0;
  const { app } = await launch(`${base}/empty/`, []);
  const b = await until(async () => (await boxes(app)).find((x) => /나왔습니다|준비됨/.test(x.message)), 60000);
  ok(b && /99\.0\.0 이 나왔습니다/.test(b.message) && b.buttons?.[0] === '받기', `latest.yml 없음 → 예전 알림으로: 「${b?.message}」 [${b?.buttons}]`);
  ok(hits.some((h) => /\/empty\/latest\.yml/.test(h)), '자동 업데이트가 먼저 latest.yml 을 찾아봄');
  await quit(app);
  await sleep(3000);
  ok(fileVer().startsWith(A), `아무것도 받지 않았으니 그대로 ${A}`);
}

// 1) 받기 → 준비됨 → 나중에 → 끄면 설치
{
  hits.length = 0;
  const { app, win } = await launch(`${base}/feed/`, [['준비됨', 1], ['저장할까요', 1]]);
  const t0 = Date.now();
  const b = await until(async () => (await boxes(app)).find((x) => /준비됨/.test(x.message)), 300000, 2000);
  console.log(`  준비됨까지 ${((Date.now() - t0) / 1000).toFixed(0)}s`, hits.filter((h) => !/api/.test(h)).slice(0, 8));
  ok(b && b.message === `새 버전 ${B} 준비됨`, `준비됨 창: 「${b?.message}」`);
  ok(b && b.buttons?.join('|') === '지금 다시 시작해 설치|나중에 (끄면 자동 설치)|이 버전 건너뛰기', `버튼: [${b?.buttons}]`);
  ok(hits.some((h) => /latest\.yml/.test(h)) && hits.some((h) => new RegExp(`PBCUT-${B.replace(/\./g, '\\.')}-win-x64\\.exe`).test(h)), 'latest.yml 과 B 설치 파일을 받아 감');
  ok(!(await boxes(app)).some((x) => /나왔습니다/.test(x.message)), '알림(받기) 창은 안 뜸');
  // 저장 안 한 작업이 있는 채로 끈다 → 저장할지 묻고(저장 안 함) → 그래도 조용히 설치되어야 한다
  await win.evaluate(() => window.__hanra.useEditor.getState().addText('저장 안 한 글'));
  await sleep(800);
  let asked = [];
  const poll = setInterval(async () => { const x = await boxes(app); if (x.length) asked = x; }, 150);
  const code = await quit(app);
  clearInterval(poll);
  ok(code === 0, `PBCUT 끔(exit ${code}) · 물은 것 ${asked.map((x) => x.message).join(' / ')}`);
  const v = await until(async () => (fileVer().startsWith(B) && !anyInstaller() ? fileVer() : null), 300000, 3000);
  ok(!!v, `끈 뒤 조용히 설치 → 파일 버전 ${fileVer()}`);
  await sleep(3000);
  ok((await appVersion()) === B, `다시 켜면 ${B}`);
}

// 2) A 다시 깔기 → 저장 안 한 작업 + 지금 다시 시작 → 저장하고 설치·자동 재실행
{
  spawnSync(aExe, ['/S', `/D=${INST}`], { stdio: 'inherit' });
  await until(async () => (fileVer().startsWith(A) && !anyInstaller() ? 1 : null), 180000, 2000);
  ok(fileVer().startsWith(A), `A 로 되돌림(${fileVer()})`);
  const saved = join(work, '작업중.hcut');
  hits.length = 0;
  const { app, win } = await launch(`${base}/feed/`, [['준비됨', 0], ['저장하지 않은', 0]]);
  await app.evaluate(({ dialog }, d) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: d })), saved);
  await win.evaluate(() => window.__hanra.useEditor.setState({ dirty: true }));
  const exited = new Promise((r) => app.process().once('exit', (c) => r(c)));
  const code = await Promise.race([exited, sleep(300000).then(() => 'timeout')]);
  ok(code !== 'timeout', `「지금 다시 시작」 → PBCUT 이 스스로 꺼짐(exit ${code})`);
  ok(existsSync(saved) && readFileSync(saved, 'utf8').includes('"tracks"'), '끄기 전에 작업이 저장됨');
  const v = await until(async () => (fileVer().startsWith(B) && !anyInstaller() ? fileVer() : null), 300000, 3000);
  ok(!!v, `설치됨 → 파일 버전 ${fileVer()}`);
  const relaunched = await until(async () => running('PBCUT.exe'), 60000, 2000);
  ok(!!relaunched, '설치 뒤 새 버전이 저절로 켜짐');
  spawnSync('taskkill', ['/F', '/IM', 'PBCUT.exe', '/T']);
  await sleep(4000);
  ok((await appVersion()) === B, `다시 켜면 ${B}`);
}

// 3) 「이 버전 건너뛰기」 → 끌 때도 설치하지 않고, 다시 켜도 그 버전은 받지도·묻지도 않음. 메뉴 「업데이트 확인」으로는 다시 받을 수 있음
{
  spawnSync(aExe, ['/S', `/D=${INST}`], { stdio: 'inherit' });
  await until(async () => (fileVer().startsWith(A) && !anyInstaller() ? 1 : null), 180000, 2000);
  ok(fileVer().startsWith(A), `A 로 되돌림(${fileVer()})`);
  let { app } = await launch(`${base}/feed/`, [['준비됨', 2]]);
  const b = await until(async () => (await boxes(app)).find((x) => /준비됨/.test(x.message)), 300000, 2000);
  ok(!!b, '준비됨 창 → 「이 버전 건너뛰기」');
  await quit(app);
  await sleep(15000);
  ok(fileVer().startsWith(A) && !anyInstaller(), `건너뛰었으니 끌 때 설치 안 함(${fileVer()})`);
  hits.length = 0;
  ({ app } = await launch(`${base}/feed/`, [['준비됨', 1]]));
  await sleep(25000);
  ok(!(await boxes(app)).length && !hits.some((h) => /\.exe$/.test(h)), `다시 켜도 묻지 않고 받지도 않음 (${hits.join(', ')})`);
  // 메뉴에서 직접 확인하면 건너뛴 버전도 다시 받아 묻는다
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === '도움말').submenu.items.find((i) => i.label.startsWith('업데이트 확인')).click());
  const m = await until(async () => (await boxes(app)).find((x) => /준비됨/.test(x.message)), 300000, 2000);
  ok(!!m, `메뉴 「업데이트 확인」 → 건너뛴 버전도 다시 준비됨 창 (${(await boxes(app)).map((x) => x.message).join(' / ')})`);
  await quit(app);
  // 「나중에」로 닫았으니 끌 때 설치된다(메뉴 확인이 건너뛰기를 풀었음)
  const v = await until(async () => (fileVer().startsWith(B) && !anyInstaller() ? 1 : null), 300000, 3000);
  ok(!!v, `메뉴에서 받은 뒤 「나중에」 → 끌 때 설치(${fileVer()})`);
}

srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
