import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { sha256OfFile } from '../memory-audit/evidence_provenance.mjs';

const root = join(import.meta.dirname, '../..');
const input = process.argv[2];
if (process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--check-only')) {
  throw Error('Usage: node tools/android-beta/check-phone.mjs <candidate.json> [--check-only]');
}
if (!input || input.startsWith('--'))
  throw Error('Provide the candidate.json produced by unpack-ci.mjs.');
const { packageId, sha256, head, branch, version, zipHash } = JSON.parse(readFileSync(input, 'utf8'));
const candidate = { packageId, sha256, head, branch, version, zipHash };
const pkg = 'com.pikemethods.training.qa';
if (candidate.packageId !== pkg || !/^[a-f0-9]{64}$/.test(candidate.sha256)) {
  throw Error('Expected a QA package and an APK SHA-256.');
}
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 60000 }).trim();
const run = (script, ...args) =>
  execFileSync(process.execPath, [join(root, 'tools/memory-audit', script + '.mjs'), ...args], {
    stdio: 'inherit',
  });
function verifyDevice() {
  const devices = adb('devices').split(/\r?\n/).slice(1).filter(Boolean);
  if (devices.length !== 1 || !devices[0].endsWith('\tdevice'))
    throw Error('Connect exactly one authorized physical phone with USB debugging enabled.');
  process.env.ANDROID_SERIAL = devices[0].split('\t')[0];
  if (['ro.kernel.qemu', 'ro.boot.qemu'].some((key) => adb('shell', 'getprop', key) === '1'))
    throw Error('A physical device is required.');
  const apk = adb('shell', 'pm', 'path', pkg).match(
    /^package:(\/[a-zA-Z0-9_.=+~\/-]+\/base\.apk)$/,
  )?.[1];
  if (!apk) throw Error('Install the single QA APK before testing.');
  const hash = adb('shell', 'sha256sum', apk).split(/\s/)[0];
  if (hash !== candidate.sha256)
    throw Error(
      'Installed APK differs from the verified candidate. Check the build before continuing.',
    );
  const pid = adb('shell', 'pidof', pkg);
  if (!/^\d+$/.test(pid)) throw Error('Open pikeMethods QA and keep it running.');
  return pid;
}
async function capture() {
  const pid = verifyDevice();
  console.log('Installed APK matches the candidate.');
  if (process.argv.includes('--check-only')) return;
  const dir = mkdtempSync(join(homedir(), 'pikeMethods-QA-'));
  process.env.AK_MEM_EVIDENCE_DIR = dir;
  process.env.AK_MEM_EVIDENCE_SESSION = join(dir, 'session.json');
  const log = join(dir, 'capture.txt');
  writeFileSync(log, '', { flag: 'wx', mode: 0o600 });
  process.env.AK_LOGCAT_FILE = log;
  const manifest = join(dir, 'EVIDENCE_MANIFEST.json');
  process.env.AK_MEM_EVIDENCE_MANIFEST = manifest;
  run('meminfo_harness', 'start');
  // Include the wrapper initialization marker from app startup, even if it predates sampling.
  const logger = spawn('adb', ['logcat', '-v', 'epoch', '--pid=' + pid], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(logger, 'spawn');
  const closed = once(logger, 'close');
  const lines = createInterface({ input: logger.stdout });
  let watch;
  const abort = () => {
    watch?.kill();
    logger.kill();
    process.exitCode = 1;
  };
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  lines.on('line', (line) => {
    if (line.includes('[embedder-lifecycle]')) appendFileSync(log, line + '\n', { mode: 0o600 });
  });
  try {
    console.log(
      'After five samples, submit a fictional report in Something feels off. Keep the app open for 90 seconds.',
    );
    watch = spawn(
      process.execPath,
      [
        join(root, 'tools/memory-audit/meminfo_harness.mjs'),
        'watch',
        '--interval-ms',
        '250',
        '--duration-s',
        '90',
      ],
      { stdio: 'inherit' },
    );
    logger.once('close', () => {
      if (watch.exitCode === null) watch.kill();
    });
    const [code] = await once(watch, 'close');
    if (code !== 0 || logger.exitCode !== null || logger.signalCode !== null)
      throw Error('Incomplete sampling or log capture. Repeat the run.');
  } finally {
    logger.kill();
    await closed;
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
  if (verifyDevice() !== pid) throw Error('App restarted. Repeat the run.');
  run('meminfo_harness', 'finish');
  const files = readdirSync(dir)
    .sort()
    .map((path) => ({ path, sha256: sha256OfFile(join(dir, path)) }));
  writeFileSync(manifest, JSON.stringify({ candidate, files }, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(manifest + '.sha256', sha256OfFile(manifest) + '  EVIDENCE_MANIFEST.json\n', {
    flag: 'wx',
  });
  console.log('Private evidence folder:', dir);
  run('audit');
}
capture().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
