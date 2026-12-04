import { describe, expect, it } from "vitest";
import {
	compileFilter,
	crossKey,
	crossTab,
	describeFilter,
	EMPTY,
	emptyFilter,
	FilterState,
	healthSummary,
	heatLevel,
	isEmptyFilter,
	issuesOf,
	normalizeFilter,
	parseQuery,
	runQuery,
	sortHits,
	toggleExclude,
	toggleInclude,
} from "../src/query";
import { L, note, sampleTaxonomy } from "./helpers";

const tax = sampleTaxonomy();
const W201 = "📩 201 청소년부 설교";
const W203 = "📩 203 대예배 설교";
const W206 = "📩 206 설교 조각 & 영감";
const W101 = "📩 101 조직신학";

const notes = [
	note("261129_청_거울", { world: L(W201), outcome: [L("🏷️ 설교")], route: L("📝완료"), doctrine: [L("🔖십자가"), L("🔖부활")], tags: ["청소년부"] }),
	note("261122_청_성경", { world: L(W201), outcome: [L("🏷️ 설교")], route: L("📝작업"), doctrine: [L("🔖십자가"), L("🔖성육신")], tags: ["청소년부"] }),
	note("260920_청_완전", { world: L(W201), outcome: [L("🏷️ 설교")], route: L("📝완료"), doctrine: [L("🔖부활")] }),
	note("261101_대_은혜", { world: L(W203), outcome: [L("🏷️ 설교")], route: L("📝완료"), doctrine: [L("🔖십자가")] }),
	note("십자가 조각", { world: L(W206), outcome: [L("🏷️ 설교"), L("🏷️ 참고자료")], route: L("📝입력"), doctrine: [L("🔖십자가")] }, "100. 메모"),
	note("속죄론 정리", { world: [L(W101), L(W206)], outcome: [L("🏷️ 연구")], doctrine: [L("🔖십자가"), L("🔖성육신")] }, "100. 메모"),
	note("그냥 메모", null, "100. 메모"),
];

function run(edit: (f: FilterState) => void) {
	const f = emptyFilter();
	edit(f);
	return runQuery(notes, compileFilter(f, tax));
}

