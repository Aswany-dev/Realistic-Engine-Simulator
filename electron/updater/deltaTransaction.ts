import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DeltaTransactionPlan } from '../../src/shared/deltaTypes';
import { validateRelativeInstallPath } from '../../src/shared/updateSecurity';
import { computeFileSha256 } from './verifier';

export interface DeltaTransactionHooks {
  /** Optional fault-injection hook for automated rollback testing. */
  onBeforeFileApply?: (relativePath: string, index: number) => void | Promise<void>;
}

export interface DeltaTransactionResult {
  ok: boolean;
  rolledBack: boolean;
  appliedFiles: number;
  deletedFiles: number;
  error?: string;
}

/**
 * Applies a pre-verified DeltaTransactionPlan atomically with backup and automatic rollback.
 * Mirrors the exact transaction semantics executed on Windows by apply-update.ps1.
 */
export async function executeDeltaTransaction(
  plan: DeltaTransactionPlan,
  hooks?: DeltaTransactionHooks
): Promise<DeltaTransactionResult> {
  const stagedDir = join(plan.stagingRoot, 'staged');
  const backedUp: string[] = [];
  const newlyAdded: string[] = [];

  // Pre-verify every staged file before touching installDir
  for (const file of plan.replaceFiles) {
    const clean = validateRelativeInstallPath(file.relativePath);
    if (!clean) {
      return { ok: false, rolledBack: false, appliedFiles: 0, deletedFiles: 0, error: `Unsafe path: ${file.relativePath}` };
    }
    const stagedPath = join(stagedDir, clean);
    if (!existsSync(stagedPath)) {
      return { ok: false, rolledBack: false, appliedFiles: 0, deletedFiles: 0, error: `Staged file missing: ${clean}` };
    }
    const hash = await computeFileSha256(stagedPath);
    if (hash !== file.expectedSha256.toLowerCase()) {
      return {
        ok: false,
        rolledBack: false,
        appliedFiles: 0,
        deletedFiles: 0,
        error: `Staged file hash mismatch before commit: ${clean}`,
      };
    }
  }

  for (const delRel of plan.deleteFiles) {
    if (!validateRelativeInstallPath(delRel)) {
      return { ok: false, rolledBack: false, appliedFiles: 0, deletedFiles: 0, error: `Unsafe delete path: ${delRel}` };
    }
  }

  await rm(plan.backupDir, { recursive: true, force: true });
  await mkdir(plan.backupDir, { recursive: true });

  // Step 5: Back up every existing file that will be replaced or deleted
  const backupTargets = new Set<string>([
    ...plan.replaceFiles.map((f) => f.relativePath),
    ...plan.deleteFiles,
  ]);

  for (const relPath of backupTargets) {
    const clean = validateRelativeInstallPath(relPath)!;
    const targetPath = join(plan.installDir, clean);
    if (existsSync(targetPath)) {
      const backupPath = join(plan.backupDir, clean);
      await mkdir(dirname(backupPath), { recursive: true });
      await copyFile(targetPath, backupPath);
      backedUp.push(clean);
    } else if (plan.replaceFiles.some((f) => f.relativePath === clean)) {
      newlyAdded.push(clean);
    }
  }

  // Step 6: Commit staged files and remove obsolete files
  let appliedCount = 0;
  let deletedCount = 0;
  try {
    for (let i = 0; i < plan.replaceFiles.length; i++) {
      const file = plan.replaceFiles[i];
      const clean = validateRelativeInstallPath(file.relativePath)!;
      await hooks?.onBeforeFileApply?.(clean, i);

      const stagedPath = join(stagedDir, clean);
      const targetPath = join(plan.installDir, clean);
      await mkdir(dirname(targetPath), { recursive: true });
      await copyFile(stagedPath, targetPath);

      const writtenHash = await computeFileSha256(targetPath);
      if (writtenHash !== file.expectedSha256.toLowerCase()) {
        throw new Error(`Post-write verification failed for ${clean}`);
      }
      appliedCount++;
    }

    for (const delRel of plan.deleteFiles) {
      const clean = validateRelativeInstallPath(delRel)!;
      const targetPath = join(plan.installDir, clean);
      if (existsSync(targetPath)) {
        await unlink(targetPath);
        deletedCount++;
      }
    }

    await rm(plan.backupDir, { recursive: true, force: true }).catch(() => undefined);
    await rm(plan.stagingRoot, { recursive: true, force: true }).catch(() => undefined);

    return { ok: true, rolledBack: false, appliedFiles: appliedCount, deletedFiles: deletedCount };
  } catch (err) {
    // Step 8: Automatic transactional rollback
    for (const relPath of backedUp) {
      const backupPath = join(plan.backupDir, relPath);
      const targetPath = join(plan.installDir, relPath);
      if (existsSync(backupPath)) {
        await mkdir(dirname(targetPath), { recursive: true }).catch(() => undefined);
        await copyFile(backupPath, targetPath).catch(() => undefined);
      }
    }
    for (const relPath of newlyAdded) {
      await unlink(join(plan.installDir, relPath)).catch(() => undefined);
    }
    await rm(plan.backupDir, { recursive: true, force: true }).catch(() => undefined);

    return {
      ok: false,
      rolledBack: true,
      appliedFiles: appliedCount,
      deletedFiles: deletedCount,
      error: err instanceof Error ? err.message : 'Transactional update failed and was rolled back.',
    };
  }
}
