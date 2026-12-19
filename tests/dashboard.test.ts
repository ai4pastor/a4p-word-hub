import { describe, expect, it } from "vitest";
import { applyCanonGroups, canonDrift, canonKey, describeCanon, offCanon, offCanonPlain, parseDashboard } from "../src/dashboard";
import { compileFilter, emptyFilter, healthSummary, issueDetail, issuesOf, pickInclude, runQuery } from "../src/query";
import { DEFAULT_SETTINGS, renameInSettings } from "../src/settings-data";
import { AXIS_WORD } from "../src/types";
import { L, note, sampleTaxonomy } from "./helpers";

/** 실제 대시보드와 같은 모양 — 축 머리글 아래 링크 목록, D는 한 줄에 가운뎃점으로 이어 적음 */
const DASH = `---
created: 2026-07-10T21:36
---
# 📚 WORD 분류 체계 가이드라인

> 규칙 해설은 [[01. WORD 분류 체계]] 참고

## 📖 W — World (지식 영역)

### [[📖 100 신학]]

- [[📩 101 조직신학]]
- [[📩 102 성경신학]]

### [[📖 200 설교 & 사역]]

- [[📩 201 청소년부 설교]]
- [[📩 203 대예배 설교]]
- [[📩 206 설교 조각 & 영감]]

## 🎯 O — Outcome (활용 목적)

- [[🏷️ 설교]]
- [[🏷️ 연구|연구용]]
- [[🏷️ 참고자료]]

## 🛤 R — Route (진행 단계)

- [[📝입력]]
- [[📝작업]]
- [[📝완료]]
- [[📝기록]]

## ✝️ D — Doctrine (신학 분류)

### 조직신학

[[🔖십자가]] · [[🔖부활]] · [[🔖성육신]] · [[🔖은혜#뜻]]

\`\`\`
[[🔖코드블록안의값]]
\`\`\`

![[🔖끼워넣은노트]]
`;

function taxWith(dash: string) {
	const tax = sampleTaxonomy();
	tax.canon = parseDashboard(dash);
	return tax;
}

describe("속성값 대시보드 읽기", () => {
	it("축 머리글 아래의 링크를 값으로 읽는다 — 별칭 · 머리글 · 묶음 · 머리말 · 코드 블록 · 끼워 넣기", () => {
		const c = parseDashboard(DASH);
		expect(c.names.W).toEqual(["📩 101 조직신학", "📩 102 성경신학", "📩 201 청소년부 설교", "📩 203 대예배 설교", "📩 206 설교 조각 & 영감"]);
		expect(c.groupNames).toEqual(["📖 100 신학", "📖 200 설교 & 사역"]);
		expect(c.names.O).toEqual(["🏷️ 설교", "🏷️ 연구", "🏷️ 참고자료"]);
		expect(c.names.R).toEqual(["📝입력", "📝작업", "📝완료", "📝기록"]);
		expect(c.names.D).toEqual(["🔖십자가", "🔖부활", "🔖성육신", "🔖은혜"]);
		expect(c.total).toBe(16);
		expect(describeCanon(c, (a) => AXIS_WORD[a])).toBe("World 5(묶음 2) · Outcome 3 · Route 4 · Doctrine 4");
	});

	it("기호가 없는 값은 놓인 머리글의 축으로 읽고, 축을 알 수 없는 링크는 건너뛴다", () => {
		const c = parseDashboard("안내: [[읽는 법]]\n\n## World\n- [[200 설교]]\n- [[201 청소년부 설교]]\n\n## Outcome\n- [[설교]]\n\n## Discipline (훈련)\n- [[기도]]\n- [[🏷️ 강의]]\n");
		expect(c.names.W).toEqual(["201 청소년부 설교"]);
		expect(c.groupNames).toEqual(["200 설교"]);
		// 기호가 있으면 놓인 자리보다 기호가 먼저다
		expect(c.names.O).toEqual(["설교", "🏷️ 강의"]);
		expect(c.names.D).toEqual(["기도"]);
		expect(c.names.R).toEqual([]);
	});

	it("표시 선택자 · 자모 · 겹친 공백 차이는 같은 값으로 본다", () => {
		expect(canonKey("🏷️ 설교")).toBe(canonKey("🏷 설교"));
		expect(canonKey("📩 101  조직신학")).toBe(canonKey("📩 101 조직신학".normalize("NFD")));
		const c = parseDashboard("## Outcome\n- [[🏷 설교]]");
		expect(offCanon(c, "O", "🏷️ 설교")).toBe(false);
	});
});

