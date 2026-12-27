import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readZipEntries, extractEntryToBuffer } from '../verify_qa_artifact.mjs';
import { sha256OfFile } from '../memory-audit/evidence_provenance.mjs';

const file = process.argv[2];
if (!file || !existsSync(file)) throw Error('Specify the original GitHub Actions ZIP as the argument.');
const zipHash = '7ed723e8977595c6aa6026301df13bf1e616960861db39f08497b75b816d82ca';
if (sha256OfFile(file) !== zipHash)
  throw Error('Wrong ZIP. Expected GitHub Actions artifact 12143530794 from run 39143523905.');
const archive = readZipEntries(file);
const entry = archive.entries.get('app-qa.apk');
if (!entry || archive.entries.size !== 1) throw Error('Unexpected candidate archive layout.');
const apk = extractEntryToBuffer(file, entry);
const sha256 = createHash('sha256').update(apk).digest('hex');
const root = mkdtempSync(join(homedir(), 'pikeMethods-install-'));
const record = join(root, 'candidate.json');
const output = join(root, 'candidate.pending');
writeFileSync(output, apk, { flag: 'wx' });
const manifest = JSON.parse(
  extractEntryToBuffer(output, readZipEntries(output).entries.get('assets/candidate_manifest.json')),
);
if (
  manifest.packageId !== 'com.pikemethods.training.qa' ||
  manifest.buildVariant !== 'qa' ||
  manifest.head !== '26f6557a793f1cafe9f609fb10e015cfc42d22b0' ||
  manifest.branch !== 'master' ||
  manifest.sourceDirty !== false ||
  manifest.qaLifecycleTelemetry !== true
)
  throw Error('Unexpected build identity. Do not install.');
writeFileSync(
  record,
  JSON.stringify(
    {
      head: manifest.head,
      branch: manifest.branch,
      packageId: manifest.packageId,
      version: manifest.versionName,
      sha256,
      zipHash,
    },
    null,
    2,
  ) + '\n',
  { flag: 'wx' },
);
const target = join(root, 'pikeMethods-QA.apk');
renameSync(output, target);
console.log('Original Actions ZIP verified. QA APK:', target);
console.log('For the phone check use:', record);
console.log('APK SHA-256:', sha256);
