import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface HandoffRequest {
  installerPath: string;
  userDataPath: string;
  currentExePath: string;
  portableExecutablePath: string | null;
  fromVersion: string;
  toVersion: string;
  helperScriptPath: string;
}

export interface DeltaHandoffRequest {
  transactionPath: string;
  userDataPath: string;
  currentExePath: string;
  fromVersion: string;
  toVersion: string;
  helperScriptPath: string;
}

export interface HandoffResult {
  ok: boolean;
  error?: string;
}

async function copyRunnerScript(helperScriptPath: string, userDataPath: string): Promise<string> {
  const updatesDir = join(userDataPath, 'updates');
  await mkdir(updatesDir, { recursive: true });
  const runnerPath = join(updatesDir, 'runner-apply-update.ps1');
  await copyFile(helperScriptPath, runnerPath);
  return runnerPath;
}

export async function launchWindowsInstallerHandoff(req: HandoffRequest): Promise<HandoffResult> {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      error: 'Automatic in-place installation is supported on Windows desktop builds only.',
    };
  }

  if (!existsSync(req.installerPath)) {
    return { ok: false, error: 'Verified update package is missing on disk.' };
  }
  if (!existsSync(req.helperScriptPath)) {
    return { ok: false, error: 'Updater helper script (apply-update.ps1) is missing.' };
  }

  const isPortable = Boolean(req.portableExecutablePath);
  const targetExePath = isPortable ? (req.portableExecutablePath as string) : req.currentExePath;
  const resultPath = join(req.userDataPath, 'updates', 'last-update-result.json');
  const pendingPath = join(req.userDataPath, 'updates', 'pending-update.json');
  const runnerPath = await copyRunnerScript(req.helperScriptPath, req.userDataPath);

  await writeFile(
    pendingPath,
    JSON.stringify(
      {
        mode: isPortable ? 'portable' : 'nsis',
        fromVersion: req.fromVersion,
        toVersion: req.toVersion,
        installerPath: req.installerPath,
        targetExePath,
        startedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );

  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      runnerPath,
      '-ParentPid',
      String(process.pid),
      '-InstallerPath',
      req.installerPath,
      '-Mode',
      isPortable ? 'portable' : 'nsis',
      '-TargetExePath',
      targetExePath,
      '-ResultPath',
      resultPath,
      '-FromVersion',
      req.fromVersion,
      '-ToVersion',
      req.toVersion,
    ],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }
  );
  child.unref();

  return { ok: true };
}

/**
 * Copies apply-update.ps1 into %APPDATA% before spawning so the installed copy inside
 * resources/updater/ is unlocked and can itself be delta-patched safely.
 */
export async function launchWindowsDeltaHandoff(req: DeltaHandoffRequest): Promise<HandoffResult> {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      error: 'Automatic in-place delta installation is supported on Windows desktop builds only.',
    };
  }

  if (!existsSync(req.transactionPath)) {
    return { ok: false, error: 'Verified delta transaction plan is missing on disk.' };
  }
  if (!existsSync(req.helperScriptPath)) {
    return { ok: false, error: 'Updater helper script (apply-update.ps1) is missing.' };
  }

  const resultPath = join(req.userDataPath, 'updates', 'last-update-result.json');
  const pendingPath = join(req.userDataPath, 'updates', 'pending-update.json');
  const runnerPath = await copyRunnerScript(req.helperScriptPath, req.userDataPath);

  await writeFile(
    pendingPath,
    JSON.stringify(
      {
        mode: 'delta',
        fromVersion: req.fromVersion,
        toVersion: req.toVersion,
        transactionPath: req.transactionPath,
        targetExePath: req.currentExePath,
        startedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );

  const child = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      runnerPath,
      '-ParentPid',
      String(process.pid),
      '-Mode',
      'delta',
      '-TransactionPath',
      req.transactionPath,
      '-TargetExePath',
      req.currentExePath,
      '-ResultPath',
      resultPath,
      '-FromVersion',
      req.fromVersion,
      '-ToVersion',
      req.toVersion,
    ],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }
  );
  child.unref();

  return { ok: true };
}
