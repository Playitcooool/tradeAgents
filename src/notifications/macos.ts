import { spawn } from "node:child_process";

export interface NotificationOptions {
  title?: string;
  subtitle?: string;
  suppressed?: boolean;
}

function appleScriptString(value: string): string {
  return JSON.stringify(value.replaceAll("\u0000", ""));
}

export async function notifyMacOS(
  message: string,
  options: NotificationOptions = {},
): Promise<boolean> {
  if (
    options.suppressed ||
    process.env["TRADEAGENTS_SUPPRESS_NOTIFICATIONS"] === "1" ||
    process.platform !== "darwin"
  ) {
    return false;
  }

  const title = options.title ?? "TradeAgents";
  const subtitle = options.subtitle
    ? ` subtitle ${appleScriptString(options.subtitle)}`
    : "";
  const script = `display notification ${appleScriptString(message)} with title ${appleScriptString(title)}${subtitle}`;

  await new Promise<void>((resolve, reject) => {
    const child = spawn("/usr/bin/osascript", ["-e", script], {
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`osascript exited with code ${String(code)}`));
    });
  });
  return true;
}
