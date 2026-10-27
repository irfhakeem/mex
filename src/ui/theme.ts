import * as os from "node:os";
import pc from "picocolors";

export function isUnicodeSupported(): boolean {
  if (process.platform !== "win32") {
    return process.env.TERM !== "linux"; // Linux console doesn't support unicode
  }
  return (
    Boolean(process.env.CI) ||
    Boolean(process.env.WT_SESSION) || // Windows Terminal
    Boolean(process.env.TERMINUS_SUBLIME) ||
    process.env.ConEmuTask === "{cmd::Cmder}" ||
    process.env.TERM_PROGRAM === "Terminus-Sublime" ||
    process.env.TERM_PROGRAM === "vscode" ||
    process.env.TERM === "xterm-256color" ||
    process.env.TERM === "alacritty" ||
    process.env.TERMINAL_EMULATOR === "JetBrains-JediTerm"
  );
}

const unicode = isUnicodeSupported();

export const figures = {
  check: unicode ? "✔" : "√",
  cross: unicode ? "✖" : "×",
  step: unicode ? "◆" : "*",
  rail: unicode ? "│" : "|",
  corner: unicode ? "└" : "+",
  branch: unicode ? "├" : "+",
  diamond: unicode ? "◇" : "o",
  bullet: unicode ? "•" : "-",
};

export const symbols = {
  check: pc.green(figures.check),
  cross: pc.red(figures.cross),
  step: pc.cyan(figures.step),
  rail: pc.dim(figures.rail),
  corner: pc.dim(figures.corner),
  branch: pc.dim(figures.branch),
  diamond: pc.dim(figures.diamond),
  bullet: pc.dim(figures.bullet),
};

export function shortenPath(
  filePath: string,
  homeDir: string = os.homedir()
): string {
  if (!homeDir) return filePath;
  if (filePath === homeDir) return "~";
  const prefix = homeDir.endsWith("/") ? homeDir : `${homeDir}/`;
  if (filePath.startsWith(prefix)) {
    return `~/${filePath.slice(prefix.length)}`;
  }
  return filePath;
}

export function maskSecret(secret?: string): string {
  if (!secret || secret.trim().length === 0) {
    return "not set";
  }
  const s = secret.trim();
  if (s.length < 16) {
    return "********";
  }
  return `${s.slice(0, 8)}****${s.slice(-4)}`;
}

export { pc };
