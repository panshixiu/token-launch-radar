// Token Radar: turn the sealed DefiLlama snapshot into a ranked board and a dashboard.
//
// The program reads one snapshot, scores every pre-token protocol with the model in
// lib/model.ts, and writes everything the gate and the judge read: board.json, data.js,
// a copy of dashboard/ and screenshots/, and dossier.json from vendor/makefun-board.ts.
// It uses only the Node standard library, takes no network, and writes the same bytes on
// every run: the board is sorted by implied value with the slug as the tie-break, and the
// dossier is built from the output directory only after everything else is in place.
//
// Local run:   MAKEFUN_OUTPUT_DIR=out node main.ts --input <path/to/snapshot.json>
// Grading run: node main.ts            (reads /input/snapshot.json, writes /output)

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { boardIssue, buildRadar, dataScript, parseSnapshot } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

/** The directory this file lives in: dashboard/ and screenshots/ are copied out of it. */
const repoRoot = fileURLToPath(new URL(".", import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const DOSSIER_TEXT_BYTES = 65_536;
const SHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Stop with a message on stderr and the given exit code. */
function fail(message: string, code: number): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/** The value after a --name value flag, or after --name=value, or the fallback. */
function flagValue(argv: string[], name: string, fallback: string): string {
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const joined = argv.find((a) => a.startsWith(`--${name}=`));
  if (joined !== undefined) return joined.slice(name.length + 3);
  return fallback;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith(".")) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** Read the board back and confirm it is the board the model just scored. */
function verifyBoard(path: string, rows: number): void {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail("the board file is not a JSON object", 1);
  }
  const listed = (parsed as Record<string, unknown>).rows;
  if (!Array.isArray(listed) || listed.length !== rows) {
    fail(`the board file holds ${Array.isArray(listed) ? listed.length : "no"} rows, not ${rows}`, 1);
  }
  for (let i = 1; i < listed.length; i++) {
    const prev = listed[i - 1] as { implied_value_usd: number };
    const cur = listed[i] as { implied_value_usd: number };
    if (cur.implied_value_usd > prev.implied_value_usd) {
      fail(`the board file is not sorted at row ${i + 1}`, 1);
    }
  }
}

function run(): void {
  const argv = process.argv.slice(2);
  const inputArg = flagValue(argv, "input", "/input");
  const inputFile = inputArg.endsWith(".json") ? inputArg : join(inputArg, "snapshot.json");
  if (!existsSync(inputFile)) {
    fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`, 2);
  }
  const out = flagValue(argv, "output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

  const snapshot = parseSnapshot(readFileSync(inputFile, "utf8"));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`, 1);

  mkdirSync(out, { recursive: true });
  const boardPath = join(out, "board.json");
  writeFileSync(boardPath, `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(out, "data.js"), dataScript(radar));

  const dashFiles = copyFiles(join(repoRoot, "dashboard"), join(out, "dashboard"));
  const shots = copyFiles(join(repoRoot, "screenshots"), join(out, "screenshots"));
  if (shots.length < 3) {
    fail(`screenshots/ holds ${shots.length} image${shots.length === 1 ? "" : "s"}: hand in 3, the board, a detail view and a filtered view`, 1);
  }
  for (const name of shots) {
    if (!SHOT_NAME.test(name)) {
      fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
    }
  }

  // The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
  writeFileSync(
    join(out, "dossier.json"),
    buildDossier(out, { text_max_bytes: DOSSIER_TEXT_BYTES, screenshots: SHOT_CAPS, dashboard: DASHBOARD_CAPS }),
  );
  verifyBoard(boardPath, board.length);

  process.stdout.write(
    `token radar: ${radar.model_version} model, ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, "board.json")}, ${join(out, "data.js")}, ${join(out, "dashboard")} (${dashFiles.length} files), ${join(out, "screenshots")} (${shots.length} images) and ${join(out, "dossier.json")}\n`,
  );
}

run();