describe("대시보드에 없는 값", () => {
	const tax = taxWith(DASH);
	const canon = tax.canon;

	it("목록에 없는 이름 · 띄어쓰기가 다른 이름 · 축이 어긋난 값을 가려낸다", () => {
		expect(offCanon(canon, "D", "🔖십자가")).toBe(false);
		expect(offCanon(canon, "D", "🔖십자가의도")).toBe(true);
		expect(offCanon(canon, "R", "📝 입력")).toBe(true);
		expect(offCanon(canon, "W", "🔖십자가")).toBe(true);
		// World에는 묶음을 적어도 된다
		expect(offCanon(canon, "W", "📖 200 설교 & 사역")).toBe(false);
	});

	it("글자로 적힌 값은 대시보드의 값으로 읽히면 그냥 「글자」, 안 읽히면 「없는 값」", () => {
		expect(offCanonPlain(canon, "O", "🏷️ 연구")).toBe(false);
		expect(offCanonPlain(canon, "W", "201 청소년부 설교")).toBe(false);
		expect(offCanonPlain(canon, "R", "완료")).toBe(false);
		expect(offCanonPlain(canon, "R", "[[[[📝입력]]]]")).toBe(true);
		expect(offCanonPlain(canon, "O", "설교문")).toBe(true);
	});

	it("대시보드를 정하지 않았거나 그 축을 적지 않았으면 가려내지 않는다", () => {
		expect(offCanon(null, "D", "🔖아무값")).toBe(false);
		const onlyW = parseDashboard("## World\n- [[📩 101 조직신학]]");
		expect(offCanon(onlyW, "D", "🔖아무값")).toBe(false);
		expect(offCanon(onlyW, "W", "📩 999 없는 영역")).toBe(true);
		const plain = sampleTaxonomy();
		const rec = note("값 노트만 기준", { doctrine: [L("🔖성령님")] });
		expect(issuesOf(rec, plain)).toEqual([]);
	});

	const notes = [
		note("맞는 노트", { world: L("📩 201 청소년부 설교"), outcome: [L("🏷️ 설교")], route: L("📝완료"), doctrine: [L("🔖십자가")] }),
		// 🔖성령님은 값 노트는 있지만(PKM 폴더) 대시보드에는 없다 — PKM 폴더만 봐서는 드러나지 않는 것
		note("값 노트는 있는 값", { world: L("📩 201 청소년부 설교"), doctrine: [L("🔖성령님"), L("🔖부활")] }),
		note("지어낸 값", { world: L("📩 207 새로 지은 영역"), doctrine: [L("🔖성령님")] }),
		note("깨진 글자", { world: L("📩 101 조직신학"), route: "[[[[📝입력]]]]" }),
		note("글자지만 맞는 값", { world: L("📩 101 조직신학"), outcome: "🏷️ 연구" }),
	];

	it("노트마다 문제로 잡는다 — 값 노트가 있어도 대시보드에 없으면 잡힌다", () => {
		expect(issuesOf(notes[0], tax)).toEqual([]);
		expect(issuesOf(notes[1], tax)).toEqual(["offList"]);
		expect(issuesOf(notes[2], tax).sort()).toEqual(["offList", "unknown"]);
		expect(issuesOf(notes[3], tax).sort()).toEqual(["offList", "plain"]);
		expect(issuesOf(notes[4], tax)).toEqual(["plain"]);
	});

	it("점검 요약: 축별 노트 수 · 없는 값 목록 · 대시보드와 값 노트가 어긋난 곳", () => {
		const h = healthSummary(notes, tax);
		expect(h.hasCanon).toBe(true);
		expect(h.notes.offList).toBe(3);
		expect(h.offList).toEqual({ W: 1, O: 0, R: 1, D: 2 });
		expect(h.offValues.D).toEqual([{ value: "🔖성령님", count: 2, plain: false }]);
		expect(h.offValues.W).toEqual([{ value: "📩 207 새로 지은 영역", count: 1, plain: false }]);
		expect(h.offValues.R).toEqual([{ value: "[[[[📝입력]]]]", count: 1, plain: true }]);
		// 시험용 PKM 폴더: 🏷️ 연구 · 🏷️ 참고자료 · 🔖성령님 값 노트가 있고, 🔖은혜 값 노트는 없다
		expect(h.canonExtra.D).toEqual(["🔖성령님"]);
		expect(h.canonMissing.D).toEqual(["🔖은혜"]);
		expect(h.canonExtra.W).toEqual([]);
		expect(h.canonMissing.W).toEqual([]);
		expect(canonDrift(sampleTaxonomy())).toEqual({ missing: { W: [], O: [], R: [], D: [] }, extra: { W: [], O: [], R: [], D: [] } });
	});

	it("줄마다 왜 걸렸는지 — 어느 축의 어떤 값인지", () => {
		expect(issueDetail(notes[0], "offList", tax)).toEqual([]);
		expect(issueDetail(notes[1], "offList", tax)).toEqual([{ axis: "D", text: "🔖성령님" }]);
		expect(issueDetail(notes[2], "offList", tax)).toEqual([
			{ axis: "W", text: "📩 207 새로 지은 영역" },
			{ axis: "D", text: "🔖성령님" },
		]);
		expect(issueDetail(notes[2], "unknown", tax)).toEqual([{ axis: "W", text: "📩 207 새로 지은 영역" }]);
		expect(issueDetail(notes[3], "offList", tax)).toEqual([{ axis: "R", text: "[[[[📝입력]]]]" }]);
		expect(issueDetail(notes[4], "plain", tax)).toEqual([{ axis: "O", text: "🏷️ 연구" }]);
		const empty = note("빈 칸", { world: L("📩 101 조직신학"), outcome: null });
		expect(issueDetail(empty, "emptyKey", tax)).toEqual([{ axis: "O", text: "" }]);
		const many = note("많음", { route: [L("📝입력"), L("📝완료")] });
		expect(issueDetail(many, "over", tax)).toEqual([{ axis: "R", text: "2개" }]);
		expect(issueDetail(note("없음", null), "noWord", tax)).toEqual([{ axis: null, text: "" }]);
		expect(issueDetail(notes[0], "noWord", tax)).toEqual([]);
	});

	it("조건으로 걸면 그런 노트만 모인다", () => {
		const f = emptyFilter();
		f.issue = "offList";
		const r = runQuery(notes, compileFilter(f, tax));
		expect(r.hits.map((h) => h.name).sort()).toEqual(["값 노트는 있는 값", "깨진 글자", "지어낸 값"]);
	});
});

