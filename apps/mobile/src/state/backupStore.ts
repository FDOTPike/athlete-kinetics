import { create } from 'zustand';
import { NativeModules, Platform } from 'react-native';
import type { DB } from '@op-engineering/op-sqlite';
import {
  BACKUP_RESTORE_POLICY,
  BACKUP_SCHEMA_MIGRATION_SLOT,
  BACKUP_SCHEMA_TABLE_COUNT,
  BACKUP_SCHEMA_USER_VERSION,
  BackupContractError,
  CURRENT_BACKUP_SCHEMA_CONTRACT,
  SUPPORTED_BACKUP_SCHEMA_CONTRACTS,
  MAX_DATABASE_BYTES,
  base64ToBytes,
  bytesToBase64,
  cleanupRestoreFiles,
  cleanupAbandonedBackupCacheEntries,
  collectBoundedSnapshots,
  decideRestore,
  executeInterruptedRestoreRecovery,
  hasRequiredStorage,
  isCurrentBackupSchema,
  isWellFormedBackupContainer,
  matchesBackupSchemaContract,
  migrate,
  openBackup,
  replacementStorageRequirement,
  rollbackRestoreFiles,
  sealBackup,
  validatePortableBackupFileSize,
  validateAggregateDatabaseBytes,
  validateRestoreJournal,
  type BackupArchiveV1,
  type BackupDatabaseSnapshot,
  type BackupSchemaContract,
  type BackupSchemaObject,
  type RestoreJournalEntry,
  type RestoreJournalV1,
} from '@ak/core-db';
import { REGISTRY_FILE, serializeRegistry, type AthleteRegistry } from './athleteRegistryCore';
import { loadRegistry, readRegistryOrThrow } from './athleteRegistry';
import { closeStoreDatabaseForRestore, restartStoreAfterRestore } from './useStore';
import { mobileBackupCrypto } from './backupCrypto';
import {
  acquireDataMaintenanceLock,
  athleteDataBootAllowed,
  authorizeAthleteDataBoot,
  revokeAthleteDataBoot,
} from './dataMaintenanceLock';
import {
  LEGACY_APPLY_MARKER_FILE,
  LEGACY_COMMIT_MARKER_FILE,
  LEGACY_ROLLBACK_MARKER_FILE,
  RECOVERY_BACKUP_FILE,
  RECOVERY_BACKUP_NEW_FILE,
  RECOVERY_BACKUP_ALTERNATE_FILE_PATTERN,
  RECOVERY_BACKUP_PREVIOUS_FILE,
  RESTORE_JOURNAL_FILE,
  cleanupRestorePublication,
  recoveryBackupAlternateFile,
  publishAtomicMetadata,
  restoreJournalTempFile,
  restoreMarkerFile,
  restoreMarkerTempFile,
  sweepStandaloneRestoreMetadata,
  type RestoreMarkerKind,
} from './backupRecoveryMetadata';
import {
  RecoveryPublicationUnresolvedError,
  publishRecoveryBackup,
  reconcileRecoveryPublication,
  type RecoveryPublicationIo,
  type RecoveryPublicationPaths,
} from './backupRecoveryPublication';

const APP_VERSION = '0.1.0';
const SCHEMA_VERSION = BACKUP_SCHEMA_USER_VERSION;
const MIGRATION_SLOT = BACKUP_SCHEMA_MIGRATION_SLOT;
const TABLE_COUNT = BACKUP_SCHEMA_TABLE_COUNT;
const BACKUP_SETTINGS_FILE = 'backup_preferences.json';
const MIME = 'application/octet-stream';