describe("조건 맞추기", () => {
	it("조건이 없으면 전부", () => {
		const r = run(() => undefined);
		expect(r.hits).toHaveLength(7);
		expect(r.facets.axes.W.get(W201)).toBe(3);
		expect(r.facets.axes.W.get(EMPTY)).toBe(1);
		expect(r.facets.groups.get("📖 200 설교 & 사역")).toBe(6);
		expect(r.facets.groups.get("📖 100 신학")).toBe(1);
		expect(isEmptyFilter(emptyFilter())).toBe(true);
	});

	it("축 사이는 「그리고」", () => {
		const r = run((f) => {
			toggleInclude(f, "W", W201);
			toggleInclude(f, "D", "🔖십자가");
		});
		expect(r.hits.map((h) => h.name)).toEqual(["261129_청_거울", "261122_청_성경"]);
	});

	it("「또는」 축의 숫자는 자기 축 조건만 빼고 센다", () => {
		const r = run((f) => {
			toggleInclude(f, "W", W201);
			toggleInclude(f, "D", "🔖십자가");
		});
		// 십자가를 가진 노트를 World별로 — 201을 골랐어도 다른 값의 숫자가 보인다
		expect(r.facets.axes.W.get(W201)).toBe(2);
		expect(r.facets.axes.W.get(W203)).toBe(1);
		expect(r.facets.axes.W.get(W206)).toBe(2);
		expect(r.facets.axes.R.get("📝완료")).toBe(1);
		expect(r.facets.axes.R.get("📝작업")).toBe(1);
	});

	it("「모두」 축의 숫자는 지금 결과 안에서 센다 — 더 고르면 좁혀진다", () => {
		const r = run((f) => {
			toggleInclude(f, "W", W201);
			toggleInclude(f, "D", "🔖십자가");
		});
		expect(r.facets.axes.D.get("🔖십자가")).toBe(2);
		expect(r.facets.axes.D.get("🔖부활")).toBe(1);
		expect(r.facets.axes.D.get("🔖성육신")).toBe(1);
		const both = run((f) => {
			toggleInclude(f, "D", "🔖십자가");
			toggleInclude(f, "D", "🔖성육신");
		});
		expect(both.hits.map((h) => h.name)).toEqual(["261122_청_성경", "속죄론 정리"]);
	});

	it("D를 「또는」으로 바꾸면 넓어진다", () => {
		const r = run((f) => {
			f.axes.D.mode = "any";
			toggleInclude(f, "D", "🔖부활");
			toggleInclude(f, "D", "🔖성육신");
		});
		expect(r.hits).toHaveLength(4);
	});

	it("같은 축 여러 값은 「또는」(World)", () => {
		const r = run((f) => {
			toggleInclude(f, "W", W201);
			toggleInclude(f, "W", W203);
		});
		expect(r.hits).toHaveLength(4);
	});

	it("대분류를 고르면 그 아래 값 전부", () => {
		const r = run((f) => toggleInclude(f, "W", "📖 200 설교 & 사역"));
		expect(r.hits).toHaveLength(6);
		const r1 = run((f) => toggleInclude(f, "W", "📖 100 신학"));
		expect(r1.hits.map((h) => h.name)).toEqual(["속죄론 정리"]);
	});

	it("빼고 보기", () => {
		const r = run((f) => {
			toggleInclude(f, "D", "🔖십자가");
			toggleExclude(f, "R", "📝완료");
		});
		expect(r.hits.map((h) => h.name)).toEqual(["261122_청_성경", "십자가 조각", "속죄론 정리"]);
		const f = emptyFilter();
		toggleInclude(f, "R", "📝완료");
		toggleExclude(f, "R", "📝완료");
		expect(f.axes.R.include).toEqual([]);
		expect(f.axes.R.exclude).toEqual(["📝완료"]);
	});

	it("값이 없는 노트 찾기", () => {
		const r = run((f) => toggleInclude(f, "R", EMPTY));
		expect(r.hits.map((h) => h.name)).toEqual(["속죄론 정리", "그냥 메모"]);
		const r2 = run((f) => {
			toggleInclude(f, "D", "🔖십자가");
			toggleExclude(f, "R", EMPTY);
		});
		expect(r2.hits).toHaveLength(4);
	});

	it("태그 · 폴더 · 연도 · 이름 글자", () => {
		expect(run((f) => f.tags.push("청소년부")).hits).toHaveLength(2);
		expect(run((f) => f.folders.push("100. 메모")).hits).toHaveLength(3);
		expect(run((f) => f.years.push(2026)).hits.length).toBeGreaterThanOrEqual(4);
		expect(run((f) => (f.text = "청 성경")).hits.map((h) => h.name)).toEqual(["261122_청_성경"]);
		const r = run((f) => toggleInclude(f, "D", "🔖십자가"));
		expect(r.facets.folders.get("300. 설교")).toBe(3);
		expect(r.facets.folders.get("100. 메모")).toBe(2);
		expect(r.facets.tags.get("청소년부")).toBe(2);
	});

	it("함께 쓰인 값 — 조건에 든 값과 결과 전부가 가진 값은 뺀다", () => {
		const r = run((f) => {
			toggleInclude(f, "W", W201);
			toggleInclude(f, "D", "🔖십자가");
		});
		const names = r.co.map((c) => c.value);
		expect(names).not.toContain("🔖십자가");
		expect(names).not.toContain(W201);
		expect(names).not.toContain("🏷️ 설교");
		expect(names).toContain("🔖부활");
		expect(names).toContain("📝완료");
		expect(r.co.every((c) => c.count === 1)).toBe(true);
	});
});