describe("대시보드 노트 경로", () => {
	it("노트 이름이 바뀌거나 폴더째 옮겨지면 설정이 따라간다", () => {
		const s = { ...DEFAULT_SETTINGS, excludeFolders: [], dashboardNote: "안내/WORD 속성값 대시보드" };
		expect(renameInSettings(s, "안내/WORD 속성값 대시보드.md", "안내/속성값 대시보드.md", false)).toBe(true);
		expect(s.dashboardNote).toBe("안내/속성값 대시보드.md");
		expect(renameInSettings(s, "안내", "900. 설정/안내", true)).toBe(true);
		expect(s.dashboardNote).toBe("900. 설정/안내/속성값 대시보드.md");
	});
});

describe("대시보드의 소제목으로 주제(D) 묶기", () => {
	const text = [
		"## 📖 W — World",
		"### [[📖 100 신학]]",
		"[[📩 101 조직신학]]",
		"## ✝️ D — Doctrine (신학 분류)",
		"안내 글 아래에 값이 없다.",
		"### 구원",
		"[[🔖십자가]] · [[🔖부활]]",
		"### 하나님",
		"[[🔖성령님]] · [[🔖성육신]]",
		"## 그 밖의 안내",
		"[[🔖없는값]]",
	].join("\n");

	it("축 머리글 아래의 글자뿐인 소제목이 묶음이 된다 — 적힌 순서대로", () => {
		const canon = parseDashboard(text);
		expect(canon.subs.D.map((s) => s.name)).toEqual(["구원", "하나님"]);
		expect(canon.subs.D[0].values).toEqual(["🔖십자가", "🔖부활"]);
		// 링크뿐인 머리글(World 대분류)은 소제목이 아니다 · 같은 깊이의 다른 머리글이 오면 묶음이 끝난다
		expect(canon.subs.W).toEqual([]);
		expect(canon.values.D.has("🔖없는값")).toBe(true);
		expect(canon.subs.D.flatMap((s) => s.values)).not.toContain("🔖없는값");
	});

	it("값에 묶음을 붙이고 차례를 대시보드 순서로 — 대시보드에 없는 값은 묶음 없이 맨 뒤", () => {
		const tax = sampleTaxonomy();
		tax.canon = parseDashboard(text);
		applyCanonGroups(tax);
		expect(tax.groups.D).toEqual(["구원", "하나님"]);
		expect(tax.entries.D.map((e) => `${e.group}:${e.value}`)).toEqual(["구원:🔖십자가", "구원:🔖부활", "하나님:🔖성령님", "하나님:🔖성육신"]);
		expect(tax.groups.W).toEqual(sampleTaxonomy().groups.W);
	});

	it("소제목이 하나뿐이거나 대시보드가 없으면 묶지 않는다(이름순 한 목록) · 다시 불러도 같다", () => {
		const tax = sampleTaxonomy();
		const flat = tax.entries.D.map((e) => e.value);
		tax.canon = parseDashboard(["## D — Doctrine", "### 구원", "[[🔖십자가]] [[🔖부활]]"].join("\n"));
		applyCanonGroups(tax);
		expect(tax.groups.D).toEqual([]);
		expect(tax.entries.D.every((e) => e.group === "")).toBe(true);
		tax.canon = parseDashboard(text);
		applyCanonGroups(tax);
		expect(tax.groups.D).toHaveLength(2);
		tax.canon = null;
		applyCanonGroups(tax);
		expect(tax.groups.D).toEqual([]);
		expect(tax.entries.D.map((e) => e.value)).toEqual(flat);
	});

	it("묶음을 고르면 그 아래 값 가운데 하나라도 가진 노트 · 하위 값을 고르면 묶음은 풀린다 · 묶음별 노트 수", () => {
		const tax = sampleTaxonomy();
		tax.canon = parseDashboard(text);
		applyCanonGroups(tax);
		const notes = [
			note("가", { doctrine: [L("🔖십자가"), L("🔖부활")] }),
			note("나", { doctrine: [L("🔖십자가"), L("🔖성령님")] }),
			note("다", { doctrine: [L("🔖성육신")] }),
		];
		const f = emptyFilter();
		const all = runQuery(notes, compileFilter(f, tax));
		// 한 노트가 같은 묶음의 값을 둘 가져도 한 번만 센다
		expect(all.facets.groupsBy.D.get("구원")).toBe(2);
		expect(all.facets.groupsBy.D.get("하나님")).toBe(2);
		pickInclude(f, "D", "구원", tax);
		expect(runQuery(notes, compileFilter(f, tax)).hits.map((h) => h.name)).toEqual(["가", "나"]);
		// 「모두」 축이라 묶음 둘을 고르면 두 묶음의 값을 다 가진 노트
		pickInclude(f, "D", "하나님", tax);
		expect(runQuery(notes, compileFilter(f, tax)).hits.map((h) => h.name)).toEqual(["나"]);
		pickInclude(f, "D", "🔖부활", tax);
		expect(f.axes.D.include).toEqual(["하나님", "🔖부활"]);
		pickInclude(f, "D", "구원", tax);
		expect(f.axes.D.include).toEqual(["하나님", "구원"]);
	});
});