interface BlobFs {
  dirs: { DocumentDir: string; CacheDir: string; LibraryDir?: string };
  exists(path: string): Promise<boolean>;
  readFile(path: string, encoding: 'utf8' | 'base64'): Promise<unknown>;
  writeFile(path: string, data: string, encoding: 'utf8' | 'base64'): Promise<void>;
  unlink(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  ls(path: string): Promise<string[]>;
  // react-native-blob-util's Android success callbacks carry no value even
  // though its public declarations currently say Promise<boolean>.
  cp(path: string, destination: string): Promise<unknown>;
  mv(path: string, destination: string): Promise<unknown>;
  stat(path: string): Promise<{ size: string | number }>;
  hash(path: string, algorithm: 'sha256'): Promise<string>;
  df(): Promise<{ free?: number; internal_free?: string; external_free?: string }>;
}

function fs(): BlobFs {
  const module = require('react-native-blob-util') as { default: { fs: BlobFs } };
  return module.default.fs;
}

function sqlite(): { open(options: { name: string; location?: string }): DB } {
  return require('@op-engineering/op-sqlite') as typeof import('@op-engineering/op-sqlite');
}

const rows = <T>(result: unknown): T[] => {
  if (Array.isArray(result)) return result as T[];
  if (typeof result === 'object' && result !== null && 'rows' in result) {
    const value = (result as { rows: unknown }).rows;
    if (Array.isArray(value)) return value as T[];
    if (typeof value === 'object' && value !== null && '_array' in value && Array.isArray((value as { _array: unknown })._array)) {
      return (value as { _array: T[] })._array;
    }
  }
  return [];
};

const pathFromUri = (uri: string): string => decodeURIComponent(uri.replace(/^file:\/\//, ''));
const slash = (path: string): number => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
const dirname = (path: string): string => path.slice(0, slash(path));
const basename = (path: string): string => path.slice(slash(path) + 1);
const escapeSql = (path: string): string => path.replace(/'/g, "''");
const asText = (value: unknown): string => typeof value === 'string' ? value : '';
const randomId = (): string => mobileBackupCrypto.sha256Hex(mobileBackupCrypto.randomBytes(32)).slice(0, 32);

const hasExactObjectKeys = (value: Record<string, unknown>, expected: readonly string[]): boolean => {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return actual.length === sortedExpected.length && actual.every((key, index) => key === sortedExpected[index]);
};

/** Compare the staged registry without routing authenticated content through
 * the deliberately forgiving boot parser. Athlete array order is not an
 * identity or selection property, but every stored value and key is. */
function stagedRegistryMatches(raw: string, expected: AthleteRegistry): boolean {
  let value: unknown;
  try { value = JSON.parse(raw) as unknown; } catch { return false; }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const registry = value as Record<string, unknown>;
  if (!hasExactObjectKeys(registry, ['version', 'activeId', 'athletes', 'advancedToolsUnlocked'])
    || registry.version !== 1 || typeof registry.activeId !== 'string'
    || typeof registry.advancedToolsUnlocked !== 'boolean' || !Array.isArray(registry.athletes)
    || registry.athletes.length !== expected.athletes.length) return false;
  const athletes: AthleteRegistry['athletes'] = [];
  for (const valueEntry of registry.athletes) {
    if (typeof valueEntry !== 'object' || valueEntry === null || Array.isArray(valueEntry)) return false;
    const entry = valueEntry as Record<string, unknown>;
    if (!hasExactObjectKeys(entry, ['id', 'name', 'dbName', 'createdAtMs'])
      || typeof entry.id !== 'string' || typeof entry.name !== 'string' || typeof entry.dbName !== 'string'
      || typeof entry.createdAtMs !== 'number') return false;
    athletes.push({ id: entry.id, name: entry.name, dbName: entry.dbName, createdAtMs: entry.createdAtMs });
  }
  if (registry.activeId !== expected.activeId || registry.advancedToolsUnlocked !== expected.advancedToolsUnlocked) return false;
  const byIdentity = (left: AthleteRegistry['athletes'][number], right: AthleteRegistry['athletes'][number]): number =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : left.dbName < right.dbName ? -1 : left.dbName > right.dbName ? 1 : 0;
  const actualEntries = [...athletes].sort(byIdentity);
  const expectedEntries = [...expected.athletes].sort(byIdentity);
  return actualEntries.every((entry, index) => {
    const wanted = expectedEntries[index]!;
    return entry.id === wanted.id && entry.name === wanted.name && entry.dbName === wanted.dbName
      && entry.createdAtMs === wanted.createdAtMs;
  });
}

async function removeIfPresent(path: string): Promise<void> {
  const io = fs();
  try { if (await io.exists(path)) await io.unlink(path); } catch { /* bounded cleanup is best effort */ }
}

async function removeConfirmed(path: string, message: string): Promise<void> {
  const io = fs();
  if (await io.exists(path)) await io.unlink(path);
  if (await io.exists(path)) throw new Error(message);
}

async function copyPathConfirmed(source: string, destination: string, message: string): Promise<void> {
  const io = fs();
  await io.cp(source, destination);
  if (!(await io.exists(destination))
    || await io.hash(source, 'sha256') !== await io.hash(destination, 'sha256')) {
    throw new Error(message);
  }
}

async function movePathConfirmed(source: string, destination: string, message: string): Promise<void> {
  const io = fs();
  await io.mv(source, destination);
  if (await io.exists(source) || !(await io.exists(destination))) throw new Error(message);
}

const documentPath = (name: string): string => `${fs().dirs.DocumentDir}/${name}`;
const operationMarkerPath = (kind: RestoreMarkerKind, operationId: string): string =>
  documentPath(restoreMarkerFile(kind, operationId));

async function publishRestoreMetadata(
  destination: string,
  temporary: string,
  value: string,
  validate: (candidate: string) => boolean,
): Promise<void> {
  const io = fs();
  await publishAtomicMetadata({
    exists: (path) => io.exists(path),
    read: async (path) => asText(await io.readFile(path, 'utf8')),
    write: (path, text) => io.writeFile(path, text, 'utf8'),
    move: (source, target) => movePathConfirmed(
      source,
      target,
      'Restore metadata could not be published. Existing data is unchanged.',
    ),
    remove: (path) => io.unlink(path),
  }, destination, temporary, value, validate);
}

async function sweepRestoreMetadata(journalPresent: boolean): Promise<void> {
  const io = fs();
  const names = await io.ls(io.dirs.DocumentDir);
  await sweepStandaloneRestoreMetadata(io.dirs.DocumentDir, names, journalPresent, async (path) => {
    await removeConfirmed(path, 'Restore metadata cleanup could not be confirmed. Athlete data stays closed.');
  });
}

async function hasPublishedApplyingMarker(): Promise<boolean> {
  const io = fs();
  const names = await io.ls(io.dirs.DocumentDir);
  return names.includes(LEGACY_APPLY_MARKER_FILE)
    || names.some((name) => /^\.ak_restore_applying-[a-f0-9]{32}$/.test(name));
}

async function ensurePlaintextSnapshotsRemoved(workDirectory: string): Promise<void> {
  await removeConfirmed(
    workDirectory,
    'Temporary backup data could not be removed safely. No encrypted file was offered for saving.',
  );
}

/** Startup cache cleanup failure is reported as itself, never as restore
 * recovery, and keeps athlete data closed like any unconfirmed cleanup. */
class BackupCacheCleanupError extends Error {}

async function sweepAbandonedCacheEntries(): Promise<void> {
  const io = fs();
  try {
    const names = await io.ls(io.dirs.CacheDir);
    await cleanupAbandonedBackupCacheEntries(names, (name) => removeConfirmed(
      `${io.dirs.CacheDir}/${name}`,
      'Abandoned backup cache removal could not be confirmed.',
    ));
  } catch {
    throw new BackupCacheCleanupError('Temporary backup files could not be removed safely. Athlete data stays closed.');
  }
}

const RECOVERY_NOT_RETAINED = 'The verified recovery backup could not be retained. Existing data is unchanged.';

const recoveryPublicationPaths = (): RecoveryPublicationPaths => ({
  final: documentPath(RECOVERY_BACKUP_FILE),
  fresh: documentPath(RECOVERY_BACKUP_NEW_FILE),
  previous: documentPath(RECOVERY_BACKUP_PREVIOUS_FILE),
  alternateFor: (sha256Hex) => documentPath(recoveryBackupAlternateFile(sha256Hex)),
});

/** Preserved recovery candidates, by exact name, in a fixed order. */
async function preservedRecoveryCandidates(): Promise<string[]> {
  const io = fs();
  return (await io.ls(io.dirs.DocumentDir))
    .filter((name) => RECOVERY_BACKUP_ALTERNATE_FILE_PATTERN.test(name))
    .sort()
    .map((name) => documentPath(name));
}

/** Review selection policy: the selected retained recovery first, then preserved
 * candidates. Authenticity is decided later, with the password. */
async function retainedRecoveryCandidates(): Promise<string[]> {
  const selected = documentPath(RECOVERY_BACKUP_FILE);
  return [...(await fs().exists(selected) ? [selected] : []), ...await preservedRecoveryCandidates()];
}

function recoveryPublicationIo(): RecoveryPublicationIo {
  const io = fs();
  return {
    exists: (path) => io.exists(path),
    read: async (path) => {
      // An empty or oversized file cannot be a supported container; treat it as
      // malformed text rather than reading it into memory.
      try { validatePortableBackupFileSize((await io.stat(path)).size); }
      catch (error) {
        if (error instanceof BackupContractError) return '';
        throw error;
      }
      return asText(await io.readFile(path, 'utf8'));
    },
    write: (path, value) => io.writeFile(path, value, 'utf8'),
    hash: (path) => io.hash(path, 'sha256'),
    alternates: () => preservedRecoveryCandidates(),
    move: (source, destination) => movePathConfirmed(source, destination, RECOVERY_NOT_RETAINED),
    remove: (path) => removeConfirmed(path, RECOVERY_NOT_RETAINED),
  };
}

function openDatabase(dbName: string, location?: string): DB {
  return sqlite().open(location === undefined ? { name: dbName } : { name: dbName, location });
}

function databaseDirectory(): string {
  const directories = fs().dirs;
  if (Platform.OS === 'ios' && typeof directories.LibraryDir === 'string' && directories.LibraryDir.length > 0) {
    return directories.LibraryDir.replace(/[\\/]$/, '');
  }
  if (Platform.OS === 'android') return `${dirname(directories.DocumentDir)}/databases`;
  throw new Error('Portable backup is not supported on this platform.');
}

function dbPath(dbName: string): string {
  return `${databaseDirectory()}/${dbName}`;
}

function oneNumber(handle: DB, sql: string, key: string): number {
  const row = rows<Record<string, unknown>>(handle.executeSync(sql))[0];
  const value = row?.[key];
  return typeof value === 'number' ? value : Number(value ?? -1);
}

function quickCheck(handle: DB): boolean {
  const row = rows<Record<string, unknown>>(handle.executeSync('PRAGMA quick_check'))[0];
  return row !== undefined && Object.values(row)[0] === 'ok';
}

function schemaContract(handle: DB): BackupSchemaObject[] {
  const objects = rows<{ type: string; name: string; tbl_name: string; sql: string }>(handle.executeSync(
    "SELECT type,name,tbl_name,coalesce(sql,'') AS sql FROM sqlite_master "
      + "WHERE type IN ('table','index','trigger') AND name NOT GLOB 'sqlite_*' ORDER BY type,name",
  ));
  return objects.map((object): BackupSchemaObject => {
    const columns = object.type !== 'table' ? [] : rows<{
      cid: number; name: string; type: string; notnull: number; dflt_value: string | null; pk: number;
    }>(handle.executeSync(`PRAGMA table_info("${object.name.replace(/"/g, '""')}")`))
      .map((column) => [column.cid, column.name, column.type, column.notnull, column.dflt_value, column.pk] as const);
    return [object.type, object.name, object.tbl_name, object.sql, columns];
  });
}

function requireCurrentSchema(handle: DB, message: string): void {
  if (!isCurrentBackupSchema(schemaContract(handle), mobileBackupCrypto)) throw new Error(message);
}

/** The schemas this build restores, as the restore decision reads them. */
const RESTORE_COMPATIBILITY = {
  readerSchemaVersion: SCHEMA_VERSION,
  supportedSourceSchemaVersions: SUPPORTED_BACKUP_SCHEMA_CONTRACTS.map((contract) => contract.userVersion),
  readerMigrationSlot: MIGRATION_SLOT,
  supportedSourceMigrationSlots: SUPPORTED_BACKUP_SCHEMA_CONTRACTS.map((contract) => contract.migrationSlot),
} as const;

/** The registered contract an archive declares, or null when it declares a
 * (version, slot) pair this build has no exact contract for. */
function archiveSchemaContract(archive: BackupArchiveV1): BackupSchemaContract | null {
  return SUPPORTED_BACKUP_SCHEMA_CONTRACTS.find((contract) =>
    contract.userVersion === archive.sourceSchemaVersion
    && contract.migrationSlot === archive.sourceMigrationSlot) ?? null;
}

/**
 * Bring an ISOLATED database copy from a supported earlier schema to the
 * current one. The file at `path` is never a live athlete database: it is a
 * staged restore copy or a backup snapshot, so a failure here leaves every
 * live database exactly as it was.
 *
 * The caller has already proved the copy matches its ORIGINAL schema contract
 * byte-for-byte. This runs the production migration chain on it (the same
 * `migrate` boot uses), then requires the result to match the CURRENT contract
 * exactly — a partly-migrated or drifted result is refused, not accepted.
 *
 * Rollback-journal mode keeps the migration inside the one file being hashed
 * and moved; a write-ahead log left beside it would be data the replacement
 * step does not carry.
 */
async function forwardMigrateIsolatedDatabase(path: string, failureMessage: string): Promise<void> {
  const io = fs();
  const handle = openDatabase(basename(path), dirname(path));
  try {
    handle.executeSync('PRAGMA journal_mode = DELETE');
    handle.executeSync('PRAGMA foreign_keys = ON');
    migrate(handle);
    if (!quickCheck(handle)
      || oneNumber(handle, 'PRAGMA user_version', 'user_version') !== SCHEMA_VERSION) {
      throw new Error(failureMessage);
    }
    requireCurrentSchema(handle, failureMessage);
  } catch {
    throw new Error(failureMessage);
  } finally { handle.close(); }
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (await io.exists(`${path}${suffix}`)) throw new Error(failureMessage);
  }
}

async function availableBytes(): Promise<number | null> {
  try {
    const value = await fs().df();
    const raw = value.internal_free ?? value.free ?? value.external_free;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch { return null; }
}

async function requireWorkingSpace(bytes: number): Promise<void> {
  const available = await availableBytes();
  if (!hasRequiredStorage(available, bytes)) throw new Error(available === null
    ? 'Free storage could not be verified safely. Existing data is unchanged.'
    : 'Not enough free storage to complete this safely. Existing data is unchanged.');
}

async function readMarker(path: string): Promise<string | null> {
  const io = fs();
  return await io.exists(path) ? asText(await io.readFile(path, 'utf8')) : null;
}

const legacyMarkerPath = (kind: RestoreMarkerKind): string => documentPath(
  kind === 'applying' ? LEGACY_APPLY_MARKER_FILE
    : kind === 'committed' ? LEGACY_COMMIT_MARKER_FILE
      : LEGACY_ROLLBACK_MARKER_FILE,
);

async function readOperationMarker(kind: RestoreMarkerKind, operationId: string): Promise<string | null> {
  const operationPath = operationMarkerPath(kind, operationId);
  if (await fs().exists(operationPath)) return readMarker(operationPath);
  // Retain recovery compatibility with journals emitted by the immediately
  // preceding build, whose markers used fixed filenames but stored the id.
  const legacy = await readMarker(legacyMarkerPath(kind));
  return legacy === operationId ? legacy : null;
}

async function writeMarkerConfirmed(kind: RestoreMarkerKind, operationId: string): Promise<void> {
  await publishRestoreMetadata(
    operationMarkerPath(kind, operationId),
    documentPath(restoreMarkerTempFile(kind, operationId)),
    operationId,
    (candidate) => candidate === operationId,
  );
}

async function writeJournalConfirmed(journal: RestoreJournalV1): Promise<void> {
  const trustedDatabaseDirectory = databaseDirectory();
  const value = JSON.stringify(journal);
  await publishRestoreMetadata(
    documentPath(RESTORE_JOURNAL_FILE),
    documentPath(restoreJournalTempFile(journal.operationId)),
    value,
    (candidate) => {
      try {
        return validateRestoreJournal(JSON.parse(candidate) as unknown, {
          documentDirectory: fs().dirs.DocumentDir,
          databaseDirectory: trustedDatabaseDirectory,
        })?.operationId === journal.operationId;
      } catch { return false; }
    },
  );
}

async function readLastSuccess(): Promise<string | null> {
  try {
    const io = fs();
    const path = `${io.dirs.DocumentDir}/${BACKUP_SETTINGS_FILE}`;
    if (!(await io.exists(path))) return null;
    const parsed = JSON.parse(asText(await io.readFile(path, 'utf8'))) as { lastSuccessfulBackupAt?: unknown };
    return typeof parsed.lastSuccessfulBackupAt === 'string' && !Number.isNaN(Date.parse(parsed.lastSuccessfulBackupAt))
      ? parsed.lastSuccessfulBackupAt : null;
  } catch { return null; }
}

async function writeLastSuccess(value: string): Promise<void> {
  await fs().writeFile(`${fs().dirs.DocumentDir}/${BACKUP_SETTINGS_FILE}`, JSON.stringify({ lastSuccessfulBackupAt: value }), 'utf8');
}

interface PreparedDatabaseSnapshot extends Omit<BackupDatabaseSnapshot, 'databaseBase64'> {
  readonly snapshotPath: string;
}

async function prepareDatabaseSnapshot(
  entry: AthleteRegistry['athletes'][number], workDirectory: string, index: number,
): Promise<PreparedDatabaseSnapshot> {
  const io = fs();
  const snapshotPath = `${workDirectory}/snapshot-${index}.db`;
  await removeIfPresent(snapshotPath);
  if (!(await io.exists(dbPath(entry.dbName)))) throw new Error('An athlete database changed during backup. No file was saved.');
  const handle = openDatabase(entry.dbName);
  try {
    if (!quickCheck(handle)) throw new Error('A local athlete database did not pass its integrity check. No backup was saved.');
    handle.executeSync(`VACUUM INTO '${escapeSql(snapshotPath)}'`);
  } finally { handle.close(); }
  // An athlete who has not been opened since an app update still has a file
  // at an earlier supported schema. The live file is left untouched: the
  // snapshot copy is checked against its own exact contract and brought
  // forward, so the archive always holds current-schema databases.
  let snapshotHandle = openDatabase(basename(snapshotPath), dirname(snapshotPath));
  let sourceContract: BackupSchemaContract | undefined;
  try {
    if (!quickCheck(snapshotHandle)) throw new Error('A database snapshot did not pass its integrity check. No backup was saved.');
    const sourceVersion = oneNumber(snapshotHandle, 'PRAGMA user_version', 'user_version');
    sourceContract = SUPPORTED_BACKUP_SCHEMA_CONTRACTS.find((contract) => contract.userVersion === sourceVersion);
    if (sourceContract === undefined) {
      // This device's OWN athlete file, last opened by a build older than the
      // first backup contract (any lineage: a master-lineage install at
      // user_version 34, or an early feature build). Opening that athlete
      // would run the production `migrate` on the live file with no contract
      // check at all, so migrating an isolated COPY and then requiring the
      // exact current fingerprint below is never weaker. The live file is not
      // touched, an unidentifiable lineage still fails closed inside
      // `migrate`, and imported archives keep their strict per-contract check
      // (verifyStagedDatabase). A future or negative version is refused.
      if (!Number.isInteger(sourceVersion) || sourceVersion < 0
        || sourceVersion >= CURRENT_BACKUP_SCHEMA_CONTRACT.userVersion) {
        throw new Error('A database uses an unsupported schema. Update the app before backing up.');
      }
    } else if (!matchesBackupSchemaContract(schemaContract(snapshotHandle), sourceContract, mobileBackupCrypto)) {
      throw new Error('A database snapshot does not match the verified app schema. No backup was saved.');
    }
  } finally { snapshotHandle.close(); }
  if (sourceContract !== CURRENT_BACKUP_SCHEMA_CONTRACT) {
    await forwardMigrateIsolatedDatabase(snapshotPath, 'A database snapshot could not be brought up to the current app schema. No backup was saved.');
  }
  snapshotHandle = openDatabase(basename(snapshotPath), dirname(snapshotPath));
  let userVersion: number;
  let tableCount: number;
  try {
    if (!quickCheck(snapshotHandle)) throw new Error('A database snapshot did not pass its integrity check. No backup was saved.');
    userVersion = oneNumber(snapshotHandle, 'PRAGMA user_version', 'user_version');
    tableCount = oneNumber(snapshotHandle, "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'", 'count');
    requireCurrentSchema(snapshotHandle, 'A database snapshot does not match the verified app schema. No backup was saved.');
  } finally { snapshotHandle.close(); }
  if (userVersion !== SCHEMA_VERSION || tableCount !== TABLE_COUNT) throw new Error('A database uses an unsupported schema. Update the app before backing up.');
  const stat = await io.stat(snapshotPath);
  const byteLength = Number(stat.size);
  if (!Number.isSafeInteger(byteLength) || byteLength < 100 || byteLength > MAX_DATABASE_BYTES) throw new Error('Backup is too large for this version. No file was saved; larger streaming backups are not supported yet.');
  const sha256Hex = await io.hash(snapshotPath, 'sha256');
  return { athleteId: entry.id, dbName: entry.dbName, byteLength, sha256Hex, userVersion, tableCount, snapshotPath };
}

async function readPreparedDatabaseSnapshot(prepared: PreparedDatabaseSnapshot): Promise<BackupDatabaseSnapshot> {
  const { snapshotPath, ...snapshot } = prepared;
  return { ...snapshot, databaseBase64: asText(await fs().readFile(snapshotPath, 'base64')) };
}

/** #173: the size of each athlete database a backup would read, in the
 * registry's order. Read-only (file stats); the limit is still enforced by
 * buildArchive below. A registry read failure is thrown (the caller treats it
 * as unknown) rather than measured as the default one-athlete registry. */
export async function measureAthleteDatabaseBytes(): Promise<number[]> {
  const io = fs();
  const registry = await readRegistryOrThrow();
  return Promise.all(registry.athletes.map(async (athlete) => Number((await io.stat(dbPath(athlete.dbName))).size)));
}

async function buildArchive(previousSuccessfulBackupAt: string | null): Promise<{ archive: BackupArchiveV1; workDirectory: string }> {
  const io = fs();
  const registry = await loadRegistry();
  const operationId = randomId();
  const workDirectory = `${io.dirs.CacheDir}/ak-backup-${operationId}`;
  await io.mkdir(workDirectory);
  try {
    const sourceSizes = await Promise.all(registry.athletes.map(async (athlete) => (await io.stat(dbPath(athlete.dbName))).size));
    let sourceBytes: number;
    try { sourceBytes = validateAggregateDatabaseBytes(sourceSizes); }
    catch { throw new Error('Backup is too large for this version. No file was saved; larger streaming backups are not supported yet.'); }
    await requireWorkingSpace(replacementStorageRequirement(sourceBytes));
    let databases: BackupDatabaseSnapshot[];
    try {
      databases = await collectBoundedSnapshots(
        registry.athletes,
        async (_athlete, index) => sourceSizes[index],
        (athlete, index) => prepareDatabaseSnapshot(athlete, workDirectory, index),
        (prepared) => readPreparedDatabaseSnapshot(prepared),
      );
    } catch (error) {
      if (error instanceof Error && /too large|sizes could not be verified/.test(error.message)) {
        throw new Error('Backup is too large for this version. No file was saved; larger streaming backups are not supported yet.');
      }
      throw error;
    }
    return {
      archive: {
        archiveVersion: 1,
        backupId: operationId,
        createdAt: new Date().toISOString(),
        sourceAppVersion: APP_VERSION,
        sourceSchemaVersion: SCHEMA_VERSION,
        sourceMigrationSlot: MIGRATION_SLOT,
        scope: 'all-athletes',
        restorePolicy: BACKUP_RESTORE_POLICY,
        registry,
        databases,
        previousSuccessfulBackupAt,
      },
      workDirectory,
    };
  } catch (error) {
    await removeIfPresent(workDirectory);
    throw error;
  }
}

async function createEncryptedBytes(password: string, previousSuccessfulBackupAt: string | null): Promise<{ text: string; workDirectory: string }> {
  const { archive, workDirectory } = await buildArchive(previousSuccessfulBackupAt);
  try { return { text: await sealBackup(archive, password, mobileBackupCrypto), workDirectory }; }
  catch (error) { await removeIfPresent(workDirectory); throw error; }
}

async function pickerSave(sourcePath: string, fileName: string): Promise<boolean> {
  const { saveDocuments } = require('@react-native-documents/picker') as typeof import('@react-native-documents/picker');
  const [saved] = await saveDocuments({ sourceUris: [`file://${sourcePath}`], fileName, mimeType: MIME, copy: true });
  return saved.error === null && saved.uri.length > 0;
}

import { backupFileNameFor } from './backupFileName';

export { backupFileNameFor };

/** The Files import filter, per platform. The picker's iOS bridge resolves
 *  each entry with `UTType(identifier)` (PickerOptions.swift), so a MIME string
 *  resolves to nothing there and the sheet would offer no selectable file.
 *  `.pmbak` has no system-declared type, so iOS offers every file through the
 *  library's own all-files identifier (`public.item`); Android filters by MIME.
 *  Either way the encrypted envelope is validated after selection. */
export function backupImportTypes(os: string, allFilesType: string): string[] {
  return os === 'ios' ? [allFilesType] : [MIME];
}

async function pickerOpen(): Promise<string | null> {
  const picker = require('@react-native-documents/picker') as typeof import('@react-native-documents/picker');
  try {
    const [selected] = await picker.pick({
      mode: 'import', type: backupImportTypes(Platform.OS, picker.types.allFiles), allowMultiSelection: false, allowVirtualFiles: false,
    });
    // Metadata is only an early rejection; Android also enforces the byte
    // limit while reading the provider, before writing private cache storage.
    validatePortableBackupFileSize(selected.size);
    if (Platform.OS === 'android') {
      const boundedCopy = NativeModules.AKBackupCopy as { copyBackup(uri: string): Promise<string> } | undefined;
      if (boundedCopy === undefined) throw new Error('The selected backup could not be copied into private app storage.');
      return await boundedCopy.copyBackup(selected.uri);
    }
    const [copy] = await picker.keepLocalCopy({
      files: [{ uri: selected.uri, fileName: selected.name ?? 'selected.pmbak' }], destination: 'cachesDirectory',
    });
    if (copy.status !== 'success') throw new Error('The selected backup could not be copied into private app storage.');
    return pathFromUri(copy.localUri);
  } catch (error) {
    if (picker.isErrorWithCode(error) && error.code === picker.errorCodes.OPERATION_CANCELED) return null;
    throw error;
  }
}

/** Validate a staged copy against the EXACT schema contract its archive
 * declares — the original schema for a pre-upgrade backup, never a relaxed
 * check and never the current schema by assumption. */
async function verifyStagedDatabase(
  path: string, expected: BackupDatabaseSnapshot, sourceContract: BackupSchemaContract,
): Promise<void> {
  const handle = openDatabase(basename(path), dirname(path));
  try {
    if (expected.userVersion !== sourceContract.userVersion
      || oneNumber(handle, 'PRAGMA user_version', 'user_version') !== sourceContract.userVersion
      || oneNumber(handle, "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'", 'count') !== sourceContract.tableCount) {
      throw new Error('A restored database failed validation. Existing data is unchanged.');
    }
    // quick_check evaluates stored CHECK expressions, so only run trusted SQL.
    if (!matchesBackupSchemaContract(schemaContract(handle), sourceContract, mobileBackupCrypto)) {
      throw new Error('A restored database does not match the verified app schema. Existing data is unchanged.');
    }
    if (!quickCheck(handle)) throw new Error('A restored database failed validation. Existing data is unchanged.');
  } finally { handle.close(); }
}

async function rollback(journal: RestoreJournalV1): Promise<void> {
  const io = fs();
  await rollbackRestoreFiles(journal, {
    exists: (path) => io.exists(path),
    remove: (path) => io.unlink(path),
    copy: (source, destination) => copyPathConfirmed(source, destination, 'rollback copy failed'),
  });
  for (const entry of journal.entries) {
    if (entry.existedBefore && entry.rollbackPath !== null
      && await io.hash(entry.targetPath, 'sha256') !== await io.hash(entry.rollbackPath, 'sha256')) {
      throw new Error('database rollback verification failed');
    }
  }
  if (journal.registryExistedBefore && journal.registryRollbackPath !== null
    && await io.hash(journal.registryTargetPath, 'sha256') !== await io.hash(journal.registryRollbackPath, 'sha256')) {
    throw new Error('registry rollback verification failed');
  }
}

async function rollbackAndMark(journal: RestoreJournalV1): Promise<void> {
  await rollback(journal);
  await writeMarkerConfirmed('rolled_back', journal.operationId);
}

async function cleanupJournal(journal: RestoreJournalV1): Promise<void> {
  const io = fs();
  await cleanupRestorePublication([
    operationMarkerPath('committed', journal.operationId),
    operationMarkerPath('rolled_back', journal.operationId),
    legacyMarkerPath('committed'),
    legacyMarkerPath('rolled_back'),
  ], [
    operationMarkerPath('applying', journal.operationId),
    legacyMarkerPath('applying'),
  ], async () => cleanupRestoreFiles(journal, {
    exists: (path) => io.exists(path),
    remove: (path) => io.unlink(path),
    copy: (source, destination) => copyPathConfirmed(source, destination, 'cleanup copy failed'),
  }), documentPath(RESTORE_JOURNAL_FILE), async (path) => removeConfirmed(
    path,
    path.endsWith(RESTORE_JOURNAL_FILE)
      ? 'Restore journal cleanup could not be confirmed. Athlete data stays closed.'
      : 'Restore marker cleanup could not be confirmed. Athlete data stays closed.',
  ));
}

export async function recoverInterruptedRestore(): Promise<boolean> {
  const io = fs();
  const journalPath = documentPath(RESTORE_JOURNAL_FILE);
  const journalPresent = await io.exists(journalPath);
  await sweepRestoreMetadata(journalPresent);
  if (!journalPresent) return false;
  let raw: unknown;
  try { raw = JSON.parse(asText(await io.readFile(journalPath, 'utf8'))) as unknown; }
  catch {
    // A pre-atomic build could die while directly writing the journal. With no
    // applying marker, no destructive step was authorized, so removing only
    // that unreadable preparation record is safe. Any applying marker keeps
    // recovery blocked because the operation identity cannot be proven.
    if (!(await hasPublishedApplyingMarker())) {
      await removeConfirmed(journalPath, 'Unreadable restore preparation metadata could not be removed. Athlete data stays closed.');
      await sweepRestoreMetadata(false);
      return false;
    }
    throw new Error('Restore recovery journal is unreadable. Existing files were not changed.');
  }
  const trustedDatabaseDirectory = databaseDirectory();
  const journal = validateRestoreJournal(raw, { documentDirectory: io.dirs.DocumentDir, databaseDirectory: trustedDatabaseDirectory });
  if (journal === null) {
    if (!(await hasPublishedApplyingMarker())) {
      await removeConfirmed(journalPath, 'Invalid restore preparation metadata could not be removed. Athlete data stays closed.');
      await sweepRestoreMetadata(false);
      return false;
    }
    throw new Error('Restore recovery journal is invalid. Existing files were not changed.');
  }
  try {
    return await executeInterruptedRestoreRecovery(
      journal,
      await readOperationMarker('applying', journal.operationId),
      await readOperationMarker('committed', journal.operationId),
      await readOperationMarker('rolled_back', journal.operationId),
      rollbackAndMark,
      cleanupJournal,
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'restore recovery markers are invalid') {
      throw new Error('Restore recovery markers are invalid. Recovery files were preserved and no data was opened.');
    }
    throw error;
  }
}

async function replaceAllData(incoming: BackupArchiveV1): Promise<void> {
  const io = fs();
  const current = await loadRegistry();
  const trustedDatabaseDirectory = databaseDirectory();
  const operationId = randomId();
  const registryTargetPath = `${io.dirs.DocumentDir}/${REGISTRY_FILE}`;
  const registryStagedPath = `${io.dirs.DocumentDir}/.ak-registry-${operationId}.new`;
  const registryRollbackPath = `${io.dirs.DocumentDir}/.ak-registry-${operationId}.old`;
  const allNames = [...new Set([...current.athletes.map((entry) => entry.dbName), ...incoming.registry.athletes.map((entry) => entry.dbName)])].sort();
  const incomingByName = new Map(incoming.databases.map((database) => [database.dbName, database]));
  // The hash each replaced database must have: the authenticated backup's own
  // hash, or — for a pre-upgrade backup — the hash of its verified,
  // forward-migrated staged copy.
  const replacementHashByName = new Map<string, string>();
  const entries: RestoreJournalEntry[] = [];
  const totalBytes = incoming.databases.reduce((sum, database) => sum + database.byteLength, 0);
  let registryExistedBefore = false;
  let journal: RestoreJournalV1 | null = null;
  let storeClosed = false;
  let committed = false;
  try {
    const sourceContract = archiveSchemaContract(incoming);
    if (sourceContract === null) {
      throw new Error('This backup uses a database version this app cannot restore. Existing data is unchanged.');
    }
    await requireWorkingSpace(replacementStorageRequirement(totalBytes));
    for (let index = 0; index < allNames.length; index += 1) {
      const name = allNames[index]!;
      const targetPath = `${trustedDatabaseDirectory}/${name}`;
      const stagedPath = incomingByName.has(name) ? `${trustedDatabaseDirectory}/.ak-incoming-${operationId}-${index}.db` : null;
      const rollbackPath = `${trustedDatabaseDirectory}/.ak-rollback-${operationId}-${index}.db`;
      const existedBefore = await io.exists(targetPath);
      entries.push({ targetPath, stagedPath, rollbackPath: existedBefore ? rollbackPath : null, existedBefore });
    }
    registryExistedBefore = await io.exists(registryTargetPath);
    journal = {
      version: 1, operationId, entries, registryTargetPath, registryStagedPath,
      registryRollbackPath: registryExistedBefore ? registryRollbackPath : null, registryExistedBefore,
    };
    await writeJournalConfirmed(journal);

    // The durable journal exists before any plaintext staging or rollback
    // copy, so a process death during preparation has a bounded cold-start
    // cleanup path and can never be mistaken for an in-progress replacement.
    for (const [index, entry] of entries.entries()) {
      if (entry.existedBefore && entry.rollbackPath !== null) {
        await copyPathConfirmed(
          entry.targetPath,
          entry.rollbackPath,
          'A database recovery copy could not be confirmed. Existing data is unchanged.',
        );
        if (await io.hash(entry.targetPath, 'sha256') !== await io.hash(entry.rollbackPath, 'sha256')) {
          throw new Error('A database recovery copy did not match its source. Existing data is unchanged.');
        }
      }
      const incomingSnapshot = incomingByName.get(allNames[index]!);
      if (entry.stagedPath !== null && incomingSnapshot !== undefined) {
        await io.writeFile(entry.stagedPath, incomingSnapshot.databaseBase64, 'base64');
        if ((await io.hash(entry.stagedPath, 'sha256')) !== incomingSnapshot.sha256Hex) throw new Error('A staged database did not match the authenticated backup. Existing data is unchanged.');
        await verifyStagedDatabase(entry.stagedPath, incomingSnapshot, sourceContract);
        if (sourceContract === CURRENT_BACKUP_SCHEMA_CONTRACT) {
          replacementHashByName.set(allNames[index]!, incomingSnapshot.sha256Hex);
        } else {
          // Supported pre-upgrade backup. Its original schema was just proved
          // exact; the forward migration runs on this isolated staged copy,
          // inside the journalled preparation and before the applying marker,
          // so no live database has been touched if it fails.
          await forwardMigrateIsolatedDatabase(
            entry.stagedPath,
            'A restored database could not be brought up to the current app schema. Existing data is unchanged.',
          );
          replacementHashByName.set(allNames[index]!, await io.hash(entry.stagedPath, 'sha256'));
        }
      }
    }
    if (registryExistedBefore) {
      await copyPathConfirmed(
        registryTargetPath,
        registryRollbackPath,
        'The registry recovery copy could not be confirmed. Existing data is unchanged.',
      );
      if (await io.hash(registryTargetPath, 'sha256') !== await io.hash(registryRollbackPath, 'sha256')) {
        throw new Error('The registry recovery copy did not match its source. Existing data is unchanged.');
      }
    }
    const incomingRegistry: AthleteRegistry = {
      ...incoming.registry,
      athletes: incoming.registry.athletes.map((athlete) => ({ ...athlete })),
    };
    await io.writeFile(registryStagedPath, serializeRegistry(incomingRegistry), 'utf8');
    if (!stagedRegistryMatches(asText(await io.readFile(registryStagedPath, 'utf8')), incomingRegistry)) {
      throw new Error('The staged athlete registry failed validation. Existing data is unchanged.');
    }
    await writeMarkerConfirmed('applying', operationId);
    closeStoreDatabaseForRestore();
    storeClosed = true;
    for (const [index, entry] of entries.entries()) {
      await removeIfPresent(entry.targetPath);
      if (entry.stagedPath !== null) {
        await movePathConfirmed(entry.stagedPath, entry.targetPath, 'Database replacement did not complete.');
        const expectedHash = replacementHashByName.get(allNames[index]!);
        if (expectedHash === undefined || await io.hash(entry.targetPath, 'sha256') !== expectedHash) {
          throw new Error('Database replacement did not match the authenticated backup.');
        }
      }
    }
    await removeIfPresent(registryTargetPath);
    await movePathConfirmed(registryStagedPath, registryTargetPath, 'Athlete registry replacement did not complete.');
    if (!stagedRegistryMatches(asText(await io.readFile(registryTargetPath, 'utf8')), incomingRegistry)) {
      throw new Error('Athlete registry replacement did not match the authenticated backup.');
    }
    await writeMarkerConfirmed('committed', operationId);
    committed = true;
    await cleanupJournal(journal);
  } catch (error) {
    if (committed) throw new RestoreRecoveryRequiredError(
      'Restore completed, but restart pikeMethods to verify and finish protected cleanup before using athlete data.',
    );
    if (journal !== null && storeClosed) {
      try {
        await rollbackAndMark(journal);
        await cleanupJournal(journal);
      } catch {
        // Preserve journal and rollback copies for deterministic cold-start
        // recovery. Deleting them here would turn an IO fault into data loss.
        throw new RestoreRecoveryRequiredError('Restore was interrupted. Restart pikeMethods to recover the earlier data.');
      }
    } else {
      for (const entry of entries) {
        if (entry.stagedPath !== null) await removeIfPresent(entry.stagedPath);
        if (entry.rollbackPath !== null) await removeIfPresent(entry.rollbackPath);
      }
      await removeIfPresent(registryStagedPath);
      if (registryExistedBefore) await removeIfPresent(registryRollbackPath);
      if (journal !== null) {
        try { await cleanupJournal(journal); }
        catch {
          throw new RestoreRecoveryRequiredError(
            'Restore preparation needs recovery. Restart pikeMethods before using athlete data.',
          );
        }
      } else {
        await sweepRestoreMetadata(false);
      }
    }
    throw error;
  }
}

/** Where an authenticated restore preview came from. Provenance is recorded
 * when the archive is authenticated, never inferred from its contents or ID. */
export type RestoreSource = 'portable_backup' | 'retained_recovery';

export interface RestorePreview {
  readonly backupId: string;
  readonly createdAt: string;
  readonly athleteNames: readonly string[];
  readonly databaseCount: number;
  readonly totalBytes: number;
  readonly replaceOnly: true;
  readonly source: RestoreSource;
}

interface BackupState {
  readonly status: 'idle' | 'working' | 'preview' | 'error' | 'success';
  readonly startupSafe: boolean | null;
  readonly message: string | null;
  readonly lastSuccessfulBackupAt: string | null;
  readonly recoveryAvailable: boolean;
  readonly preview: RestorePreview | null; readonly restoreRevision: number;
  initialize(): Promise<boolean>;
  createBackup(password: string): Promise<void>;
  chooseRestore(password: string): Promise<void>;
  reviewRecovery(password: string): Promise<void>;
  confirmRestore(password?: string): Promise<void>;
  cancelRestore(): void;
}

/** The single restore candidate a confirmation may use: an authenticated,
 * compatibility-checked archive and the source it was authenticated from. */
interface PendingRestore {
  readonly archive: BackupArchiveV1;
  readonly source: RestoreSource;
  readonly password: string;
}

let pendingRestore: PendingRestore | null = null;

/** Claimed synchronously, before any await, by every backup and restore action
 * so a second tap cannot start another KDF, picker, or replacement. */
let actionInFlight = false;

class RestoreRecoveryRequiredError extends Error {}

function restorePreview({ archive, source }: PendingRestore): RestorePreview {
  return {
    backupId: archive.backupId,
    createdAt: archive.createdAt,
    athleteNames: archive.registry.athletes.map((entry) => entry.name),
    databaseCount: archive.databases.length,
    totalBytes: archive.databases.reduce((sum, database) => sum + database.byteLength, 0),
    replaceOnly: true,
    source,
  };
}

async function actionCanProceed(
  state: BackupState,
  set: (partial: Partial<BackupState>) => void,
): Promise<boolean> {
  if (state.startupSafe !== true || !athleteDataBootAllowed()) {
    set({ status: 'error', message: 'Data recovery must finish before backup or restore actions can run.', preview: null });
    return false;
  }
  try {
    const io = fs();
    // A restore journal or an unreconciled recovery rotation needs startup recovery.
    if (await io.exists(documentPath(RESTORE_JOURNAL_FILE))
      || await io.exists(documentPath(RECOVERY_BACKUP_NEW_FILE))
      || await io.exists(documentPath(RECOVERY_BACKUP_PREVIOUS_FILE))) {
      revokeAthleteDataBoot();
      set({ startupSafe: false, status: 'error', message: 'Data recovery must finish before backup or restore actions can run.', preview: null });
      return false;
    }
    await sweepRestoreMetadata(false);
  } catch {
    revokeAthleteDataBoot();
    set({ startupSafe: false, status: 'error', message: 'Recovery cleanup could not be verified. Athlete data stays closed.', preview: null });
    return false;
  }
  return true;
}

export const useBackupStore = create<BackupState>((set, get) => ({
  status: 'idle', startupSafe: null, message: null, lastSuccessfulBackupAt: null, recoveryAvailable: false, preview: null, restoreRevision: 0,
  initialize: async () => {
    let releaseRecovery: (() => void) | null = null;
    try {
      revokeAthleteDataBoot();
      // Startup recovery can roll back the registry and databases and reconcile
      // recovery files, so it is exclusive with any mutation lease still settling.
      releaseRecovery = acquireDataMaintenanceLock('startup-recovery');
      await sweepAbandonedCacheEntries();
      await reconcileRecoveryPublication(
        recoveryPublicationIo(),
        recoveryPublicationPaths(),
        isWellFormedBackupContainer,
        await fs().exists(documentPath(RESTORE_JOURNAL_FILE)),
      );
      const rolledBack = await recoverInterruptedRestore();
      set({
        startupSafe: true,
        lastSuccessfulBackupAt: await readLastSuccess(),
        recoveryAvailable: (await retainedRecoveryCandidates()).length > 0,
        status: rolledBack ? 'success' : 'idle', restoreRevision: rolledBack ? get().restoreRevision + 1 : get().restoreRevision,
        message: rolledBack ? 'An interrupted restore was rolled back. Your earlier data is available.' : null,
      });
      return true;
    } catch (error) {
      set({
        startupSafe: false,
        status: 'error',
        message: error instanceof BackupCacheCleanupError
          ? error.message
          : 'Restore recovery needs attention. Athlete data stays closed to protect the recovery files.',
      });
      return false;
    } finally {
      releaseRecovery?.();
    }
  },
  createBackup: async (password) => {
    if (actionInFlight || get().status === 'working') return;
    actionInFlight = true;
    set({ status: 'working', message: 'Creating an encrypted snapshot…', preview: null });
    pendingRestore = null;
    let workDirectory: string | null = null;
    let encryptedPath: string | null = null;
    let exportDirectory: string | null = null;
    let releaseMaintenance: (() => void) | null = null;
    try {
      if (!(await actionCanProceed(get(), set))) return;
      releaseMaintenance = acquireDataMaintenanceLock('encrypted-backup');
      closeStoreDatabaseForRestore();
      const created = await createEncryptedBytes(password, get().lastSuccessfulBackupAt);
      workDirectory = created.workDirectory;
      await ensurePlaintextSnapshotsRemoved(workDirectory);
      workDirectory = null;
      const fileName = backupFileNameFor(new Date());
      // iOS saves under the SOURCE file's name (the picker's fileName is
      // Android-only), so the staged file carries the person-facing name inside
      // a private, uniquely named directory that is removed afterwards.
      exportDirectory = `${fs().dirs.CacheDir}/ak-portable-${randomId()}`;
      await fs().mkdir(exportDirectory);
      encryptedPath = `${exportDirectory}/${fileName}`;
      await fs().writeFile(encryptedPath, created.text, 'utf8');
      const saved = await pickerSave(encryptedPath, fileName);
      if (!saved) throw new Error('The system storage provider did not confirm the file was saved.');
      const completedAt = new Date().toISOString();
      await writeLastSuccess(completedAt);
      set({ status: 'success', message: 'Encrypted backup saved to the location you chose. Keep a copy off this phone.', lastSuccessfulBackupAt: completedAt });
    } catch (error) {
      const picker = require('@react-native-documents/picker') as typeof import('@react-native-documents/picker');
      const cancelled = picker.isErrorWithCode(error) && error.code === picker.errorCodes.OPERATION_CANCELED;
      set({ status: cancelled ? 'idle' : 'error', message: cancelled ? 'Backup cancelled. Nothing was saved.' : error instanceof Error ? error.message : 'Backup could not be created.' });
    } finally {
      try {
        if (encryptedPath !== null) await removeIfPresent(encryptedPath);
        if (exportDirectory !== null) await removeIfPresent(exportDirectory);
        if (workDirectory !== null) await removeIfPresent(workDirectory);
        if (releaseMaintenance !== null) {
          releaseMaintenance();
          restartStoreAfterRestore();
        }
      } finally { actionInFlight = false; }
    }
  },
  chooseRestore: async (password) => {
    if (actionInFlight || get().status === 'working') return;
    actionInFlight = true;
    pendingRestore = null;
    set({ status: 'working', message: 'Opening encrypted backup…', preview: null });
    let localPath: string | null = null;
    try {
      if (!(await actionCanProceed(get(), set))) return;
      localPath = await pickerOpen();
      if (localPath === null) { set({ status: 'idle', message: 'Restore cancelled. Your data is unchanged.' }); return; }
      validatePortableBackupFileSize((await fs().stat(localPath)).size);
      const opened = await openBackup(asText(await fs().readFile(localPath, 'utf8')), password, mobileBackupCrypto);
      if (!opened.ok) throw new Error(opened.message);
      const decision = decideRestore('replace', opened.archive, RESTORE_COMPATIBILITY);
      if (!decision.ok) throw new Error(decision.message);
      const pending: PendingRestore = { archive: opened.archive, source: 'portable_backup', password };
      pendingRestore = pending;
      set({ status: 'preview', message: 'Review this backup before replacing data.', preview: restorePreview(pending) });
    } catch (error) {
      pendingRestore = null;
      set({ status: 'error', message: error instanceof Error ? error.message : 'Backup could not be opened.', preview: null });
    } finally {
      try { if (localPath !== null) await removeIfPresent(localPath); }
      finally { actionInFlight = false; }
    }
  },
  reviewRecovery: async (password) => {
    if (actionInFlight || get().status === 'working') return;
    actionInFlight = true;
    pendingRestore = null;
    set({ status: 'working', message: 'Opening protected data recovery…', preview: null });
    try {
      if (!(await actionCanProceed(get(), set))) return;
      const candidates = await retainedRecoveryCandidates();
      if (candidates.length === 0) {
        set({ recoveryAvailable: false });
        throw new Error('No previous data recovery is available.');
      }
      // PR #18 review: startup cannot prove which complete container is authentic,
      // so every candidate it preserved is tried here, in a fixed order, and the
      // first one the password authenticates is used. No recovery file changes.
      let opened: Awaited<ReturnType<typeof openBackup>> | null = null;
      for (const candidatePath of candidates) {
        try { validatePortableBackupFileSize((await fs().stat(candidatePath)).size); }
        catch (error) {
          if (error instanceof BackupContractError) continue;
          throw error;
        }
        const attempt = await openBackup(asText(await fs().readFile(candidatePath, 'utf8')), password, mobileBackupCrypto);
        if (attempt.ok) {
          opened = attempt;
          break;
        }
      }
      if (opened === null || !opened.ok) throw new Error('Previous data recovery could not be opened. Check the password from the previous restore.');
      const decision = decideRestore('replace', opened.archive, RESTORE_COMPATIBILITY);
      if (!decision.ok) throw new Error('Previous data recovery is not compatible with this app version.');
      const pending: PendingRestore = { archive: opened.archive, source: 'retained_recovery', password };
      pendingRestore = pending;
      set({
        status: 'preview',
        message: 'Review the previous data recovery before replacing current data.',
        preview: restorePreview(pending),
      });
    } catch (error) {
      pendingRestore = null;
      set({
        status: 'error',
        message: error instanceof Error ? error.message : 'Previous data recovery could not be opened.',
        preview: null,
      });
    } finally {
      actionInFlight = false;
    }
  },
  confirmRestore: async (_password) => {
    const pending = pendingRestore;
    if (actionInFlight || pending === null || get().status !== 'preview') return;
    actionInFlight = true;
    const restorePassword = pending.password;
    const usesRetainedRecovery = pending.source === 'retained_recovery';
    set({
      status: 'working',
      message: usesRetainedRecovery ? 'Replacing all athlete data…' : 'Creating and verifying a recovery backup…',
    });
    let recoveryWork: string | null = null;
    let releaseMaintenance: (() => void) | null = null;
    let safeToRestart = true; let dataReplaced = false;
    try {
      if (!(await actionCanProceed(get(), set))) {
        pendingRestore = null;
        return;
      }
      try {
        releaseMaintenance = acquireDataMaintenanceLock('encrypted-restore');
      } catch (error) {
        set({
          status: 'preview',
          message: error instanceof Error ? error.message : 'Athlete data is still being saved or opened. Try again in a moment.',
        });
        return;
      }
      revokeAthleteDataBoot();
      closeStoreDatabaseForRestore();
      if (!usesRetainedRecovery) {
        // A portable restore may supersede the retained recovery only after this
        // current-data recovery is sealed, authenticated, and durably retained.
        const recovery = await createEncryptedBytes(restorePassword, get().lastSuccessfulBackupAt);
        recoveryWork = recovery.workDirectory;
        await ensurePlaintextSnapshotsRemoved(recoveryWork);
        recoveryWork = null;
        await publishRecoveryBackup(recoveryPublicationIo(), recoveryPublicationPaths(), recovery.text, async (text) => {
          const opened = await openBackup(text, restorePassword, mobileBackupCrypto);
          return opened.ok ? opened.archive.backupId : null;
        });
        set({ recoveryAvailable: true });
        set({ status: 'working', message: 'Recovery backup verified. Replacing all athlete data…' });
      }
      // A retained previous-data recovery is the undo point being used: it is
      // never rewritten or superseded, and no replacement undo point is created.
      await replaceAllData(pending.archive);
      dataReplaced = true; pendingRestore = null;
      set({ status: 'success', message: 'Restore complete. All athlete data was replaced from the backup.', preview: null, restoreRevision: get().restoreRevision + 1 });
    } catch (error) {
      pendingRestore = null;
      safeToRestart = !(error instanceof RestoreRecoveryRequiredError || error instanceof RecoveryPublicationUnresolvedError);
      if (!safeToRestart) revokeAthleteDataBoot();
      set({
        startupSafe: safeToRestart ? get().startupSafe : false,
        status: 'error',
        message: error instanceof Error ? error.message : 'Restore failed. Earlier data was recovered.',
        preview: null,
      });
    } finally {
      if (releaseMaintenance !== null) pendingRestore = null;
      try {
        if (recoveryWork !== null) await removeIfPresent(recoveryWork);
        if (releaseMaintenance !== null) releaseMaintenance();
        if (releaseMaintenance !== null && safeToRestart) {
          if (await fs().exists(documentPath(RESTORE_JOURNAL_FILE))) {
            revokeAthleteDataBoot();
            set({ startupSafe: false, status: 'error', message: 'Data recovery must finish before athlete data can reopen.' });
          } else {
            authorizeAthleteDataBoot();
            restartStoreAfterRestore({ clearSessionPins: dataReplaced });
          }
        }
      } finally { actionInFlight = false; }
    }
  },
  cancelRestore: () => {
    // An in-flight action has already captured what it needs; cancelling must
    // not relabel it or re-enable controls while it runs.
    if (actionInFlight) return;
    pendingRestore = null;
    if (get().startupSafe !== true || !athleteDataBootAllowed()) {
      set({ status: 'error', message: 'Data recovery must finish before backup or restore actions can run.', preview: null });
      return;
    }
    set({ status: 'idle', message: 'Restore cancelled. Your data is unchanged.', preview: null });
  },
}));
