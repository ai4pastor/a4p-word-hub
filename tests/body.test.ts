import { describe, expect, it } from "vitest";
import { BODY_WORDS_MAX, BodyHits, bodyOf, foldText, snippetOf } from "../src/body-search";
import { linkList } from "../src/note-meta";
import {
	activeCount,
	addBody,
	addTitles,
	bodyKey,
	cloneFilter,
	compileFilter,
	describeFilter,
	emptyFilter,
	filterKey,
	filterParts,
	isEmptyFilter,
	matches,
	normalizeFilter,
	parseQuery,
	runQuery,
	searchesTitle,
} from "../src/query";
import { L, note, sampleTaxonomy } from "./helpers";

const tax = sampleTaxonomy();

describe("본문을 견줄 모양으로", () => {
	it("머리말은 빼고 · 소문자 · 줄바꿈과 겹친 공백은 빈칸 하나", () => {
		const raw = "---\ndoctrine: 십자가\n---\n\nGrace  Alone\n하나님의\n나라";
		expect(bodyOf(raw)).toBe("grace alone 하나님의 나라");
		expect(bodyOf(raw).includes("십자가")).toBe(false);
	});

	it("자모가 풀린 글자(NFD)도 같은 글자로 본다", () => {
		expect(foldText("은혜".normalize("NFD"))).toBe("은혜");
		expect(bodyKey("  하나님의   나라 ")).toBe("하나님의 나라");
		expect(bodyKey("GRACE")).toBe("grace");
	});
});

describe("낱말이 나오는 대목", () => {
	const raw = "---\ntags: [a]\n---\n처음에는 다른 이야기를 길게 한다. 그리고 나서야 하나님의 나라가 임한다고 말한다. 그 뒤에도 글은 한참 이어진다.";

	it("처음 나오는 곳의 앞뒤를 잘라 준다", () => {
		const sn = snippetOf(raw, ["하나님의 나라"], 8);
		expect(sn?.hit).toBe("하나님의 나라");
		expect(sn?.before.startsWith("…")).toBe(true);
		expect(sn?.after.endsWith("…")).toBe(true);
		expect(`${sn?.before}${sn?.hit}${sn?.after}`).toContain("나서야 하나님의 나라가 임한다");
	});

	it("여러 낱말이면 먼저 나오는 것 · 글 첫머리면 말줄임이 없다", () => {
		const sn = snippetOf(raw, ["임한다", "처음"], 5);
		expect(sn?.hit).toBe("처음");
		expect(sn?.before).toBe("");
	});

	it("머리말 안의 글자 · 없는 낱말은 못 찾는다", () => {
		expect(snippetOf(raw, ["tags"])).toBeNull();
		expect(snippetOf(raw, ["없는낱말"])).toBeNull();
		expect(snippetOf(raw, [""])).toBeNull();
	});

	it("줄바꿈을 사이에 둔 구절도 찾는다", () => {
		expect(snippetOf("하나님의\n나라", ["하나님의 나라"])?.hit).toBe("하나님의 나라");
	});
});

