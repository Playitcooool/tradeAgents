import { execFile } from "node:child_process";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const LAUNCH_AGENT_LABEL = "com.tradeagents.scheduler";

function xml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export interface LaunchAgentInstallOptions {
  projectDir: string;
  nodeExecutable?: string;
  entrypoint?: string;
  cliArgs?: string[];
  configDir?: string;
  launchAgentsDir?: string;
  load?: boolean;
}

export interface LaunchAgentStatus {
  label: typeof LAUNCH_AGENT_LABEL;
  plistPath: string;
  installed: boolean;
  loaded: boolean;
  details?: string;
}

export function launchAgentPath(launchAgentsDir = join(homedir(), "Library", "LaunchAgents")): string {
  return join(launchAgentsDir, `${LAUNCH_AGENT_LABEL}.plist`);
}

export function renderLaunchAgentPlist(options: LaunchAgentInstallOptions): string {
  const projectDir = resolve(options.projectDir);
  const nodeExecutable = options.nodeExecutable ?? process.execPath;
  const entrypoint = options.entrypoint ?? join(projectDir, "dist", "cli.js");
  const args = [nodeExecutable, entrypoint, ...(options.cliArgs ?? ["daemon", "start"])];
  const configDir = options.configDir;
  const logsDir = configDir ?? join(homedir(), ".config", "tradeagents");
  const array = args.map((arg) => `      <string>${xml(arg)}</string>`).join("\n");
  const environment = configDir
    ? `
    <key>EnvironmentVariables</key>
    <dict>
      <key>TRADEAGENTS_CONFIG_DIR</key>
      <string>${xml(configDir)}</string>
    </dict>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${LAUNCH_AGENT_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
${array}
    </array>
    <key>WorkingDirectory</key>
    <string>${xml(projectDir)}</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>${environment}
    <key>StandardOutPath</key>
    <string>${xml(join(logsDir, "scheduler.stdout.log"))}</string>
    <key>StandardErrorPath</key>
    <string>${xml(join(logsDir, "scheduler.stderr.log"))}</string>
  </dict>
</plist>
`;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function launchDomain(): string {
  return `gui/${process.getuid?.() ?? 501}`;
}

export async function installLaunchAgent(
  options: LaunchAgentInstallOptions,
): Promise<LaunchAgentStatus> {
  if (process.platform !== "darwin") {
    throw new Error("LaunchAgent installation is supported only on macOS");
  }
  const plistPath = launchAgentPath(options.launchAgentsDir);
  await mkdir(dirname(plistPath), { recursive: true, mode: 0o700 });
  if (options.configDir) await mkdir(options.configDir, { recursive: true, mode: 0o700 });
  await writeFile(plistPath, renderLaunchAgentPlist(options), { mode: 0o600 });
  if (options.load ?? true) {
    await execFileAsync("/bin/launchctl", ["bootout", launchDomain(), plistPath]).catch(
      () => undefined,
    );
    await execFileAsync("/bin/launchctl", ["bootstrap", launchDomain(), plistPath]);
  }
  return launchAgentStatus(options.launchAgentsDir);
}

export async function launchAgentStatus(
  launchAgentsDir?: string,
): Promise<LaunchAgentStatus> {
  const plistPath = launchAgentPath(launchAgentsDir);
  const installed = await exists(plistPath);
  try {
    const { stdout } = await execFileAsync("/bin/launchctl", [
      "print",
      `${launchDomain()}/${LAUNCH_AGENT_LABEL}`,
    ]);
    return {
      label: LAUNCH_AGENT_LABEL,
      plistPath,
      installed,
      loaded: true,
      details: stdout.trim(),
    };
  } catch {
    return { label: LAUNCH_AGENT_LABEL, plistPath, installed, loaded: false };
  }
}

export async function removeLaunchAgent(launchAgentsDir?: string): Promise<LaunchAgentStatus> {
  if (process.platform !== "darwin") {
    throw new Error("LaunchAgent removal is supported only on macOS");
  }
  const plistPath = launchAgentPath(launchAgentsDir);
  if (await exists(plistPath)) {
    await execFileAsync("/bin/launchctl", ["bootout", launchDomain(), plistPath]).catch(
      () => undefined,
    );
    await unlink(plistPath);
  }
  return launchAgentStatus(launchAgentsDir);
}

export async function readInstalledLaunchAgent(launchAgentsDir?: string): Promise<string | null> {
  const plistPath = launchAgentPath(launchAgentsDir);
  return (await exists(plistPath)) ? readFile(plistPath, "utf8") : null;
}
