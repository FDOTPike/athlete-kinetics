/**
 * test_verify_qa_artifact.mjs — negative/fixture suite for the QA artifact
 * verifier (WO remediation B3, hardened at P2). Every controlled fixture must be
 * REJECTED (verifyQaArtifact throws QaRejectionError or returns ok:false) while
 * the REAL candidate APK is never mutated: fixtures live in a scratch dir.
 *
 * P2 additions:
 *   - per-invocation failure state (bad-then-good reentrancy);
 *   - real X.509 subject/issuer signing-class proof, not a certificate size range;
 *   - real-candidate mode fails CLOSED when SDK tools are missing;
 *   - exact fingerprint method/value validation;
 *   - staged/new path uniqueness, relativeness and SHA-256 shape;
 *   - a real SUBPROCESS run of the CLI from a path containing spaces, so the
 *     "documented CLI silently no-ops" regression cannot come back.
 *
 * Run: node tools/test_verify_qa_artifact.mjs [path-to-real-qa-apk]
 */
import { closeSync, copyFileSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ANDROID_DEBUG_CN,
  DEBUG_CLASS_DESCRIPTION,
  QaRejectionError,
  REMOVED_ANDROID_PERMISSIONS,
  SAFETY_READER_ASSET,
  SAFETY_READER_SHA256,
  SAFETY_READER_SIZE,
  classifySigningCertificate,
  discoverAndroidTools,
  extractSigningCertificate,
  isAndroidDebugClass,
  minElfLoadAlignment,
  parseDnString,
  parseX509SubjectIssuer,
  permissionsInBadging,
  readZipEntries,
  returnedPermissions,
  validateFingerprint,
  validateNewFiles,
  verifyProvenance,
  verifyQaArtifact,
} from './verify_qa_artifact.mjs';