describe("낱말마다 기억해 둔 노트", () => {
	it("읽은 노트만 안다 — 다 읽어야 ready", () => {
		const h = new BodyHits();
		expect(h.get("은혜")).toBeUndefined();
		h.want(["은혜"]);
		expect(h.get("은혜")?.size).toBe(0);
		expect(h.ready(["은혜"], ["a.md", "b.md"])).toBe(false);
		h.note("a.md", bodyOf("오직 은혜로"), ["은혜"]);
		expect(h.missing("a.md", ["은혜"])).toEqual([]);
		expect(h.missing("b.md", ["은혜"])).toEqual(["은혜"]);
		h.note("b.md", bodyOf("믿음으로"), ["은혜"]);
		expect(h.ready(["은혜"], ["a.md", "b.md"])).toBe(true);
		expect(Array.from(h.get("은혜") ?? [])).toEqual(["a.md"]);
	});

	it("노트가 바뀌면 그 노트만 다시 따진다 — 글에서 낱말이 빠졌으면 결과에서도 빠진다", () => {
		const h = new BodyHits();
		h.want(["은혜"]);
		h.note("a.md", "오직 은혜로", ["은혜"]);
		h.note("b.md", "믿음으로", ["은혜"]);
		h.touch("a.md");
		expect(h.ready(["은혜"], ["a.md", "b.md"])).toBe(false);
		expect(h.missing("b.md", ["은혜"])).toEqual([]);
		h.note("a.md", "오직 믿음으로", ["은혜"]);
		expect(h.get("은혜")?.size).toBe(0);
		expect(h.ready(["은혜"], ["a.md", "b.md"])).toBe(true);
	});

	it("새 낱말은 모든 노트를, 이미 아는 낱말은 새 노트만 읽으면 된다", () => {
		const h = new BodyHits();
		h.want(["은혜"]);
		h.note("a.md", "은혜와 믿음", ["은혜"]);
		h.want(["은혜", "믿음"]);
		expect(h.missing("a.md", ["은혜", "믿음"])).toEqual(["믿음"]);
		expect(h.missing("c.md", ["은혜", "믿음"])).toEqual(["은혜", "믿음"]);
	});

	it("없어진 노트 · 읽지 못한 노트는 결과에서 빠진다", () => {
		const h = new BodyHits();
		h.want(["은혜"]);
		h.note("a.md", "은혜", ["은혜"]);
		h.forget("a.md");
		expect(h.get("은혜")?.has("a.md")).toBe(false);
		h.note("b.md", "은혜", ["은혜"]);
		h.skip("b.md", ["은혜"]);
		expect(h.get("은혜")?.has("b.md")).toBe(false);
		expect(h.ready(["은혜"], ["b.md"])).toBe(true);
	});

	it("낱말이 한도를 넘으면 오래 안 쓴 것부터 버린다 — 지금 쓰는 낱말은 남는다", () => {
		const h = new BodyHits();
		for (let i = 0; i < BODY_WORDS_MAX; i++) h.want([`w${i}`]);
		h.want(["w0"]);
		h.want(["새낱말"]);
		expect(h.size).toBe(BODY_WORDS_MAX);
		expect(h.get("w0")).toBeDefined();
		expect(h.get("w1")).toBeUndefined();
		expect(h.get("새낱말")).toBeDefined();
	});
});

describe("본문 낱말 조건", () => {
	const a = note("261129_청_거울", { world: L("📩 201 청소년부 설교"), doctrine: [L("🔖십자가")] });
	const b = note("261122_청_성경", { world: L("📩 201 청소년부 설교"), doctrine: [L("🔖부활")] });
	const c = note("값 없는 메모", null, "000. inbox");
	const hits = new Map<string, Set<string>>([
		["은혜", new Set([a.path, c.path])],
		["하나님의 나라", new Set([a.path])],
	]);
	const get = (w: string) => hits.get(w);

	it("건 낱말이 모두 본문에 든 노트만", () => {
		const f = emptyFilter();
		addBody(f, ["은혜"]);
		expect(runQuery([a, b, c], compileFilter(f, tax, undefined, get)).hits.map((h) => h.name)).toEqual([a.name, c.name]);
		addBody(f, ["하나님의 나라"]);
		expect(runQuery([a, b, c], compileFilter(f, tax, undefined, get)).hits.map((h) => h.name)).toEqual([a.name]);
	});

	it("값 조건 · 제목 낱말과 함께 걸린다", () => {
		const f = emptyFilter();
		addBody(f, ["은혜"]);
		f.axes.D.include = ["🔖부활"];
		expect(runQuery([a, b, c], compileFilter(f, tax, undefined, get)).hits).toHaveLength(0);
		f.axes.D.include = ["🔖십자가"];
		addTitles(f, ["거울"]);
		expect(matches(a, compileFilter(f, tax, undefined, get))).toBe(true);
	});

	it("아직 읽지 않은 낱말은 아무 노트도 맞지 않는다(읽는 대로 채워진다)", () => {
		const f = emptyFilter();
		addBody(f, ["처음 보는 낱말"]);
		expect(runQuery([a, b, c], compileFilter(f, tax, undefined, get)).hits).toHaveLength(0);
		expect(runQuery([a, b, c], compileFilter(f, tax)).hits).toHaveLength(0);
	});

	it("구절은 쪼개지 않는다 · 같은 낱말은 한 번만(대소문자 · 겹친 공백 무시)", () => {
		const f = emptyFilter();
		expect(addBody(f, ["하나님의  나라", "하나님의 나라", " "])).toBe(true);
		expect(f.body).toEqual(["하나님의 나라"]);
		expect(addBody(f, ["Grace", "grace"])).toBe(true);
		expect(f.body).toEqual(["하나님의 나라", "Grace"]);
		expect(addBody(f, ["GRACE"])).toBe(false);
	});

	it("조건이 있는 것으로 센다 · 값 없는 노트까지 본다 · 견주는 열쇠에 든다", () => {
		const f = emptyFilter();
		addBody(f, ["은혜"]);
		expect(isEmptyFilter(f)).toBe(false);
		expect(activeCount(f)).toBe(1);
		expect(searchesTitle(f)).toBe(true);
		expect(filterKey(f)).not.toBe(filterKey(emptyFilter()));
		const g = cloneFilter(f);
		g.body = ["은혜 "];
		expect(filterKey(g)).toBe(filterKey(f));
		expect(describeFilter(f, tax)).toBe("본문「은혜」");
	});

	it("저장된 조건을 되살린다 — 예전 판(본문 낱말 없음)도", () => {
		expect(normalizeFilter({ body: ["은혜", 3, "은혜"] }).body).toEqual(["은혜"]);
		expect(normalizeFilter({ titles: ["청"] }).body).toEqual([]);
		expect(cloneFilter({ ...emptyFilter(), body: undefined as unknown as string[] }).body).toEqual([]);
	});
});

