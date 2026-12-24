// 윈도우: 진짜 PBCUT 프로세스를 강제로 끄고 바로 다시 켰을 때 켜지는지, 끈 뒤 남는 프로세스가 있는지 잰다
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { launchOpts } from './lib/env.mjs';
const data = mkdtempSync(join(tmpdir(), 'pbcut-lock-'));
const env = { ...process.env, PBCUT_NO_UPDATE_CHECK: '1', PBCUT_ASK: '1', PBCUT_LOCK: '1' };
const ps = () => (spawnSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='PBCUT.exe' or Name='cmd.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $(if ($_.CommandLine -match '--type=([a-z-]+)') {$matches[1]} else {'main'})\" }"], { encoding: 'utf8' }).stdout || '').trim().split(/\r?\n/).filter((l) => /PBCUT/.test(l));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const go = async () => { const o = launchOpts(); const a = await electron.launch({ ...o, args: [...o.args, `--user-data-dir=${data}`], env }); const w = await a.firstWindow(); await w.waitForSelector('.app .timeline', { timeout: 60000 }); return a; };
let app = await go();
const real = await app.evaluate(() => process.pid);
console.log('playwright pid', app.process().pid, '실제 pid', real, ps());
app.process().kill('SIGKILL'); await sleep(1500);
console.log('playwright pid 만 끈 뒤 남은 것', ps());
const t0 = Date.now();
spawnSync('taskkill', ['/F', '/PID', String(real)]);
const exe = launchOpts().executablePath;
const p = spawn(exe, [`--user-data-dir=${data}`], { env, stdio: 'ignore' }); let code = null; p.once('exit', (c) => (code = c));
await sleep(6000);
console.log(code === null ? 'PASS' : 'FAIL', `진짜 프로세스를 강제로 끄고 곧바로 다시 켜기 → ${code === null ? '켜져 있음' : '꺼짐 ' + code} (${Date.now() - t0}ms)`, ps());
// 두 번째 실행은 바로 끝나야 한다
const t1 = Date.now(); const r = spawnSync(exe, [`--user-data-dir=${data}`], { env, timeout: 20000 });
console.log(r.status === 0 && Date.now() - t1 < 5000 ? 'PASS' : 'FAIL', `켜져 있을 때 또 켜면 바로 끝남 exit ${r.status} ${Date.now() - t1}ms`);
spawnSync('taskkill', ['/F', '/PID', String(p.pid)]); await sleep(500);
app = await go();
await app.evaluate(({ app }) => app.quit()).catch(() => {});
for (const ms of [200, 1000, 3000, 8000]) { await sleep(ms); const l = ps(); console.log(`정상 종료 뒤 +${ms}ms 남은 것`, l); if (!l.length) break; }
app = await go();
await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
for (const ms of [200, 1000, 3000, 8000]) { await sleep(ms); const l = ps(); console.log(`exit(0) 뒤 +${ms}ms 남은 것`, l); if (!l.length) break; }
let rm = 'ok'; for (let i = 0; i < 20; i++) { try { rmSync(data, { recursive: true, force: true }); rm = `ok ${i}`; break; } catch (e) { rm = e.code + ' ' + e.path; await sleep(1000); } }
console.log('폴더 지우기', rm);
process.exit(0);