const REAL_APK = process.argv[2];
const VERIFIER = fileURLToPath(new URL('./verify_qa_artifact.mjs', import.meta.url));
let fail = 0;
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`);
  if (!ok) fail += 1;
};

const FINGERPRINT_METHOD = 'sha256(git diff --full-index --binary HEAD)';

const VALID_MANIFEST = {
  schema: 'ak.candidate-manifest/1',
  label: 'NON_PRODUCTION_QA_DEBUG_SIGNED',
  branch: 'feat/custom-block-builder',
  head: 'a'.repeat(40),
  sourceDirty: true,
  trackedDiffFingerprint: { method: FINGERPRINT_METHOD, value: 'b'.repeat(64) },
  newFiles: [{ path: 'packages/inference/test/verify_lazy_lifecycle.mjs', sha256: 'c'.repeat(64) }],
  qaLifecycleTelemetry: true,
  model: {
    id: 'Xenova/all-MiniLM-L6-v2',
    revision: 'd'.repeat(40),
    assetPath: 'assets/minilm.onnx',
    sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
    sizeBytes: 22972370,
  },
  packageId: 'com.pikemethods.training.qa',
  versionCode: 1,
  versionName: '1.0.0-beta.1-QA',
  buildVariant: 'qa',
  builtAtUtc: '2026-08-22T00:00:00.000Z',
};

// --- tiny zip writer (STORE method) for synthetic fixtures ----------------------
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZip(entries, { signingBlock = null } = {}) {
  // entries: [{ name, data }]
  const local = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 8); // STORE
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(data.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    local.push(lfh, nameBuf, data);
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(data.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    central.push(cdh, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const block = signingBlock ?? Buffer.alloc(0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset + block.length, 16); // CD sits after the signing block
  return Buffer.concat([...local, block, centralBuf, eocd]);
}

// --- minimal DER encoders, for building genuine X.509 names ---------------------
const derLen = (n) => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag, content) => Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
const derOid = (hex) => tlv(0x06, Buffer.from(hex, 'hex'));
const derStr = (s) => tlv(0x13, Buffer.from(s, 'utf8')); // PrintableString
const OID = { CN: '550403', O: '55040a', C: '550406', OU: '55040b', L: '550407', ST: '550408' };
const derName = (pairs) => tlv(0x30, Buffer.concat(
  pairs.map(([k, v]) => tlv(0x31, tlv(0x30, Buffer.concat([derOid(OID[k]), derStr(v)])))),
));

/** A structurally real X.509 certificate carrying the given subject/issuer. */
function makeCert(subjectPairs, issuerPairs = subjectPairs) {
  const version = tlv(0xa0, tlv(0x02, Buffer.from([2])));
  const serial = tlv(0x02, Buffer.from([0x01, 0x23, 0x45]));
  const sigAlg = tlv(0x30, derOid('2a864886f70d01010b')); // sha256WithRSAEncryption
  const validity = tlv(0x30, Buffer.concat([
    tlv(0x17, Buffer.from('260101000000Z')), tlv(0x17, Buffer.from('360101000000Z')),
  ]));
  const spki = tlv(0x30, Buffer.concat([
    tlv(0x30, derOid('2a864886f70d010101')), tlv(0x03, Buffer.alloc(260, 0x11)),
  ]));
  const tbs = tlv(0x30, Buffer.concat([
    version, serial, sigAlg, derName(issuerPairs), validity, derName(subjectPairs), spki,
  ]));
  return tlv(0x30, Buffer.concat([tbs, sigAlg, tlv(0x03, Buffer.alloc(260, 0x22))]));
}

// The classic Studio/AGP debug DN...
const DEBUG_DN_PAIRS = [['C', 'US'], ['O', 'Android'], ['CN', 'Android Debug']];
// ...and the shape the CURRENT SDK's keytool actually generates, which the real
// QA candidate carries. Both must be accepted; neither may be widened into
// "any self-signed certificate".
const AGP_DEBUG_DN_PAIRS = [
  ['C', 'US'], ['ST', 'Unknown'], ['L', 'Unknown'],
  ['O', 'Unknown'], ['OU', 'Android'], ['CN', 'Android Debug'],
];
const RELEASE_DN_PAIRS = [['C', 'AU'], ['O', 'Acme Pty Ltd'], ['CN', 'Acme Release Key']];

/** A real APK Signing Block carrying a v2 scheme pair with `certDer`. */
function makeSigningBlock(certDer) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; };
  const digests = Buffer.alloc(24, 0x33);
  const certs = Buffer.concat([u32(certDer.length), certDer]);
  const attrs = Buffer.alloc(0);
  const signedData = Buffer.concat([
    u32(digests.length), digests, u32(certs.length), certs, u32(attrs.length), attrs,
  ]);
  const signatures = Buffer.alloc(64, 0x44);
  const publicKey = Buffer.alloc(160, 0x55);
  const signer = Buffer.concat([
    u32(signedData.length), signedData,
    u32(signatures.length), signatures,
    u32(publicKey.length), publicKey,
  ]);
  const signers = Buffer.concat([u32(signer.length), signer]);
  const payload = Buffer.concat([u32(signers.length), signers]);

  const idBuf = Buffer.alloc(4);
  idBuf.writeUInt32LE(0x7109871a, 0);
  const pairBody = Buffer.concat([idBuf, payload]);
  const pairLen = Buffer.alloc(8);
  pairLen.writeBigUInt64LE(BigInt(pairBody.length), 0);
  const pairs = Buffer.concat([pairLen, pairBody]);

  const magic = Buffer.from('APK Sig Block 42', 'ascii');
  const blockSize = pairs.length + 8 + magic.length; // trailing size + magic
  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeBigUInt64LE(BigInt(blockSize), 0);
  return Buffer.concat([sizeBuf, pairs, sizeBuf, magic]);
}

const MODEL_BYTES = Buffer.alloc(22972370, 0x51);
const BUNDLE_BYTES = Buffer.alloc(4096, 0x41);
// Real pinned Archivo bytes for fixtures: the verifier hashes the entry, so a
// fixture claiming to be valid must carry the genuine article. The altered
// fixture below flips one byte to prove the hash gate can fire.
const ARCHIVO_BYTES = readFileSync(new URL(
  '../apps/mobile/assets/fonts/Archivo/Archivo-VariableFont_wdth,wght.ttf',
  import.meta.url,
));
if (createHash('sha256').update(ARCHIVO_BYTES).digest('hex')
  !== 'bc878c6e9e36b848bfa2fb9174acdf812ea6df640fd167f2c95b42674729f6b5') {
  throw new Error('fixture Archivo source does not match the ratified pin');
}
const ARCHIVO_ALTERED = Buffer.from(ARCHIVO_BYTES);
ARCHIVO_ALTERED[ARCHIVO_ALTERED.length - 1] ^= 0xff;
const ELF_OK = (() => {
  // Minimal ELF64 with one PT_LOAD aligned 0x4000.
  const b = Buffer.alloc(0x100);
  b[0] = 0x7f; b[1] = 0x45; b[2] = 0x4c; b[3] = 0x46; // \x7fELF
  b[4] = 2; b[5] = 1; b[6] = 1;
  const PHOFF = 64;
  b.writeBigUint64LE(BigInt(PHOFF), 32); // e_phoff
  b.writeUInt16LE(56, 54); // e_phentsize
  b.writeUInt16LE(1, 56); // e_phnum
  b.writeUInt32LE(1, PHOFF); // p_type = PT_LOAD
  b.writeBigUint64LE(0x4000n, PHOFF + 48); // p_align
  return b;
})();
const ELF_BAD = (() => {
  const b = Buffer.from(ELF_OK);
  b.writeBigUInt64LE(0x1000n, 64 + 48); // 4 KB aligned
  return b;
})();

const fixtureEntries = (overrides = {},
  { includeBundle = true, includeModel = true, includeLibs = true, includeArchivo = true,
    archivoBytes = ARCHIVO_BYTES, includeSafetyReader = false, safetyReaderBytes = null,
    elf = ELF_OK, rawManifest = null } = {}) => {
  const manifest = { ...VALID_MANIFEST, ...overrides };
  const entries = [{
    name: 'assets/candidate_manifest.json',
    data: rawManifest ?? Buffer.from(JSON.stringify(manifest)),
  }];
  if (includeBundle) entries.push({ name: 'assets/index.android.bundle', data: BUNDLE_BYTES });
  if (includeModel) entries.push({ name: 'assets/minilm.onnx', data: MODEL_BYTES });
  if (includeSafetyReader) {
    entries.push({
      name: SAFETY_READER_ASSET,
      data: safetyReaderBytes ?? Buffer.alloc(SAFETY_READER_SIZE, 0x5a),
    });
  }
  if (includeArchivo) {
    entries.push({ name: 'assets/fonts/Archivo.ttf', data: archivoBytes });
  }
  if (includeLibs) {
    entries.push({ name: 'lib/arm64-v8a/libonnxruntime.so', data: elf });
    entries.push({ name: 'lib/arm64-v8a/libonnxruntimejsi.so', data: elf });
  }
  return entries;
};
const fixtureApk = (overrides, opts) => buildZip(fixtureEntries(overrides, opts));

const FIXTURE_OPTS = { fixtureMode: true };

/** Run the verifier and report how it ended: 'threw' | 'failed' | 'ok'. */
async function runVerify(path, opts = FIXTURE_OPTS) {
  try {
    const r = await verifyQaArtifact(path, opts);
    return { outcome: r.ok ? 'ok' : 'failed', result: r };
  } catch (e) {
    return { outcome: e instanceof QaRejectionError ? 'threw' : 'error', error: e };
  }
}

async function withScratch(fn) {
  const scratch = mkdtempSync(join(tmpdir(), 'qa-fixture-'));
  try { return await fn(scratch); } finally { rmSync(scratch, { recursive: true, force: true }); }
}

async function expectRejected(label, buffer, opts = FIXTURE_OPTS, diagnostic = null) {
  await withScratch(async (scratch) => {
    const p = join(scratch, 'fixture.apk');
    writeFileSync(p, buffer);
    const { outcome, error } = await runVerify(p, opts);
    const matches = diagnostic === null
      ? outcome === 'threw' || outcome === 'failed'
      : outcome === 'threw' && error.message.startsWith('manifest.safetyReader missing or disagrees with ratified pin: ')
        && error.message.includes(diagnostic);
    check(label, matches, error?.message ?? outcome);
  });
}

async function main() {
  const scratch = mkdtempSync(join(tmpdir(), 'qa-fixture-root-'));
  try {
    // =====================================================================
    console.log('[1] positive control and per-invocation failure state');

    const validPath = join(scratch, 'valid.apk');
    writeFileSync(validPath, fixtureApk());
    {
      const { outcome, result } = await runVerify(validPath);
      check('positive control: well-formed synthetic QA artifact accepted',
        outcome === 'ok', `${outcome}${result?.failures?.length ? ` (${result.failures.join('; ')})` : ''}`);
    }

    const badAlignPath = join(scratch, 'bad-align.apk');
    writeFileSync(badAlignPath, fixtureApk({}, { elf: ELF_BAD }));
    {
      // REGRESSION (P2.1): failure state used to be module-global, so any earlier
      // rejection permanently poisoned every later verification in the process.
      const bad = await runVerify(badAlignPath);
      check('bad artifact reports failure without throwing',
        bad.outcome === 'failed' && bad.result.failures.some((f) => f.includes('PT_LOAD')),
        bad.result?.failures?.join('; ').slice(0, 70) ?? bad.outcome);
      const good = await runVerify(validPath);
      check('REENTRANCY: a good artifact still passes AFTER a bad one in the same process',
        good.outcome === 'ok',
        good.result ? `failures: ${JSON.stringify(good.result.failures)}` : good.outcome);
      check('failure lists are independent between invocations',
        bad.result.failures.length > 0 && good.result.failures.length === 0);
    }
    {
      // A packaged native library that is not ELF (truncated or corrupt) beside a
      // valid one used to be skipped, so the artifact still verified.
      const garbage = buildZip([...fixtureEntries().filter((e) => !e.name.endsWith('libonnxruntimejsi.so')),
        { name: 'lib/arm64-v8a/libonnxruntimejsi.so', data: Buffer.from('not an elf shared object at all, just text padding....................') }]);
      const p = join(scratch, 'non-elf.apk');
      writeFileSync(p, garbage);
      const r = await runVerify(p);
      check('a packaged .so that is not ELF FAILS (never skipped)',
        r.outcome === 'failed' && r.result.failures.some((f) => f.includes('is an ELF shared object')),
        r.result?.failures?.join('; ').slice(0, 90) ?? r.outcome);
    }

    // =====================================================================
    console.log('\n[2] structural rejections');

    await expectRejected('missing JS bundle rejected', fixtureApk({}, { includeBundle: false }));
    await expectRejected('empty JS bundle rejected', buildZip([
      { name: 'assets/candidate_manifest.json', data: Buffer.from(JSON.stringify(VALID_MANIFEST)) },
      { name: 'assets/index.android.bundle', data: Buffer.alloc(0) },
      { name: 'assets/minilm.onnx', data: MODEL_BYTES },
      { name: 'lib/arm64-v8a/libonnxruntime.so', data: ELF_OK },
      { name: 'lib/arm64-v8a/libonnxruntimejsi.so', data: ELF_OK },
    ]));
    await expectRejected('malformed manifest JSON rejected',
      buildZip(fixtureEntries({}, { rawManifest: Buffer.from('{not json') })));
    await expectRejected('mismatched manifest label rejected', fixtureApk({ label: 'SOMETHING_ELSE' }));
    await expectRejected('missing model rejected', fixtureApk({}, { includeModel: false }));
    await expectRejected('missing ONNX base/JSI pairing rejected', fixtureApk({}, { includeLibs: false }));
    // R8 §2.5 rejection fixtures: absent and altered font files.
    await expectRejected('missing Archivo asset rejected', fixtureApk({}, { includeArchivo: false }));
    await expectRejected('ALTERED Archivo asset rejected (hash gate)',
      fixtureApk({}, { archivoBytes: ARCHIVO_ALTERED }));
    await expectRejected('4 KB-aligned ELF64 input rejected', fixtureApk({}, { elf: ELF_BAD }));
    await expectRejected('corrupt archive rejected',
      Buffer.concat([Buffer.alloc(64, 0), Buffer.from('PK'), Buffer.alloc(128)]));
    await expectRejected('wrong build variant identity rejected',
      fixtureApk({ buildVariant: 'debug', packageId: 'com.athletekinetics' }));
    await expectRejected('malformed HEAD rejected', fixtureApk({ head: 'not-a-sha' }));
    {
      const corrupt = Buffer.from(MODEL_BYTES);
      corrupt[1000] ^= 0xff;
      const entries = fixtureEntries({}, { includeModel: false });
      entries.push({ name: 'assets/minilm.onnx', data: corrupt.subarray(0, MODEL_BYTES.length - 1) });
      await expectRejected('wrong-size model rejected', buildZip(entries));
    }
    {
      // R8 Phase 4: same wrong-size fixture but with the manifest's declared
      // model.sizeBytes adjusted to MATCH the short bytes — the size check
      // must fail against the DECLARED size, not merely detect a mismatch
      // with the ratified constant baked into the verifier.
      const corrupt = Buffer.from(MODEL_BYTES);
      corrupt[1000] ^= 0xff;
      const entries = fixtureEntries(
        { model: { ...VALID_MANIFEST.model, sizeBytes: MODEL_BYTES.length - 1 } },
        { includeModel: false },
      );
      entries.push({ name: 'assets/minilm.onnx', data: corrupt.subarray(0, MODEL_BYTES.length - 1) });
      await expectRejected('wrong-size model rejected even when the manifest declares the short size',
        buildZip(entries));
    }
    // Stream 2 PR 2: bidirectional safety_reader.onnx packaging contract
    {
      // All 8 manifest.safetyReader fields, written as literals independent of
      // the verifier's constants so a drift on either side is caught.
      const VALID_READER_MANIFEST = {
        id: 'm10-r15-reader-seed3',
        policyId: 'r15/denial-floor',
        releaseTag: 'ml-reader-m10-r15-s3',
        releaseCommit: 'b6ceee70c7b7a9afd793968e8ca15ba17704b572',
        assetId: 775095775,
        assetPath: 'assets/safety_reader.onnx',
        sha256: 'a0fa76e40e10246a9caf9d1be463b72b34f03174c68b017d6673fe9f165cb5cf',
        sizeBytes: 22881187,
      };
      check(
        'verifier SAFETY_READER_ASSET / SIZE / SHA256 agree with the literal 8-field fixture',
        SAFETY_READER_ASSET === VALID_READER_MANIFEST.assetPath
          && SAFETY_READER_SIZE === VALID_READER_MANIFEST.sizeBytes
          && SAFETY_READER_SHA256 === VALID_READER_MANIFEST.sha256,
        `${SAFETY_READER_ASSET} ${SAFETY_READER_SIZE} ${SAFETY_READER_SHA256}`,
      );
      {
        // Drift guard: the verifier's self-contained 8-field pin must equal the
        // single source of truth in scripts/safety-reader-integrity.mjs.
        const integrity = await import('../scripts/safety-reader-integrity.mjs');
        const { SAFETY_READER_MANIFEST_PIN } = await import('./verify_qa_artifact.mjs');
        const fromSource = {
          id: integrity.SAFETY_READER_MODEL_ID,
          policyId: integrity.SAFETY_READER_POLICY_ID,
          releaseTag: integrity.PINNED_RELEASE_TAG,
          releaseCommit: integrity.PINNED_RELEASE_COMMIT,
          assetId: integrity.PINNED_ASSET_ID,
          assetPath: 'assets/safety_reader.onnx',
          sha256: integrity.KNOWN_SHA256[integrity.SAFETY_READER_ARTIFACT],
          sizeBytes: integrity.KNOWN_BYTES[integrity.SAFETY_READER_ARTIFACT],
        };
        check(
          'verifier SAFETY_READER_MANIFEST_PIN equals scripts/safety-reader-integrity.mjs (exact 8 keys, strict values)',
          SAFETY_READER_MANIFEST_PIN !== undefined
            && JSON.stringify(Object.keys(SAFETY_READER_MANIFEST_PIN))
              === JSON.stringify(Object.keys(fromSource))
            && Object.keys(fromSource).every((k) => SAFETY_READER_MANIFEST_PIN[k] === fromSource[k])
            && Object.keys(fromSource).every((k) => VALID_READER_MANIFEST[k] === fromSource[k]),
          JSON.stringify(SAFETY_READER_MANIFEST_PIN ?? null).slice(0, 120),
        );
      }
      // 0. Each of the 8 pinned fields tampered individually, a missing field,
      //    and an unexpected 9th field -> REJECTED (exact 8-key set).
      const READER_FIELD_TAMPERS = {
        id: 'm10-r15-reader-seed4',
        policyId: 'r15/denial-floor-x',
        releaseTag: 'ml-reader-m10-r15-s4',
        releaseCommit: 'c'.repeat(40),
        assetId: 775095776,
        assetPath: 'assets/safety_reader_x.onnx',
        sha256: 'f'.repeat(64),
        sizeBytes: 22881188,
      };
      check(
        'reader tamper table covers exactly the 8 pinned fields',
        JSON.stringify(Object.keys(READER_FIELD_TAMPERS).sort())
          === JSON.stringify(Object.keys(VALID_READER_MANIFEST).sort())
          && Object.keys(VALID_READER_MANIFEST).length === 8,
        Object.keys(READER_FIELD_TAMPERS).join(','),
      );
      for (const [field, bad] of Object.entries(READER_FIELD_TAMPERS)) {
        await expectRejected(
          `manifest.safetyReader with tampered ${field} rejected`,
          fixtureApk(
            { safetyReader: { ...VALID_READER_MANIFEST, [field]: bad } },
            { includeSafetyReader: true },
          ),
          { ...FIXTURE_OPTS, requireSafetyReader: true },
          `${field}=${JSON.stringify(bad)}`,
        );
      }
      for (const field of Object.keys(VALID_READER_MANIFEST)) {
        const { [field]: _omitted, ...missing } = VALID_READER_MANIFEST;
        await expectRejected(
          `manifest.safetyReader missing ${field} rejected`,
          fixtureApk({ safetyReader: missing }, { includeSafetyReader: true }),
          { ...FIXTURE_OPTS, requireSafetyReader: true },
          `missing key ${field}`,
        );
      }
      await expectRejected(
        'manifest.safetyReader with unexpected 9th field rejected',
        fixtureApk(
          { safetyReader: { ...VALID_READER_MANIFEST, tag: 'ml-reader-m10-r15-s3' } },
          { includeSafetyReader: true },
        ),
        { ...FIXTURE_OPTS, requireSafetyReader: true },
        'unexpected key tag',
      );
      await expectRejected(
        'manifest.safetyReader with stringified assetId rejected (type-exact)',
        fixtureApk(
          { safetyReader: { ...VALID_READER_MANIFEST, assetId: '775095775' } },
          { includeSafetyReader: true },
        ),
        { ...FIXTURE_OPTS, requireSafetyReader: true },
        'assetId="775095775"',
      );
      // 1. Undeclared safety_reader.onnx in APK without manifest.safetyReader -> REJECTED (AGENT_WORKFLOW §1.2)
      await expectRejected(
        'undeclared assets/safety_reader.onnx without manifest.safetyReader rejected',
        fixtureApk({}, { includeSafetyReader: true }),
      );
      // 2. Declared manifest.safetyReader when assets/safety_reader.onnx missing -> REJECTED
      await expectRejected(
        'declared manifest.safetyReader with missing assets/safety_reader.onnx rejected',
        fixtureApk({ safetyReader: VALID_READER_MANIFEST }, { includeSafetyReader: false }),
      );
      // 3. Explicit requireSafetyReader option rejects APK missing safetyReader
      await expectRejected(
        'requireSafetyReader: true rejects APK without safety_reader.onnx',
        fixtureApk(),
        { ...FIXTURE_OPTS, requireSafetyReader: true },
      );
      // 4. Declared manifest.safetyReader with wrong assetPath / sha256 / sizeBytes -> REJECTED
      await expectRejected(
        'manifest.safetyReader with wrong sha256 rejected',
        fixtureApk(
          { safetyReader: { ...VALID_READER_MANIFEST, sha256: '0'.repeat(64) } },
          { includeSafetyReader: true },
        ),
      );
      await expectRejected(
        'wrong-size safety_reader.onnx rejected even when manifest.safetyReader declares the short size',
        fixtureApk(
          { safetyReader: { ...VALID_READER_MANIFEST, sizeBytes: SAFETY_READER_SIZE - 1 } },
          { includeSafetyReader: true, safetyReaderBytes: Buffer.alloc(SAFETY_READER_SIZE - 1, 0x5a) },
        ),
      );
      // 5. Duplicate central-directory entry for assets/safety_reader.onnx -> REJECTED structurally
      {
        const dupEntries = [
          ...fixtureEntries(
            { safetyReader: VALID_READER_MANIFEST },
            { includeSafetyReader: false },
          ),
          { name: SAFETY_READER_ASSET, data: Buffer.from('corrupt-first-entry') },
          { name: SAFETY_READER_ASSET, data: Buffer.alloc(SAFETY_READER_SIZE, 0x5a) },
        ];
        const dupPath = join(scratch, 'dup-safety-reader.apk');
        writeFileSync(dupPath, buildZip(dupEntries));
        const dupRes = await runVerify(dupPath, { ...FIXTURE_OPTS, requireSafetyReader: true });
        check(
          'duplicate assets/safety_reader.onnx ZIP entries rejected structurally (no overwrite shadowing)',
          dupRes.outcome === 'threw'
            && dupRes.error instanceof QaRejectionError
            && /duplicate central directory entry: assets\/safety_reader\.onnx/.test(dupRes.error.message),
          dupRes.error?.message ?? dupRes.outcome,
        );
      }
      // 6. Isolated hash controls with REAL MiniLM + REAL Safety Reader bytes (`requireModelHash: true`):
      //    - Positive control: both real models pass `requireModelHash: true` with 0 failures.
      //    - Negative control: real MiniLM + 1-byte-flipped Safety Reader passes MiniLM hash and fails
      //      EXACTLY AND ONLY `'safety reader asset sha256 matches ratified pin'`.
      {
        const repoRootDir = dirname(dirname(VERIFIER));
        const realMinilmBytes = readFileSync(
          join(repoRootDir, 'packages', 'inference', 'assets', 'minilm', 'model_quantized.onnx'),
        );
        const realReaderBytes = readFileSync(
          join(repoRootDir, 'packages', 'inference', 'assets', 'safety-reader', 'reader_quantized.onnx'),
        );
        const buildRealHashFixture = (readerBuf) => {
          const base = fixtureEntries(
            { safetyReader: VALID_READER_MANIFEST },
            { includeModel: false, includeSafetyReader: false },
          );
          base.push({ name: 'assets/minilm.onnx', data: realMinilmBytes });
          base.push({ name: SAFETY_READER_ASSET, data: readerBuf });
          return buildZip(base);
        };

        const bothValidHashPath = join(scratch, 'both-real-hashes-valid.apk');
        writeFileSync(bothValidHashPath, buildRealHashFixture(realReaderBytes));
        const bothValidRes = await runVerify(bothValidHashPath, {
          ...FIXTURE_OPTS,
          requireModelHash: true,
          requireSafetyReader: true,
        });
        check(
          'both-assets-valid hash control passes requireModelHash: true with zero failures',
          bothValidRes.outcome === 'ok'
            && bothValidRes.result.failures.length === 0
            && bothValidRes.result.checks.some(
              (c) => c.label === 'model asset sha256 matches ratified pin' && c.ok === true,
            )
            && bothValidRes.result.checks.some(
              (c) => c.label === 'safety reader asset sha256 matches ratified pin' && c.ok === true,
            ),
          bothValidRes.result?.failures?.join('; ') ?? bothValidRes.outcome,
        );

        const flippedReader = Buffer.from(realReaderBytes);
        flippedReader[1024] ^= 0xff;
        const badReaderOnlyPath = join(scratch, 'bad-reader-hash-only.apk');
        writeFileSync(badReaderOnlyPath, buildRealHashFixture(flippedReader));
        const badReaderRes = await runVerify(badReaderOnlyPath, {
          ...FIXTURE_OPTS,
          requireModelHash: true,
          requireSafetyReader: true,
        });
        check(
          'corrupt safety_reader.onnx with valid minilm.onnx fails ONLY safety reader sha256 check',
          badReaderRes.outcome === 'failed'
            && badReaderRes.result.failures.length === 1
            && badReaderRes.result.failures[0] === 'safety reader asset sha256 matches ratified pin'
            && badReaderRes.result.checks.some(
              (c) => c.label === 'model asset sha256 matches ratified pin' && c.ok === true,
            ),
          JSON.stringify(badReaderRes.result?.failures ?? badReaderRes.outcome),
        );

        const hashDisabledRes = await runVerify(badReaderOnlyPath, {
          ...FIXTURE_OPTS,
          requireModelHash: false,
          requireSafetyReader: true,
        });
        check(
          'falsifier: disabling model hash checks allows the altered reader fixture to pass (proving reader hash check was decisive)',
          hashDisabledRes.outcome === 'ok' && hashDisabledRes.result.failures.length === 0,
          hashDisabledRes.outcome,
        );
      }
      // 7. Positive fixture control (fixtureMode bypasses synthetic byte hash, checks exact size + manifest pins)
      const readerValidPath = join(scratch, 'valid-with-reader.apk');
      writeFileSync(
        readerValidPath,
        fixtureApk({ safetyReader: VALID_READER_MANIFEST }, { includeSafetyReader: true }),
      );
      const readerOk = await runVerify(readerValidPath, { ...FIXTURE_OPTS, requireSafetyReader: true });
      check(
        'declared valid manifest.safetyReader + exact-size assets/safety_reader.onnx accepted in fixture mode',
        readerOk.outcome === 'ok',
        readerOk.result?.failures?.join('; ') ?? readerOk.outcome,
      );

      // Omitting the reader option exercises the real and fixture defaults.
      const apkWithoutReaderPath = join(scratch, 'real-mode-without-reader.apk');
      const entriesWithoutReader = fixtureEntries({}, { includeModel: false });
      entriesWithoutReader.push({
        name: 'assets/minilm.onnx',
        data: readFileSync(new URL('../packages/inference/assets/minilm/model_quantized.onnx', import.meta.url)),
      });
      writeFileSync(apkWithoutReaderPath, buildZip(entriesWithoutReader));
      // Supply binary badging for the synthetic APK. Never bypass the real-mode reader default.
      const badging = mock.method(childProcess, 'execFileSync', (path, args) => {
        if (path === process.execPath && args.join('|') === `dump|badging|${apkWithoutReaderPath}`) {
          return "package: name='com.pikemethods.training.qa'\n";
        }
        throw new Error(`unexpected Android SDK invocation: ${args.join(' ')}`);
      });
      syncBuiltinESMExports();
      try {
        const rejected = await runVerify(apkWithoutReaderPath, {
          fixtureMode: false,
          requireProvenance: false,
          env: { AAPT_PATH: process.execPath, APKSIGNER_PATH: process.execPath, ZIPALIGN_PATH: process.execPath },
        });
        check('real-candidate defaults reject missing manifest.safetyReader',
          badging.mock.callCount() === 1 && rejected.outcome === 'threw'
            && rejected.error.message.startsWith('manifest.safetyReader missing or disagrees with ratified pin: ')
            && rejected.error.message.includes('manifest.safetyReader is not an object'),
          rejected.error?.message ?? rejected.outcome);
      } finally {
        badging.mock.restore();
        syncBuiltinESMExports();
      }
      const noReaderFixture = await runVerify(apkWithoutReaderPath);
      check('fixture defaults accept an APK with neither reader declaration nor asset',
        noReaderFixture.outcome === 'ok', noReaderFixture.outcome);
    }
    check('ELF parser: 4 KB fixture reports min alignment 0x1000',
      minElfLoadAlignment(ELF_BAD) === 0x1000);
    check('ELF parser: 16 KB fixture reports min alignment 0x4000',
      minElfLoadAlignment(ELF_OK) === 0x4000);

    // F-20: the built manifest is what a phone installs. An APK from before the
    // removal lists five of these; each must be named, by either spelling.
    const badging = (...names) => names.map((name) => `uses-permission: name='${name}'`).join('\n');
    const allowed = ['android.permission.health.READ_SLEEP', 'android.permission.WAKE_LOCK'];
    check('removed permissions: an APK with only the allowed ones reports none',
      permissionsInBadging(badging(...allowed)).length === 2
        && returnedPermissions(permissionsInBadging(badging(...allowed))).length === 0);
    check('removed permissions: each one that comes back is named',
      REMOVED_ANDROID_PERMISSIONS.length === 6 && REMOVED_ANDROID_PERMISSIONS.every((name) =>
        JSON.stringify(returnedPermissions(permissionsInBadging(badging(...allowed, name)))) === JSON.stringify([name])));
    check('removed permissions: a uses-permission-sdk-23 entry counts too',
      returnedPermissions(permissionsInBadging("uses-permission-sdk-23: name='android.permission.READ_EXTERNAL_STORAGE'")).length === 1);

    // =====================================================================
    console.log('\n[3] P2.4 — fingerprint method and value are validated exactly');

    check('valid fingerprint accepted',
      validateFingerprint({ method: FINGERPRINT_METHOD, value: 'a'.repeat(64) }).ok);
    check('a DIFFERENT method is rejected (not just any string)',
      !validateFingerprint({ method: 'sha256(git diff HEAD)', value: 'a'.repeat(64) }).ok);
    check('a missing method is rejected', !validateFingerprint({ value: 'a'.repeat(64) }).ok);
    check('a short hex value is rejected',
      !validateFingerprint({ method: FINGERPRINT_METHOD, value: 'abc' }).ok);
    check('an uppercase hex value is rejected',
      !validateFingerprint({ method: FINGERPRINT_METHOD, value: 'A'.repeat(64) }).ok);
    check('a non-hex value is rejected',
      !validateFingerprint({ method: FINGERPRINT_METHOD, value: 'z'.repeat(64) }).ok);
    check('an absent fingerprint object is rejected', !validateFingerprint(undefined).ok);
    await expectRejected('APK whose manifest names the wrong fingerprint method is rejected',
      fixtureApk({ trackedDiffFingerprint: { method: 'sha256(git diff)', value: 'b'.repeat(64) } }));
    await expectRejected('APK whose fingerprint value is malformed is rejected',
      fixtureApk({ trackedDiffFingerprint: { method: FINGERPRINT_METHOD, value: 'nope' } }));

    // =====================================================================
    console.log('\n[4] P2.5 — staged/new paths unique, repository-relative, SHA-256-shaped');

    const okFiles = [{ path: 'a/b.mjs', sha256: 'a'.repeat(64) }, { path: 'c/d.mjs', sha256: 'b'.repeat(64) }];
    check('valid newFiles accepted', validateNewFiles(okFiles).ok);
    check('duplicate paths rejected',
      !validateNewFiles([okFiles[0], { ...okFiles[0] }]).ok);
    check('absolute POSIX path rejected',
      !validateNewFiles([{ path: '/etc/passwd', sha256: 'a'.repeat(64) }]).ok);
    check('absolute Windows path rejected',
      !validateNewFiles([{ path: 'C:/tmp/x.mjs', sha256: 'a'.repeat(64) }]).ok);
    check('backslash path rejected',
      !validateNewFiles([{ path: 'tools\\x.mjs', sha256: 'a'.repeat(64) }]).ok);
    check('parent-escaping path rejected',
      !validateNewFiles([{ path: '../outside.mjs', sha256: 'a'.repeat(64) }]).ok);
    check('malformed sha256 rejected',
      !validateNewFiles([{ path: 'ok.mjs', sha256: 'short' }]).ok);
    // R8 Phase 4: an EMPTY newFiles array is the legitimate clean-candidate
    // shape — provenance then rides on trackedDiffFingerprint/head/sourceDirty.
    check('empty newFiles accepted (clean candidate has no staged files)',
      validateNewFiles([]).ok && validateNewFiles([]).uniqueCount === 0);
    check('non-array newFiles rejected', !validateNewFiles(null).ok);
    await expectRejected('APK with duplicate staged paths is rejected',
      fixtureApk({ newFiles: [okFiles[0], { ...okFiles[0] }] }));
    await expectRejected('APK with an absolute staged path is rejected',
      fixtureApk({ newFiles: [{ path: '/abs/path.mjs', sha256: 'a'.repeat(64) }] }));

    // =====================================================================
    console.log('\n[5] P2.2 — signing class from real X.509 subject/issuer, not a size window');

    {
      const debugCert = makeCert(DEBUG_DN_PAIRS);
      const parsed = parseX509SubjectIssuer(debugCert);
      check('X.509 parser extracts the debug subject attributes',
        parsed.subject.CN === ANDROID_DEBUG_CN && parsed.subject.O === 'Android'
        && parsed.subject.C === 'US', parsed.subject.dn);
      check('X.509 parser extracts the issuer independently',
        parsed.issuer.CN === ANDROID_DEBUG_CN, parsed.issuer.dn);

      const debugApk = join(scratch, 'debug-signed.apk');
      writeFileSync(debugApk, buildZip(fixtureEntries(), { signingBlock: makeSigningBlock(debugCert) }));
      const extracted = extractSigningCertificate(debugApk);
      check('signing certificate is recovered from a real v2 signing block',
        extracted !== null && extracted.equals(debugCert), `${extracted?.length ?? 0} B`);
      const cls = classifySigningCertificate(debugApk);
      check('classic O=Android debug certificate is ACCEPTED as the debug class',
        cls.ok, `${cls.subject}`);
    }
    {
      // The DN the CURRENT SDK generates and the real QA candidate carries.
      const agpCert = makeCert(AGP_DEBUG_DN_PAIRS);
      const agpApk = join(scratch, 'agp-debug-signed.apk');
      writeFileSync(agpApk, buildZip(fixtureEntries(), { signingBlock: makeSigningBlock(agpCert) }));
      const cls = classifySigningCertificate(agpApk);
      check('current OU=Android/O=Unknown debug certificate is ACCEPTED as the debug class',
        cls.ok, `${cls.subject}`);
      const parsed = parseX509SubjectIssuer(agpCert);
      check('the OU/ST/L attributes of the current debug DN all parse',
        parsed.subject.OU === 'Android' && parsed.subject.O === 'Unknown'
        && parsed.subject.ST === 'Unknown' && parsed.subject.L === 'Unknown',
        parsed.subject.dn);
    }
    {
      // The predicate itself, exercised directly on both the DER path's shape
      // and apksigner's printed DN, so the two can never drift apart.
      check('predicate accepts the classic debug DN',
        isAndroidDebugClass({ CN: 'Android Debug', O: 'Android', C: 'US' }));
      check('predicate accepts the current debug DN',
        isAndroidDebugClass({ CN: 'Android Debug', OU: 'Android', O: 'Unknown', C: 'US' }));
      check('predicate rejects a wrong CN',
        !isAndroidDebugClass({ CN: 'Android Release', O: 'Android', C: 'US' }));
      check('predicate rejects a wrong country',
        !isAndroidDebugClass({ CN: 'Android Debug', O: 'Android', C: 'AU' }));
      check('predicate rejects a near-miss organisation',
        !isAndroidDebugClass({ CN: 'Android Debug', O: 'Androids', OU: 'Androidz', C: 'US' }));
      check('predicate rejects an empty/absent DN', !isAndroidDebugClass(null)
        && !isAndroidDebugClass({}));
      check('apksigner DN string parses into the same attribute shape',
        isAndroidDebugClass(parseDnString(
          'CN=Android Debug, OU=Android, O=Unknown, L=Unknown, ST=Unknown, C=US')),
        DEBUG_CLASS_DESCRIPTION);
      check('apksigner DN for a release key is rejected',
        !isAndroidDebugClass(parseDnString('CN=Acme Release Key, O=Acme Pty Ltd, C=AU')));
      check('a missing apksigner DN is rejected, never treated as absent-therefore-fine',
        !isAndroidDebugClass(parseDnString(null)) && !isAndroidDebugClass(parseDnString(undefined)));
    }
    {
      // A release-key certificate of the SAME byte length class the old check
      // accepted (512..2048 B) must now be rejected on subject/issuer.
      const releaseCert = makeCert(RELEASE_DN_PAIRS);
      const releaseApk = join(scratch, 'release-signed.apk');
      writeFileSync(releaseApk, buildZip(fixtureEntries(), { signingBlock: makeSigningBlock(releaseCert) }));
      const cls = classifySigningCertificate(releaseApk);
      check('a NON-debug certificate in the old accepted size range is REJECTED',
        !cls.ok && releaseCert.length > 512 && releaseCert.length < 2048,
        `${releaseCert.length} B, subject=${cls.subject}`);
      check('rejection names the signing-class mismatch',
        String(cls.reason).includes('Android Debug signing class'), String(cls.reason));
    }
    {
      // Correct DN but issued by someone else: not self-signed, not debug class.
      const crossCert = makeCert(DEBUG_DN_PAIRS, RELEASE_DN_PAIRS);
      const crossApk = join(scratch, 'cross-signed.apk');
      writeFileSync(crossApk, buildZip(fixtureEntries(), { signingBlock: makeSigningBlock(crossCert) }));
      const cls = classifySigningCertificate(crossApk);
      check('a debug-DN certificate signed by a DIFFERENT issuer is REJECTED',
        !cls.ok && cls.selfSigned === false, String(cls.reason));
    }
    {
      const unsigned = join(scratch, 'unsigned.apk');
      writeFileSync(unsigned, fixtureApk());
      const cls = classifySigningCertificate(unsigned);
      check('an unsigned APK yields no certificate and is rejected',
        !cls.ok && String(cls.reason).includes('no v2/v3 signing certificate'), String(cls.reason));
    }

    // =====================================================================
    console.log('\n[6] P2.3 — real-candidate mode fails CLOSED without SDK tools');

    {
      const r = await runVerify(validPath, { fixtureMode: false, env: {} });
      check('real-candidate verification with NO SDK tools is REJECTED, not passed',
        r.outcome === 'threw' && /requires .*apksigner|requires .*aapt|requires .*zipalign/.test(r.error.message),
        r.error?.message?.slice(0, 100) ?? r.outcome);
    }
    {
      const r = await runVerify(validPath, {
        fixtureMode: false,
        env: { AAPT_PATH: 'C:/nope/aapt.exe', APKSIGNER_PATH: 'C:/nope/apksigner.bat' },
      });
      check('non-existent explicit tool paths do not satisfy real-candidate mode',
        r.outcome === 'threw', r.error?.message?.slice(0, 100) ?? r.outcome);
    }
    {
      const d = discoverAndroidTools({ ANDROID_HOME: join(scratch, 'no-sdk-here') });
      check('discovery reports all three tools missing when the SDK is absent',
        d.missing.length === 3, d.missing.join(','));
      const live = discoverAndroidTools();
      check('discovery on this workstation reports its selection deterministically',
        typeof live.buildToolsDir === 'string' || live.missing.length === 3,
        live.buildToolsDir ?? `missing: ${live.missing.join(',')}`);
    }

    // =====================================================================
    console.log('\n[7] P2 — the documented CLI really runs from a path containing spaces');

    {
      // THE REGRESSION: on Windows, using `fileURLToPath` instead of a raw
      // `.pathname` is what decides whether the documented CLI runs at all from
      // a path containing spaces (a %-encoded "Claude%20Coding" never matches
      // argv[1], so `isMainModule` is false and the CLI silently exits 0).
      //
      // Do NOT rely on the repository happening to live under a spaced path --
      // it does here, but not in a clean-room clone, which made this check fail
      // for the wrong reason. The verifier imports only node: builtins, so copy
      // it into a deliberately spaced directory and drive THAT. Now the
      // regression is exercised in every checkout location.
      const spacedDir = join(scratch, 'dir with spaces', 'a b c');
      mkdirSync(spacedDir, { recursive: true });
      const spacedVerifier = join(spacedDir, 'verify_qa_artifact.mjs');
      copyFileSync(VERIFIER, spacedVerifier);
      check('a space-bearing copy of the CLI exists to drive the regression',
        spacedVerifier.includes(' '), spacedVerifier);
      console.log(`  NOTE  the repository path itself `
        + `${VERIFIER.includes(' ') ? 'also contains' : 'does not contain'} a space: ${VERIFIER}`);

      const runFrom = (file, args) => {
        try {
          const stdout = execFileSync(process.execPath, [file, ...args],
            { encoding: 'utf8', timeout: 300000, maxBuffer: 32 * 1024 * 1024 });
          return { code: 0, stdout, stderr: '' };
        } catch (e) {
          return { code: e.status ?? -1, stdout: String(e.stdout ?? ''), stderr: String(e.stderr ?? '') };
        }
      };
      const run = (args) => runFrom(spacedVerifier, args);

      const okRun = run([validPath, '--fixture-mode']);
      check('SUBPROCESS: CLI on a good fixture exits 0 AND produces verification output',
        okRun.code === 0 && okRun.stdout.includes('QA ARTIFACT VERIFIED'),
        `exit=${okRun.code} bytes=${okRun.stdout.length}`);
      check('SUBPROCESS: CLI is not a silent no-op (it printed the checks it ran)',
        okRun.stdout.includes('[qa-artifact] verifying') && okRun.stdout.includes('PASS'),
        `${okRun.stdout.split('\n').length} output lines`);

      const badRun = run([badAlignPath, '--fixture-mode']);
      check('SUBPROCESS: CLI on a failing fixture exits NON-ZERO',
        badRun.code === 1, `exit=${badRun.code}`);

      const missingRun = run([join(scratch, 'does-not-exist.apk'), '--fixture-mode']);
      check('SUBPROCESS: CLI on a missing artifact exits non-zero with a reason',
        missingRun.code === 1 && /does not exist/.test(missingRun.stdout + missingRun.stderr),
        `exit=${missingRun.code}`);

      const usageRun = run([]);
      check('SUBPROCESS: CLI with no arguments exits 2 with usage',
        usageRun.code === 2 && usageRun.stderr.includes('usage:'), `exit=${usageRun.code}`);

      const flagOnlyRun = run(['--fixture-mode']);
      check('SUBPROCESS: CLI with flag-only argument exits 2 with usage',
        flagOnlyRun.code === 2 && flagOnlyRun.stderr.includes('usage:')
          && !flagOnlyRun.stdout.includes('QA ARTIFACT'),
        `exit=${flagOnlyRun.code}`);

      // ...and the CLI at its real in-repo location behaves identically.
      const inRepo = runFrom(VERIFIER, [validPath, '--fixture-mode']);
      check('SUBPROCESS: the in-repo CLI path also runs and verifies',
        inRepo.code === 0 && inRepo.stdout.includes('QA ARTIFACT VERIFIED'),
        `exit=${inRepo.code}`);

      // Negative invariant (nodejs/node#67596): the CLI must drain the event
      // loop via process.exitCode rather than calling process.exit(), which can
      // deadlock MainThread joining a V8 background worker after heavy buffer
      // allocation in Node 24.
      const verifierSource = readFileSync(VERIFIER, 'utf8');
      const cliEntryIdx = verifierSource.indexOf('if (isMainModule)');
      const cliSource = cliEntryIdx >= 0 ? verifierSource.slice(cliEntryIdx) : '';
      const forcedExitMatches = [...verifierSource.matchAll(/\bprocess\.exit\s*\(/g)];
      check('CLI entry avoids forced process.exit() and drains via process.exitCode',
        cliEntryIdx >= 0 && forcedExitMatches.length === 0 && /\bprocess\.exitCode\s*=/.test(cliSource),
        `cliEntry=${cliEntryIdx >= 0} forcedExit=${forcedExitMatches.length}`);
    }

    // =====================================================================
    // =====================================================================
    console.log('\n[9] SOL FINDING 4 - provenance is RECOMPUTED, not self-declared');

    const REPO_ROOT = dirname(dirname(VERIFIER));
    const gitOut = (args, enc) => execFileSync('git', args,
      { cwd: REPO_ROOT, encoding: enc, timeout: 300000, maxBuffer: 512 * 1024 * 1024 });

    let liveHead = null; let liveBranch = null; let liveFp = null;
    try {
      liveHead = gitOut(['rev-parse', 'HEAD'], 'utf8').trim();
      liveBranch = gitOut(['rev-parse', '--abbrev-ref', 'HEAD'], 'utf8').trim();
      liveFp = createHash('sha256')
        .update(gitOut(['diff', '--full-index', '--binary', 'HEAD'], 'buffer')).digest('hex');
    } catch { /* reported below */ }

    check('the live worktree identity is readable for provenance tests',
      typeof liveHead === 'string' && liveHead.length === 40,
      liveHead ? `${liveBranch}@${liveHead.slice(0, 12)}` : 'git unavailable');

    if (liveHead) {
      const liveManifest = {
        head: liveHead,
        branch: liveBranch,
        trackedDiffFingerprint: { method: FINGERPRINT_METHOD, value: liveFp },
        newFiles: [{
          path: 'tools/verify_qa_artifact.mjs',
          sha256: createHash('sha256').update(readFileSync(VERIFIER)).digest('hex'),
        }],
      };
      const good = verifyProvenance(liveManifest, { repoRoot: REPO_ROOT });
      check('a manifest describing THIS worktree verifies',
        good.ok && good.status === 'VERIFIED' && good.filesChecked === 1,
        good.problems.join('; ') || `${good.filesChecked} file(s) re-hashed`);

      // THE DEFECT SOL FOUND: a stale artifact is perfectly self-consistent.
      const stale = {
        ...liveManifest,
        trackedDiffFingerprint: { method: FINGERPRINT_METHOD, value: 'd'.repeat(64) },
      };
      check('format validation ALONE still accepts the stale fingerprint',
        validateFingerprint(stale.trackedDiffFingerprint).ok === true,
        'well-formed but wrong - which is exactly why format checks are insufficient');
      const staleProv = verifyProvenance(stale, { repoRoot: REPO_ROOT });
      check('provenance REJECTS a stale-but-well-formed fingerprint',
        !staleProv.ok && staleProv.problems.some((x) => x.includes('STALE')),
        staleProv.problems.join('; ').slice(0, 90));

      check('provenance REJECTS a manifest naming a different HEAD',
        !verifyProvenance({ ...liveManifest, head: 'a'.repeat(40) }, { repoRoot: REPO_ROOT }).ok);
      check('provenance REJECTS a manifest naming a different branch',
        !verifyProvenance({ ...liveManifest, branch: 'some-other-branch' }, { repoRoot: REPO_ROOT }).ok);

      const wf = verifyProvenance({
        ...liveManifest,
        newFiles: [{ path: 'tools/verify_qa_artifact.mjs', sha256: 'e'.repeat(64) }],
      }, { repoRoot: REPO_ROOT });
      check('provenance REJECTS a staged file whose worktree hash has moved',
        !wf.ok && wf.problems.some((x) => x.includes('hash mismatch')),
        wf.problems.join('; ').slice(0, 80));

      check('provenance REJECTS a staged path absent from the worktree',
        !verifyProvenance({
          ...liveManifest,
          newFiles: [{ path: 'tools/this_file_does_not_exist.mjs', sha256: 'f'.repeat(64) }],
        }, { repoRoot: REPO_ROOT }).ok);

      const noGit = verifyProvenance(liveManifest,
        { repoRoot: REPO_ROOT, gitBin: 'definitely-not-git' });
      check('provenance FAILS CLOSED when git cannot be run (UNVERIFIED, never a pass)',
        !noGit.ok && noGit.status === 'UNVERIFIED', noGit.problems.join('; ').slice(0, 70));
    }

    {
      const repo = join(scratch, 'provenance-repo');
      const outside = join(scratch, 'outside');
      mkdirSync(repo);
      mkdirSync(outside);
      const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
      git(['init', '-q']);
      git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture', '--allow-empty']);
      const manifest = {
        head: git(['rev-parse', 'HEAD']), branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
        trackedDiffFingerprint: { method: FINGERPRINT_METHOD, value: createHash('sha256').update('').digest('hex') },
        newFiles: [],
      };
      const verifyFiles = (newFiles) => verifyProvenance({ ...manifest, newFiles }, { repoRoot: repo });
      const content = Buffer.from('provenance fixture');
      const sha256 = createHash('sha256').update(content).digest('hex');
      writeFileSync(join(outside, 'file'), content);
      mkdirSync(join(repo, 'files'));
      writeFileSync(join(repo, 'files', 'file'), content);
      symlinkSync(outside, join(repo, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
      symlinkSync(join(repo, 'files'), join(repo, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');

      const escape = verifyFiles([{ path: 'escape/file', sha256 }]);
      check('provenance REJECTS a canonical target outside the repository',
        !escape.ok && escape.filesChecked === 0 && escape.problems.some((p) => p.includes('escapes the repository')));
      const alias = verifyFiles([{ path: 'files/file', sha256 }, { path: 'alias/file', sha256 }]);
      check('provenance REJECTS distinct paths to the same canonical file',
        !alias.ok && alias.filesChecked === 1 && alias.problems.some((p) => p.includes('repeats a file')));

      const chunk = Buffer.alloc(1024 * 1024);
      const hash = createHash('sha256');
      for (let i = 0; i < 256; i += 1) hash.update(chunk);
      const largeHash = hash.digest('hex');
      for (const [path, size] of [['large-a', 256 * 1024 * 1024], ['large-b', 256 * 1024 * 1024 + 1]]) {
        const fd = openSync(join(repo, path), 'w');
        try { ftruncateSync(fd, size); } finally { closeSync(fd); }
      }
      const budget = verifyFiles([{ path: 'large-a', sha256: largeHash }, { path: 'large-b', sha256: largeHash }]);
      check('provenance REJECTS aggregate content above 512 MiB before hashing the second file',
        !budget.ok && budget.filesChecked === 1 && budget.problems.length === 1
          && budget.problems[0] === 'newFiles exceeds regular-file or aggregate byte budget');

      const cwd = process.cwd();
      try {
        process.chdir(repo);
        const clean = verifyProvenance(manifest);
        check('provenance uses cwd when repoRoot is omitted for an empty newFiles list',
          clean.ok && clean.filesChecked === 0);
        const file = verifyProvenance({ ...manifest, newFiles: [{ path: 'files/file', sha256 }] });
        check('provenance uses cwd for git and file hashing when repoRoot is omitted',
          file.ok && file.filesChecked === 1);
      } finally { process.chdir(cwd); }

      // Exercise POSIX open flags on every host, including Windows without FIFOs.
      const flagsTest = `
        import assert from 'node:assert/strict';
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const { verifyProvenance } = await import(${JSON.stringify(pathToFileURL(VERIFIER).href)});
        const nonblock = fs.constants.O_NONBLOCK ?? 2048;
        if (fs.constants.O_NONBLOCK === undefined) {
          try { fs.constants.O_NONBLOCK = nonblock; } catch {}
        }
        const openSync = fs.openSync;
        const fstatSync = fs.fstatSync;
        let checked = false;
        fs.openSync = (path, flags) => {
          assert.equal(flags & nonblock, nonblock, 'provenance must open without blocking');
          checked = true;
          return openSync(path, 'r');
        };
        fs.fstatSync = (fd) => ({ ...fstatSync(fd), isFile: () => false });
        syncBuiltinESMExports();
        const result = verifyProvenance(${JSON.stringify({ ...manifest, newFiles: [{ path: 'files/file', sha256 }] })},
          { repoRoot: ${JSON.stringify(repo)} });
        assert.ok(checked);
        assert.equal(result.ok, false);
        assert.deepEqual(result.problems, ['newFiles exceeds regular-file or aggregate byte budget']);
      `;
      execFileSync(process.execPath, ['--input-type=module', '-e', flagsTest],
        { timeout: 10000, stdio: 'pipe' });
      check('provenance opens without blocking and rejects a non-regular descriptor', true);
      if (process.platform !== 'win32') {
        execFileSync('mkfifo', [join(repo, 'fifo')]);
        const fifoTest = `
          import assert from 'node:assert/strict';
          import { verifyProvenance } from ${JSON.stringify(pathToFileURL(VERIFIER).href)};
          const result = verifyProvenance(${JSON.stringify({ ...manifest, newFiles: [{ path: 'fifo', sha256 }] })},
            { repoRoot: ${JSON.stringify(repo)} });
          assert.equal(result.ok, false);
          assert.deepEqual(result.problems, ['newFiles exceeds regular-file or aggregate byte budget']);
        `;
        execFileSync(process.execPath, ['--input-type=module', '-e', fifoTest], { timeout: 10000, stdio: 'pipe' });
        check('provenance rejects an actual FIFO with no writer without hanging', true);
      }
    }

    {
      // The synthetic fixture APK names a fabricated HEAD, so real-candidate
      // mode must reject it rather than accept a self-consistent stranger.
      const r = await runVerify(validPath, { fixtureMode: false, env: process.env });
      check('real-candidate mode rejects a fixture APK (provenance or tooling)',
        r.outcome === 'threw', r.error?.message?.slice(0, 90) ?? r.outcome);
    }

    console.log('\n[8] real-candidate read-only sanity');

    if (REAL_APK) {
      const before = readZipEntries(REAL_APK).size;
      check('real candidate provided and readable', before > 0, `${before} bytes`);
      // Read-only proof: structural reader only; the full real-candidate run is
      // executed by the direct CLI at rebuild time.
    } else {
      console.log('  NOTE  no real APK passed; real-candidate sanity skipped');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  console.log(`\n${fail === 0 ? 'ALL FIXTURE CHECKS PASSED' : `${fail} FIXTURE CHECK(S) FAILED`}`);
  process.exitCode = fail ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exitCode = 1; });
}