describe("글자로 본문 낱말 넣기", () => {
	it("b:낱말 · 본문:낱말 · 따옴표로 구절", () => {
		const q = parseQuery('b:은혜 본문:믿음 b:"하나님의 나라" 거울 d:십자가', tax);
		expect(q.body).toEqual(["은혜", "믿음", "하나님의 나라"]);
		expect(q.text).toBe("거울");
		expect(q.adds).toEqual([{ axis: "D", value: "🔖십자가", exclude: false }]);
	});

	it("본문:\"구절\"도 한 덩어리 · 빈 것은 버린다", () => {
		expect(parseQuery('본문:"오직 은혜"', tax).body).toEqual(["오직 은혜"]);
		expect(parseQuery("b:", tax).body).toEqual([]);
	});
});

describe("조건 하나씩 빼기", () => {
	it("걸린 조건마다 하나 — 빼면 그 조건만 사라진다", () => {
		const f = emptyFilter();
		f.axes.D.include = ["🔖십자가", "🔖부활"];
		f.axes.R.exclude = ["📝완료"];
		f.tags = ["청소년부"];
		f.years = [2026];
		addTitles(f, ["거울"]);
		addBody(f, ["은혜"]);
		f.text = "치는 중";
		const parts = filterParts(f, tax);
		expect(parts.map((p) => p.label)).toEqual(["완료 빼고", "십자가", "부활", "#청소년부", "2026", "제목 「거울」", "본문 「은혜」", "제목 「치는 중」"]);
		const g = cloneFilter(f);
		parts[1].drop(g);
		expect(g.axes.D.include).toEqual(["🔖부활"]);
		expect(f.axes.D.include).toEqual(["🔖십자가", "🔖부활"]);
		const h = cloneFilter(f);
		parts[6].drop(h);
		parts[7].drop(h);
		expect(h.body).toEqual([]);
		expect(h.text).toBe("");
		expect(h.titles).toEqual(["거울"]);
	});

	it("보는 범위(탐색기 묶음 · 점검)는 조건으로 세지 않는다", () => {
		const f = emptyFilter();
		f.issue = "plain";
		f.scope = { label: "폴더", folders: ["a"], files: [] };
		expect(filterParts(f, tax)).toEqual([]);
	});
});

describe("링크 목록", () => {
	const one = () => 1;

	it("하나면 링크 하나 · 여럿이면 목록", () => {
		expect(linkList([{ path: "a/가.md", name: "가" }], one)).toBe("[[가]]");
		expect(
			linkList(
				[
					{ path: "a/가.md", name: "가" },
					{ path: "b/나.md", name: "나" },
				],
				one,
			),
		).toBe("- [[가]]\n- [[나]]");
	});

	it("같은 이름의 노트가 또 있으면 경로를 적는다", () => {
		expect(linkList([{ path: "a/가.md", name: "가" }], () => 2)).toBe("[[a/가|가]]");
	});
});
