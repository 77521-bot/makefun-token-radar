// Token Launch Radar — entry point.
//
// Reads the sealed DefiLlama snapshot, scores every pre-token protocol with the
// model in lib/model.ts, and writes the hand-in under the output directory:
// board.json (the ranked board), dashboard/ (the static page plus its data.js),
// screenshots/ and dossier.json (built with the vendored make.fun library).
//
// Usage: node main.ts [--input <snapshot.json|dir>] [--output <dir>]
// The output directory falls back to $MAKEFUN_OUTPUT_DIR, then /output.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, dataScript, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));

function readArg(flag: string): string | null {
  const argv = process.argv.slice(2);
  const at = argv.indexOf(flag);
  if (at >= 0 && argv[at + 1] !== undefined) return argv[at + 1]!;
  const eq = argv.find((a) => a.startsWith(`${flag}=`));
  return eq === undefined ? null : eq.slice(flag.length + 1);
}

function snapshotPath(): string {
  const given = readArg('--input') ?? '/input/snapshot.json';
  return given.endsWith('.json') ? given : join(given, 'snapshot.json');
}

function outputDir(): string {
  return readArg('--output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
}

function copyTree(from: string, to: string): string[] {
  const copied: string[] = [];
  if (!existsSync(from)) return copied;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

interface BoardRowOut {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

/** Refuse to write a board the sealed gate would reject; returns the problem or null. */
function boardProblem(boardRows: BoardRowOut[], snapshot: Snapshot): string | null {
  if (boardRows.length < 100 || boardRows.length > 4000) return `row count ${boardRows.length} outside 100..4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const sorted = [...boardRows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    if (r.rank !== i + 1) return `rank ${r.rank} at position ${i + 1}`;
    if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.name.trim().length === 0) return `empty name for ${r.slug}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) {
      return `implied value out of range for ${r.slug}`;
    }
    if (i > 0 && r.implied_value_usd > sorted[i - 1]!.implied_value_usd) return `values rise at rank ${r.rank}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm step count for ${r.slug}`;
    for (const s of r.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `farm step length ${len} for ${r.slug}`;
    }
  }
  if (new Set(boardRows.map((r) => r.implied_value_usd)).size < 2) return 'all implied values equal';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  }
  return null;
}

function main(): void {
  const input = snapshotPath();
  if (!existsSync(input)) {
    process.stderr.write(`radar: snapshot not found at ${input}\n`);
    process.exit(2);
  }
  const snapshot = JSON.parse(readFileSync(input, 'utf8')) as Snapshot;
  const { rows, fit, odds, overall_odds, coverage } = buildBoard(snapshot);

  const out = outputDir();
  mkdirSync(out, { recursive: true });

  const boardRows: BoardRowOut[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));
  const problem = boardProblem(boardRows, snapshot);
  if (problem !== null) {
    process.stderr.write(`radar: refusing to write an invalid board: ${problem}\n`);
    process.exit(1);
  }
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: boardRows }, null, 1)}\n`);

  copyTree(join(root, 'dashboard'), join(out, 'dashboard'));
  // Note: snapshot.source names an https endpoint, and no dashboard file may
  // carry a network address, so the payload deliberately omits it.
  const payload = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    coverage,
    model: { fit, odds_buckets: odds, overall_odds },
    rows,
  };
  writeFileSync(join(out, 'dashboard', 'data.js'), dataScript(payload));

  const shots = copyTree(join(root, 'screenshots'), join(out, 'screenshots'));
  if (shots.length < 3) {
    process.stderr.write(`radar: expected 3 screenshots in screenshots/, found ${shots.length}\n`);
    process.exit(1);
  }

  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, 'dossier.json'), dossier);

  process.stdout.write(
    `radar: ${coverage.total} protocols | ${coverage.with_token} with token | ${coverage.tokenless} tokenless | ` +
      `${coverage.excluded} excluded | ${coverage.board_rows} board rows | watchlist ${coverage.watchlist_covered}/${coverage.watchlist_size}\n`,
  );
  process.stdout.write(`radar: fit n=${fit.sample_size} slope=${fit.regression_slope.toFixed(4)} R2=${fit.regression_r2.toFixed(4)}\n`);
  const top = rows[0];
  if (top) process.stdout.write(`radar: top row #1 ${top.slug} at $${top.implied_value_usd} implied (odds ${(top.launch_odds * 100).toFixed(0)}%)\n`);
  process.stdout.write(`radar: dossier.json is ${Buffer.byteLength(dossier)} bytes (gate cap 1.5 MiB)\n`);
}

main();
