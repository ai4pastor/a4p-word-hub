import { describe, expect, it } from "vitest";
import { backlinksOf, similarNotes } from "../src/related";
import { L, note } from "./helpers";

const W = L("📩 201 청소년부 설교");

describe("값이 겹치는 노트", () => {
	const me = note("나", { world: W, doctrine: [L("🔖십자가"), L("🔖부활")], tags: ["거울"] });
	const both = note("주제 둘", { world: W, doctrine: [L("🔖십자가"), L("🔖부활")] });
	const one = note("주제 하나", { doctrine: [L("🔖십자가")] });
	const tag = note("태그만", { tags: ["거울"] });
	const area = note("영역만", { world: W });
	const none = note("안 겹침", { doctrine: [L("🔖성령님")] });
	const all = [me, both, one, tag, area, none];

	it("많이 겹치는 순 — 자기 자신과 안 겹치는 노트는 빠진다", () => {
		const out = similarNotes(me, all);
		expect(out.map((s) => s.rec.name)).toEqual(["주제 둘", "주제 하나", "태그만"]);
	});

	it("영역만 같은 노트는 이어진 노트로 보지 않는다", () => {
		expect(similarNotes(me, all).some((s) => s.rec.name === "영역만")).toBe(false);
	});

	it("겹친 값을 주제 → 태그 → 영역 차례로 알려 준다", () => {
		const s = similarNotes(me, all)[0];
		expect(s.shared.map((x) => `${x.kind}:${x.value}`)).toEqual(["D:🔖십자가", "D:🔖부활", "W:📩 201 청소년부 설교"]);
	});

	it("흔한 값보다 드문 값이 겹친 노트가 더 가깝다", () => {
		const many = Array.from({ length: 30 }, (_, i) => note(`흔함${i}`, { doctrine: [L("🔖십자가")] }));
		const rare = note("드문 주제", { doctrine: [L("🔖부활")] });
		const out = similarNotes(me, [me, ...many, rare], 3);
		expect(out[0].rec.name).toBe("드문 주제");
	});

	it("주제도 태그도 없는 노트는 이어진 노트가 없다 · 개수 한도를 지킨다", () => {
		expect(similarNotes(area, all)).toEqual([]);
		expect(similarNotes(me, all, 1)).toHaveLength(1);
	});
});

describe("링크한 노트", () => {
	it("그 노트를 링크한 노트만 — 자기 자신은 뺀다", () => {
		const links = { "a.md": { "t.md": 2, "x.md": 1 }, "b.md": { "x.md": 1 }, "c.md": { "t.md": 1 }, "t.md": { "t.md": 1 } };
		expect(backlinksOf("t.md", links).sort()).toEqual(["a.md", "c.md"]);
		expect(backlinksOf("없음.md", links)).toEqual([]);
	});
});
