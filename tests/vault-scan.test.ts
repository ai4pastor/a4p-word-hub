import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { compileFilter, emptyFilter, healthSummary, runQuery, toggleInclude } from "../src/query";
import { buildTaxonomy, describeTaxonomy, PkmFile } from "../src/taxonomy";
import { isUnder, nfc, normalizeFolder } from "../src/text";
import { DEFAULT_PROPS } from "../src/types";
import { buildRecord, dominantAxis, WordIndex } from "../src/word-index";

/**
 * 실제 볼트 검사 — 환경변수를 줄 때만 돈다(읽기만 한다).
 *   A4P_HUB_VAULT=볼트 경로  A4P_HUB_PKM=볼트 기준 PKM 폴더  [A4P_HUB_EXCLUDE=쉼표로 나눈 빼고 볼 폴더]
 *   npx vitest run tests/vault-scan.test.ts
 */
const VAULT = process.env.A4P_HUB_VAULT ?? "";
const PKM = normalizeFolder(process.env.A4P_HUB_PKM ?? "");
const EXCLUDE = (process.env.A4P_HUB_EXCLUDE ?? "").split(",").map(normalizeFolder).filter(Boolean);

function walk(dir: string, out: string[]): void {
	for (const name of readdirSync(dir, { withFileTypes: true })) {
		if (name.name.startsWith(".")) continue;
		const full = join(dir, name.name);
		if (name.isDirectory()) walk(full, out);
		else if (name.name.endsWith(".md")) out.push(full);
	}
}

function frontmatter(text: string): Record<string, unknown> | null {
	if (!text.startsWith("---")) return null;
	const end = text.indexOf("\n---", 3);
	if (end < 0) return null;
	try {
		const fm = parse(text.slice(3, end));
		return fm && typeof fm === "object" && !Array.isArray(fm) ? (fm as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

describe.skipIf(!VAULT || !PKM)("실제 볼트", () => {
	it("색인 · 분류 체계 · 조합 필터 속도", () => {
		const files: string[] = [];
		walk(VAULT, files);

		const t0 = performance.now();
		const idx = new WordIndex();
		const pkmFiles: PkmFile[] = [];
		let parsed = 0;
		for (const full of files) {
			const path = nfc(relative(VAULT, full));
			const basename = nfc(path.slice(path.lastIndexOf("/") + 1, -3));
			if (isUnder(path, PKM)) {
				pkmFiles.push({ path, basename });
				continue;
			}
			if (EXCLUDE.some((e) => isUnder(path, e))) continue;
			const st = statSync(full);
			const fm = frontmatter(readFileSync(full, "utf8").slice(0, 8000));
			if (fm) parsed++;
			idx.set(buildRecord({ path, basename, mtime: st.mtimeMs, ctime: st.ctimeMs, frontmatter: fm }, DEFAULT_PROPS));
		}
		const tRead = performance.now() - t0;

		const usage = idx.usage();
		const tax = buildTaxonomy(pkmFiles, PKM, { usage: (v) => dominantAxis(usage.get(v)) });
		const records = idx.list();
		const withWord = records.filter((r) => r.anyWord).length;

		const time = (fn: () => void, n = 20): number => {
			const s = performance.now();
			for (let i = 0; i < n; i++) fn();
			return (performance.now() - s) / n;
		};
		const none = compileFilter(emptyFilter(), tax);
		const tAll = time(() => runQuery(records, none));
		const f = emptyFilter();
		const w = tax.entries.W.find((e) => e.code === "201") ?? tax.entries.W[0];
		const d = tax.byBare.D.get("십자가") ?? tax.entries.D[0];
		if (w) toggleInclude(f, "W", w.value);
		if (d) toggleInclude(f, "D", d.value);
		const two = compileFilter(f, tax);
		const tTwo = time(() => runQuery(records, two));
		const result = runQuery(records, two);
		const tHealth = time(() => healthSummary(records, tax), 5);
		const h = healthSummary(records, tax);

		console.log(
			[
				`노트 ${files.length} · 색인 ${records.length}(머리말 읽음 ${parsed}) · WORD 붙은 노트 ${withWord} · PKM 폴더 노트 ${pkmFiles.length}`,
				`분류 체계: ${describeTaxonomy(tax)}`,
				`파일 읽기+색인 ${tRead.toFixed(0)}ms(디스크 읽기 포함 — 옵시디언에서는 캐시를 쓴다)`,
				`조건 없음 ${tAll.toFixed(1)}ms · ${w?.bare} ∩ ${d?.bare} = ${result.hits.length}개 ${tTwo.toFixed(1)}ms · 점검 ${tHealth.toFixed(1)}ms`,
				`함께 쓰인 값: ${result.co.slice(0, 8).map((c) => `${c.value}(${c.count})`).join(", ")}`,
				`점검(노트 수): 글자 값 ${h.notes.plain} · 없는 값 ${h.notes.unknown} · 넘침 ${h.notes.over} · 빈 칸 ${h.notes.emptyKey} · 미분류 ${h.notes.noWord}`,
				`  글자 값 축별 ${JSON.stringify(h.plain)} · 넘침 축별 ${JSON.stringify(h.over)} · 빈 칸 축별 ${JSON.stringify(h.emptyKey)}`,
				`  안 쓴 값: W ${h.unused.W.length} · O ${h.unused.O.length} · R ${h.unused.R.length} · D ${h.unused.D.length}`,
				`  안 쓴 값 이름: ${[...h.unused.W, ...h.unused.D].slice(0, 30).join(", ")}`,
			].join("\n"),
		);

		expect(records.length).toBeGreaterThan(0);
		expect(tax.entries.W.length + tax.entries.O.length + tax.entries.R.length + tax.entries.D.length).toBeGreaterThan(0);
		// 화면이 버벅이지 않을 기준: 조합 한 번에 100ms 안쪽
		expect(tTwo).toBeLessThan(100);
		expect(tAll).toBeLessThan(250);
	});
});
