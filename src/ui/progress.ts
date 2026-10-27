import * as p from "@clack/prompts";
import pc from "picocolors";
import { symbols } from "./theme";

export interface ProgressStep {
  name: string;
  run: () => Promise<string | void>;
}

export async function executeInitSteps(
  steps: ProgressStep[],
  isInteractive: boolean = true
): Promise<void> {
  const s = p.spinner();

  for (const step of steps) {
    if (isInteractive) {
      s.start(`Setting up ${step.name.toLowerCase()}...`);
    }
    try {
      const detail = await step.run();
      const formatted = detail
        ? `${step.name.padEnd(28)} ${pc.dim(detail)}`
        : step.name;
      if (isInteractive) {
        s.stop(formatted);
      } else {
        console.log(`${symbols.check} ${formatted}`);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (isInteractive) {
        s.error(pc.red(`Failed to ${step.name.toLowerCase()}: ${errMsg}`));
        p.cancel(pc.dim("Setup aborted."));
      } else {
        console.error(`${symbols.cross} Failed to ${step.name.toLowerCase()}: ${errMsg}`);
      }
      throw err;
    }
  }
}
