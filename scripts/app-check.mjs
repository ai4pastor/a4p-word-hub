#!/usr/bin/env node
// 앱 안 확인 — 켜져 있는 옵시디언 볼트에서 확인 스크립트를 돌리고 결과를 모아 보여 준다.
//
//   A4P_HUB_VAULT_NAME=<볼트 이름> node scripts/app-check.mjs [확인 이름 … | all] [--reload] [--list]
//
// - 옵시디언 CLI(obsidian)가 있어야 하고, 그 볼트가 열려 있어야 한다.
// - 시험 노트는 scripts/seed-test-notes.mjs가 만든다(휴지통 확인을 돌린 뒤에는 다시 심는다).
// - 확인은 고친 것을 되돌리고 끝나지만, 실제 볼트를 건드린다 — 시험용 볼트에서만 돌린다.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const checksDir = join(here, "app-checks");
const all = readdirSync(checksDir)
	.filter((f) => f.endsWith(".js") && !f.startsWith("_"))
	.map((f) => f.slice(0, -3))
	.sort();

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
let names = args.filter((a) => !a.startsWith("--"));
if (flags.has("--list")) {
	console.log(all.join("\n"));
	process.exit(0);
}
if (names.length === 0 || names.includes("all")) names = all.filter((n) => n !== "trash").concat(all.includes("trash") ? ["trash"] : []);
const unknown = names.filter((n) => !all.includes(n));
if (unknown.length > 0) {
	console.error(`없는 확인: ${unknown.join(", ")} — 있는 것: ${all.join(", ")}`);
	process.exit(2);
}
const vault = process.env.A4P_HUB_VAULT_NAME;
if (!vault) {
	console.error("A4P_HUB_VAULT_NAME에 시험용 볼트 이름을 넣어 주세요.");
	process.exit(2);
}

function obsidian(...argv) {
	return execFileSync("obsidian", [`vault=${vault}`, ...argv], { encoding: "utf8", timeout: 240_000, maxBuffer: 16 * 1024 * 1024 });
}

if (flags.has("--reload")) console.log(obsidian("plugin:reload", "id=a4p-word-hub").trim().split("\n").pop());

const lib = readFileSync(join(checksDir, "_lib.js"), "utf8");
const tmp = mkdtempSync(join(tmpdir(), "a4p-hub-check-"));
let failed = 0;
for (const name of names) {
	const file = join(tmp, `${name}.js`);
	writeFileSync(file, `${lib}\n${readFileSync(join(checksDir, `${name}.js`), "utf8")}`);
	let out;
	try {
		out = obsidian("eval", `code=await 0; return await eval(require('fs').readFileSync(${JSON.stringify(file)},'utf8'))`);
	} catch (e) {
		console.log(`✗ ${name} — 실행하지 못했습니다: ${String(e.message ?? e).split("\n")[0]}`);
		failed++;
		continue;
	}
	const at = out.lastIndexOf("=> ");
	let result = null;
	try {
		result = JSON.parse(out.slice(at + 3));
	} catch {
		// 아래에서 처리
	}
	if (!result || !Array.isArray(result.checks)) {
		const tail = out.trim().split("\n").filter((l) => !l.includes("Omnisearch")).slice(-3).join(" / ");
		console.log(`✗ ${name} — 결과를 읽지 못했습니다: ${tail}`);
		failed++;
		continue;
	}
	const bad = result.checks.filter((c) => !c.ok);
	console.log(`${bad.length === 0 ? "✓" : "✗"} ${name} — ${result.checks.length - bad.length}/${result.checks.length}`);
	for (const c of result.checks) {
		if (!c.ok || flags.has("--verbose")) console.log(`    ${c.ok ? "✓" : "✗"} ${c.name}${c.detail !== undefined ? ` — ${typeof c.detail === "string" ? c.detail : JSON.stringify(c.detail)}` : ""}`);
	}
	if (bad.length > 0) failed++;
}
console.log(failed === 0 ? `\n모두 통과 (${names.length}개)` : `\n${failed}개 확인에서 문제가 있었습니다`);
process.exit(failed === 0 ? 0 : 1);
