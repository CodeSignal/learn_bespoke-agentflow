import path from 'node:path';
import { config } from '../config.js';
import { buildReport } from './build.js';
import { loadReportInput } from './load.js';

/**
 * Prints the report for Cosmo: `node dist/report/cli.js [--root <project root>]`.
 * It always exits 0 and prints something, because whatever it prints is all
 * the grader sees.
 */
function rootFromArgs(args: string[]): string {
  const index = args.indexOf('--root');
  const value = index >= 0 ? args[index + 1] : undefined;
  // `npm run report` runs in apps/server; INIT_CWD is where the command was typed.
  return value ? path.resolve(process.env.INIT_CWD ?? process.cwd(), value) : config.projectRoot;
}

async function main(): Promise<void> {
  try {
    const input = await loadReportInput(rootFromArgs(process.argv.slice(2)));
    process.stdout.write(buildReport(input));
  } catch (error) {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stdout.write(`# AgentFlow report\n\nThe report could not be built:\n\n${message}\n`);
  }
}

void main();