describe("정렬", () => {
	it("날짜 최신순 — 날짜를 짐작한 노트는 뒤로", () => {
		const r = run((f) => toggleInclude(f, "D", "🔖십자가"));
		const names = sortHits(r.hits, "date").map((h) => h.name);
		expect(names.slice(0, 3)).toEqual(["261129_청_거울", "261122_청_성경", "261101_대_은혜"]);
		// 이름순은 앞머리 날짜를 뗀 제목으로 — 「대_은혜」가 「속죄론 정리」보다 앞
		expect(sortHits(r.hits, "name")[0].name).toBe("261101_대_은혜");
	});
});

describe("지도 · 교차표", () => {
	it("진하기 — 0은 0, 조금이라도 있으면 1 이상, 가장 많은 값이 4", () => {
		expect(heatLevel(0, 100)).toBe(0);
		expect(heatLevel(1, 900)).toBe(1);
		expect(heatLevel(100, 900)).toBe(2);
		expect(heatLevel(900, 900)).toBe(4);
		expect(heatLevel(3, 0)).toBe(4);
	});

	it("두 축을 가로세로로 — 값이 없는 노트는 따로 센다", () => {
		const t = crossTab(notes, "O", "R", tax);
		expect(t.rows).toEqual(["🏷️ 설교", "🏷️ 연구", "🏷️ 참고자료", EMPTY]);
		expect(t.cols).toEqual(["📝입력", "📝작업", "📝완료", EMPTY]);
		expect(t.cells.get(crossKey("🏷️ 설교", "📝완료"))).toBe(3);
		expect(t.cells.get(crossKey("🏷️ 설교", "📝입력"))).toBe(1);
		expect(t.cells.get(crossKey("🏷️ 참고자료", "📝입력"))).toBe(1);
		expect(t.cells.get(crossKey("🏷️ 연구", EMPTY))).toBe(1);
		expect(t.cells.get(crossKey(EMPTY, EMPTY))).toBe(1);
		expect(t.rowTotal.get("🏷️ 설교")).toBe(5);
		expect(t.colTotal.get("📝완료")).toBe(3);
		expect(t.max).toBe(3);
	});

	it("D는 많이 쓰인 순", () => {
		const t = crossTab(notes, "D", "W", tax);
		expect(t.rows[0]).toBe("🔖십자가");
		expect(t.rowTotal.get("🔖십자가")).toBe(5);
		expect(t.cells.get(crossKey("🔖십자가", W201))).toBe(2);
	});
});

describe("점검", () => {
	const bad = [
		note("글자 값", { world: "201 청소년부 설교", outcome: [L("🏷️ 설교")], route: L("📝완료") }),
		note("없는 값", { world: L("📩 999 없는 값"), outcome: [L("🏷️ 설교")], route: L("📝완료") }),
		note("넘침", { world: [L(W201), L(W203), L(W101)], outcome: [L("🏷️ 설교")], route: [L("📝완료"), L("📝입력")] }),
		note("빈 칸", { world: L(W201), outcome: null, route: "" }),
		note("미분류", { world: null }),
		note("대분류를 값으로", { world: L("📖 100 신학"), outcome: [L("🏷️ 연구")], route: L("📝기록") }),
		note("멀쩡", { world: L(W201), outcome: [L("🏷️ 설교")], route: L("📝완료") }),
	];

	it("노트마다 걸린 문제", () => {
		expect(issuesOf(bad[0], tax)).toEqual(["plain"]);
		expect(issuesOf(bad[1], tax)).toEqual(["unknown"]);
		expect(issuesOf(bad[2], tax)).toEqual(["over"]);
		expect(issuesOf(bad[3], tax)).toEqual(["emptyKey"]);
		expect(issuesOf(bad[4], tax)).toEqual(["noWord", "emptyKey"]);
		expect(issuesOf(bad[5], tax)).toEqual([]);
		expect(issuesOf(bad[6], tax)).toEqual([]);
	});

	it("볼트 요약", () => {
		const h = healthSummary(bad, tax);
		expect(h.notes).toEqual({ plain: 1, unknown: 1, offList: 0, over: 1, emptyKey: 2, noWord: 1 });
		expect(h.plain.W).toBe(1);
		expect(h.over).toEqual({ W: 1, O: 0, R: 1, D: 0 });
		expect(h.emptyKey).toEqual({ W: 1, O: 1, R: 1, D: 0 });
		expect(h.unknownValues.W).toEqual([["📩 999 없는 값", 1]]);
		expect(h.unused.D).toHaveLength(4);
		expect(h.unused.O).toEqual(["🏷️ 참고자료"]);
	});

	it("문제 종류로 좁히기", () => {
		const f = emptyFilter();
		f.issue = "over";
		expect(runQuery(bad, compileFilter(f, tax)).hits.map((h) => h.name)).toEqual(["넘침"]);
	});
});

