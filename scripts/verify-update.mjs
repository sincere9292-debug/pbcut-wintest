// 새 버전 알림 검사: 가짜 릴리스 서버(PBCUT_UPDATE_URL)로 「새 버전 있음/없음/올리는 중/서버 오류」를 만들고,
// 앱이 창을 띄우는지·받기 버튼이 이 컴퓨터용 설치 파일을 여는지·건너뛰기가 기억되는지 본다. 마지막으로 진짜 GitHub 도 조회.
//   node scripts/verify-update.mjs            (개발본: 메뉴 「업데이트 확인」 경로)
//   PBCUT_EXE=… node scripts/verify-update.mjs (설치본: 켤 때 자동 확인 경로까지)
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { launchOpts, EXE } from './lib/env.mjs';

let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));
const ASSET = process.platform === 'win32' ? 'PBCUT-win-x64.exe' : 'PBCUT-mac-arm64.dmg';

let reply = { status: 200, body: {} };
const srv = createServer((_q, r) => {
  r.writeHead(reply.status, { 'Content-Type': 'application/json' });
  r.end(JSON.stringify(reply.body));
}).listen(0);
const url = `http://127.0.0.1:${srv.address().port}/latest`;
const rel = (tag, assets = [ASSET]) => ({ status: 200, body: { tag_name: tag, body: '## PBCUT ' + tag + '\n\n**새 기능**\n- 자막 개선\n- 버그 수정', assets: assets.map((name) => ({ name })) } });

async function launch(extraEnv) {
  const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_UPDATE_URL: url, ...extraEnv } }));
  // 창·외부 열기를 가로채 기록(진짜 창을 띄우지 않음). 응답 버튼은 globalThis.__ans 로 정한다
  await app.evaluate(({ dialog, shell }) => {
    globalThis.__boxes = [];
    globalThis.__opened = [];
    globalThis.__ans = 1;
    dialog.showMessageBox = async (...a) => {
      const o = a.length > 1 ? a[1] : a[0];
      globalThis.__boxes.push({ message: o.message, detail: o.detail, buttons: o.buttons });
      return { response: globalThis.__ans, checkboxChecked: false };
    };
    shell.openExternal = async (u) => void globalThis.__opened.push(u);
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.app');
  return { app, win };
}
const state = (app) => app.evaluate(() => ({ boxes: globalThis.__boxes, opened: globalThis.__opened }));
const clickCheck = (app) => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === '도움말').submenu.items.find((i) => i.label.startsWith('업데이트 확인')).click());
const settle = (ms = 1500) => new Promise((r) => setTimeout(r, ms));

const { app, win } = await launch();
const cur = await app.evaluate(({ app }) => app.getVersion());
console.log('현재 버전', cur);

// 1) 조회 결과(창 없이)
reply = rel('v99.0.0');
let info = await win.evaluate(() => window.api.latest());
ok(info.newer === true && info.latest === '99.0.0', `더 새 버전 → newer (${JSON.stringify(info).slice(0, 80)})`);
reply = rel('v0.0.1');
info = await win.evaluate(() => window.api.latest());
ok(info.newer === false, '더 옛 버전 → 알리지 않음');
reply = rel('v' + cur);
info = await win.evaluate(() => window.api.latest());
ok(info.newer === false, '같은 버전 → 알리지 않음');
reply = rel('v99.0.0', ['other.zip']);
info = await win.evaluate(() => window.api.latest());
ok(info.newer === false, '이 컴퓨터용 파일이 아직 없는 릴리스(올리는 중) → 알리지 않음');
reply = { status: 500, body: {} };
info = await win.evaluate(() => window.api.latest());
ok(info.newer === false && !!info.error, '서버 오류 → 조용히 실패');
// 문자 비교면 '0.7.10' < '0.7.9' 로 틀린다 → 숫자 비교 확인(현재 0.7.x, x<10 일 때만 의미)
if (/^0\.7\.\d$/.test(cur)) {
  reply = rel('v0.7.10');
  info = await win.evaluate(() => window.api.latest());
  ok(info.newer === true, `0.7.10 은 ${cur} 보다 새것(숫자 비교)`);
}

// 2) 메뉴 「업데이트 확인」: 새 버전 → 창 → 받기 → 이 컴퓨터용 설치 파일
reply = rel('v99.0.0');
await app.evaluate(() => (globalThis.__ans = 0));
await clickCheck(app);
await settle();
let s = await state(app);
const box = s.boxes.at(-1);
ok(box && /99\.0\.0/.test(box.message) && box.buttons?.[0] === '받기', `새 버전 창이 뜸: 「${box?.message}」 [${box?.buttons}]`);
ok(box && /자막 개선/.test(box.detail) && !/\*\*|##/.test(box.detail), '창에 변경 내용이 기호 없이 보임');
ok(s.opened.at(-1)?.endsWith('/releases/latest/download/' + ASSET), `받기 → ${s.opened.at(-1)}`);

// 3) 최신일 때 메뉴로 확인하면 「최신 버전입니다」
reply = rel('v' + cur);
await clickCheck(app);
await settle();
s = await state(app);
ok(/최신 버전/.test(s.boxes.at(-1)?.message), `최신이면 「${s.boxes.at(-1)?.message}」`);

// 4) 진짜 GitHub 최신 릴리스 조회
await app.close();
const real = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_UPDATE_URL: '', PBCUT_NO_UPDATE_CHECK: '1' } }));
const rw = await real.firstWindow();
await rw.waitForSelector('.app');
const live = await rw.evaluate(() => window.api.latest());
console.log('GitHub 최신:', JSON.stringify({ latest: live.latest, newer: live.newer, error: live.error }));
ok(!!live.latest && !live.error, `GitHub 최신 릴리스를 읽음(${live.latest})`);
await real.close();

// 5) 설치본: 켤 때 자동 확인 → 건너뛰기 → 다시 켜도 같은 버전은 안 물어봄
if (EXE) {
  reply = rel('v98.0.0');
  let r1 = await launch();
  await r1.app.evaluate(() => (globalThis.__ans = 2));
  await settle(7000);
  s = await state(r1.app);
  ok(s.boxes.some((x) => /98\.0\.0/.test(x.message)), '설치본: 켜고 몇 초 뒤 새 버전 창이 저절로 뜸');
  await r1.app.close();
  r1 = await launch();
  await settle(7000);
  s = await state(r1.app);
  ok(!s.boxes.some((x) => /98\.0\.0/.test(x.message)), '건너뛴 버전은 다음에 켤 때 다시 묻지 않음');
  const ud = await r1.app.evaluate(({ app }) => app.getPath('userData'));
  rmSync(join(ud, 'update-skip.json'), { force: true });
  await r1.app.close();
}
srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