describe("글자로 조건 넣기", () => {
	it("축 글자 · 빼고 · 태그 · 나머지 글자", () => {
		const q = parseQuery('w:201 d:십자가 -r:완료 #청소년부 거울 o:"설교"', tax);
		expect(q.adds).toEqual([
			{ axis: "W", value: W201, exclude: false },
			{ axis: "D", value: "🔖십자가", exclude: false },
			{ axis: "R", value: "📝완료", exclude: true },
			{ axis: "O", value: "🏷️ 설교", exclude: false },
		]);
		expect(q.tags).toEqual(["청소년부"]);
		expect(q.text).toBe("거울");
	});

	it("맞는 값이 없으면 알려 준다 · 없음은 빈 값", () => {
		const q = parseQuery("d:없는주제 r:없음 W:200", tax);
		expect(q.unresolved).toEqual(["d:없는주제"]);
		expect(q.adds).toEqual([
			{ axis: "R", value: EMPTY, exclude: false },
			{ axis: "W", value: "📖 200 설교 & 사역", exclude: false },
		]);
	});

	it("조건을 짧은 글자로", () => {
		const f = emptyFilter();
		toggleInclude(f, "W", W201);
		toggleInclude(f, "D", "🔖십자가");
		toggleExclude(f, "R", "📝완료");
		f.tags.push("청소년부");
		expect(describeFilter(f, tax)).toBe("201 청소년부 설교 · 완료 빼고 · 십자가 · #청소년부");
	});
});

describe("저장된 조건 되살리기", () => {
	it("이상한 값은 버리고 빈 조건으로", () => {
		expect(isEmptyFilter(normalizeFilter(null))).toBe(true);
		expect(isEmptyFilter(normalizeFilter({ axes: { W: { include: "x" } }, years: ["a"], issue: "?" }))).toBe(true);
		const f = normalizeFilter({ axes: { D: { include: ["🔖십자가"], mode: "any" } }, years: [2026], issue: "over", text: "가" });
		expect(f.axes.D).toEqual({ include: ["🔖십자가"], exclude: [], mode: "any" });
		expect(f.years).toEqual([2026]);
		expect(f.issue).toBe("over");
	});
});

describe("묶음(탐색기에서 고른 폴더 · 노트)", () => {
	it("폴더 아래이거나 고른 노트인 것만 — 값 없는 노트도 포함", () => {
		const inFolder = run((f) => (f.scope = { label: "100. 메모", folders: ["100. 메모"], files: [] }));
		expect(inFolder.hits.map((r) => r.name).sort()).toEqual(["그냥 메모", "속죄론 정리", "십자가 조각"]);
		const picked = run((f) => (f.scope = { label: "고른 노트 2개", folders: [], files: [notes[0].path, notes[6].path] }));
		expect(picked.hits.map((r) => r.name).sort()).toEqual(["261129_청_거울", "그냥 메모"]);
		const both = run((f) => {
			f.scope = { label: "묶음", folders: ["100. 메모"], files: [notes[0].path] };
			toggleInclude(f, "D", "🔖십자가");
		});
		expect(both.hits.map((r) => r.name).sort()).toEqual(["261129_청_거울", "속죄론 정리", "십자가 조각"]);
	});

	it("볼트 전체(\"\")는 모두 · 비슷한 이름의 폴더는 섞이지 않는다", () => {
		expect(run((f) => (f.scope = { label: "볼트", folders: [""], files: [] })).hits.length).toBe(notes.length);
		expect(run((f) => (f.scope = { label: "x", folders: ["100. 메"], files: [] })).hits.length).toBe(0);
	});

	it("저장된 값 정리 · 빈 묶음은 없는 것으로 · 조건 설명에 이름이 나온다", () => {
		const f = normalizeFilter({ scope: { label: " 인박스 ", folders: ["000. inbox"], files: [1, "a.md"] } });
		expect(f.scope).toEqual({ label: "인박스", folders: ["000. inbox"], files: ["a.md"] });
		expect(isEmptyFilter(f)).toBe(false);
		expect(describeFilter(f, tax)).toBe("인박스");
		expect(normalizeFilter({ scope: { label: "x", folders: [], files: [] } }).scope).toBeNull();
	});
});

describe("값 옆 숫자 = 누르면 나올 노트 수", () => {
	it("「또는」 축에서 빼고 보는 값 때문에 떨어진 노트는 세지 않는다", () => {
		const a = note("둘 다", { doctrine: [L("🔖십자가"), L("🔖부활")] });
		const b = note("부활만", { doctrine: [L("🔖부활")] });
		const f = emptyFilter();
		f.axes.D.mode = "any";
		toggleExclude(f, "D", "🔖십자가");
		const r = runQuery([a, b], compileFilter(f, tax));
		expect(r.hits.map((h) => h.name)).toEqual(["부활만"]);
		// 「둘 다」는 십자가를 가져 빠졌다 — 부활을 눌러도 나오지 않으니 부활 옆 숫자는 1
		expect(r.facets.axes.D.get("🔖부활")).toBe(1);
		toggleInclude(f, "D", "🔖부활");
		expect(runQuery([a, b], compileFilter(f, tax)).hits).toHaveLength(1);
	});

	it("「또는」 축에서 고른 값이 달라 떨어진 노트는 센다(눌러 더하면 나온다)", () => {
		const a = note("십자가", { doctrine: [L("🔖십자가")] });
		const b = note("부활", { doctrine: [L("🔖부활")] });
		const f = emptyFilter();
		f.axes.D.mode = "any";
		toggleInclude(f, "D", "🔖십자가");
		const r = runQuery([a, b], compileFilter(f, tax));
		expect(r.hits).toHaveLength(1);
		expect(r.facets.axes.D.get("🔖부활")).toBe(1);
	});

	it("「값 없음」은 왼쪽 숫자 · 교차표 · 조건이 같은 기준 — 글자로만 적힌 노트도 든다", () => {
		const plain = note("글자 단계", { outcome: [L("🏷️ 설교")], route: "완료" });
		const none = note("단계 없음", { outcome: [L("🏷️ 설교")] });
		const linked = note("링크 단계", { outcome: [L("🏷️ 설교")], route: L("📝완료") });
		const all = [plain, none, linked];
		const base = runQuery(all, compileFilter(emptyFilter(), tax));
		const cross = crossTab(all, "O", "R", tax);
		const f = emptyFilter();
		toggleInclude(f, "R", EMPTY);
		const picked = runQuery(all, compileFilter(f, tax)).hits;
		expect(base.facets.axes.R.get(EMPTY)).toBe(2);
		expect(cross.cells.get(crossKey("🏷️ 설교", EMPTY))).toBe(2);
		expect(picked.map((h) => h.name).sort()).toEqual(["글자 단계", "단계 없음"]);
	});
});
