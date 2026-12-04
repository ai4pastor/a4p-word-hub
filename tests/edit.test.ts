import { describe, expect, it } from "vitest";
import { applyOp, describeChange, describeProp, EditContext, EditOp, planNote, rawKey, resolvePlain, revertChange, singleAxes, tagName } from "../src/edit";
import { DEFAULT_PROPS, DEFAULT_RULES } from "../src/types";
import { Frontmatter } from "../src/values";
import { L, sampleTaxonomy } from "./helpers";

const tax = sampleTaxonomy();
const ctx: EditContext = {
	single: singleAxes(DEFAULT_RULES),
	resolvePlain: (axis, text) => resolvePlain(tax, axis, text),
};
const W201 = "📩 201 청소년부 설교";
const W203 = "📩 203 대예배 설교";

function run(fm: Frontmatter, ...ops: EditOp[]): boolean[] {
	return ops.map((op) => applyOp(fm, op, DEFAULT_PROPS, ctx));
}

describe("값 이름 비교", () => {
	it("링크 · 경로형 · 별칭 · 글자", () => {
		expect(rawKey("[[🔖십자가]]")).toBe("🔖십자가");
		expect(rawKey("[[900/PKM/🔖십자가|십자가]]")).toBe("🔖십자가");
		expect(rawKey(" 십자가 ")).toBe("십자가");
	});
});

describe("더하기", () => {
	it("목록에 더한다 · 이미 있으면 그대로", () => {
		const fm: Frontmatter = { doctrine: [L("🔖십자가")] };
		expect(run(fm, { kind: "add", axis: "D", value: "🔖부활" }, { kind: "add", axis: "D", value: "🔖십자가" })).toEqual([true, false]);
		expect(fm.doctrine).toEqual([L("🔖십자가"), L("🔖부활")]);
	});

	it("글 한 줄로 적힌 속성은 둘이 되면 목록으로", () => {
		const fm: Frontmatter = { world: L(W201) };
		run(fm, { kind: "add", axis: "W", value: W203 });
		expect(fm.world).toEqual([L(W201), L(W203)]);
	});

	it("없던 속성은 목록으로 만든다 · 빈 항목은 걷어 낸다", () => {
		const fm: Frontmatter = { world: [L(W201), null] };
		run(fm, { kind: "add", axis: "D", value: "🔖부활" }, { kind: "add", axis: "W", value: W203 });
		expect(fm.doctrine).toEqual([L("🔖부활")]);
		expect(fm.world).toEqual([L(W201), L(W203)]);
	});

	it("하나뿐인 축(route)은 바꾼다 — 원래 모양(글 한 줄 / 목록) 유지", () => {
		const scalar: Frontmatter = { route: L("📝입력") };
		const list: Frontmatter = { route: [L("📝입력")] };
		const none: Frontmatter = {};
		for (const fm of [scalar, list, none]) run(fm, { kind: "add", axis: "R", value: "📝완료" });
		expect(scalar.route).toBe(L("📝완료"));
		expect(list.route).toEqual([L("📝완료")]);
		expect(none.route).toBe(L("📝완료"));
	});

	it("같은 이름이 글자로 적혀 있으면 링크로 바꿔 넣는다", () => {
		const fm: Frontmatter = { doctrine: ["🔖십자가", L("🔖부활")] };
		expect(run(fm, { kind: "add", axis: "D", value: "🔖십자가" })).toEqual([true]);
		expect(fm.doctrine).toEqual([L("🔖부활"), L("🔖십자가")]);
	});
});

describe("빼기", () => {
	it("값을 뺀다 · 없으면 그대로", () => {
		const fm: Frontmatter = { doctrine: [L("🔖십자가"), L("🔖부활")] };
		expect(run(fm, { kind: "remove", axis: "D", value: "🔖십자가" }, { kind: "remove", axis: "D", value: "🔖성육신" })).toEqual([true, false]);
		expect(fm.doctrine).toEqual([L("🔖부활")]);
	});

	it("마지막 값을 빼면 줄은 남기고 비운다", () => {
		const list: Frontmatter = { doctrine: [L("🔖십자가")] };
		const scalar: Frontmatter = { route: L("📝입력") };
		run(list, { kind: "remove", axis: "D", value: "🔖십자가" });
		run(scalar, { kind: "remove", axis: "R", value: "📝입력" });
		expect(list).toEqual({ doctrine: null });
		expect(scalar).toEqual({ route: null });
	});

	it("글 한 줄 world가 둘에서 하나로 줄어도 목록은 목록으로", () => {
		const fm: Frontmatter = { world: [L(W201), L(W203)] };
		run(fm, { kind: "remove", axis: "W", value: W203 });
		expect(fm.world).toEqual([L(W201)]);
	});

	it("글자로 적힌 값 · 경로형 링크도 이름으로 뺀다", () => {
		const fm: Frontmatter = { doctrine: ["십자가", L("900/PKM/🔖부활")] };
		run(fm, { kind: "remove", axis: "D", value: "십자가" }, { kind: "remove", axis: "D", value: "🔖부활" });
		expect(fm.doctrine).toBeNull();
	});

	it("넘친 route에서 하나 빼기", () => {
		const fm: Frontmatter = { route: [L("📝입력"), L("📝완료")] };
		run(fm, { kind: "remove", axis: "R", value: "📝입력" });
		expect(fm.route).toEqual([L("📝완료")]);
	});
});

describe("바꾸기 · 정하기", () => {
	it("from이 있는 노트만 · 바꾼 값이 이미 있으면 겹치지 않게", () => {
		const fm: Frontmatter = { doctrine: [L("🔖십자가"), L("🔖부활")] };
		expect(run(fm, { kind: "replace", axis: "D", from: "🔖성육신", to: "🔖부활" })).toEqual([false]);
		run(fm, { kind: "replace", axis: "D", from: "🔖십자가", to: "🔖부활" });
		expect(fm.doctrine).toEqual([L("🔖부활")]);
	});

	it("글 한 줄은 글 한 줄로", () => {
		const fm: Frontmatter = { world: L(W201) };
		run(fm, { kind: "replace", axis: "W", from: W201, to: W203 });
		expect(fm.world).toBe(L(W203));
	});

	it("정하기 — 그 축을 값 하나로", () => {
		const fm: Frontmatter = { route: [L("📝입력"), L("📝작업")] };
		expect(run(fm, { kind: "set", axis: "R", value: "📝완료" }, { kind: "set", axis: "R", value: "📝완료" })).toEqual([true, false]);
		expect(fm.route).toEqual([L("📝완료")]);
	});
});

describe("링크로 바꾸기", () => {
	it("맞는 값이 있는 글자만 링크로 — 비슷한 값으로 짐작하지 않는다", () => {
		const fm: Frontmatter = { world: "201 청소년부 설교", doctrine: ["십자가", "없는주제", L("🔖부활")], route: "📝완료" };
		expect(run(fm, { kind: "linkify", axis: "W" }, { kind: "linkify", axis: "D" }, { kind: "linkify", axis: "R" }, { kind: "linkify", axis: "O" })).toEqual([true, true, true, false]);
		expect(fm.world).toBe(L(W201));
		expect(fm.doctrine).toEqual([L("🔖십자가"), "없는주제", L("🔖부활")]);
		expect(fm.route).toBe(L("📝완료"));
		expect(resolvePlain(tax, "D", "성령")).toBeNull();
	});
});

describe("미리보기 계획과 되돌리기", () => {
	const ops: EditOp[] = [
		{ kind: "replace", axis: "D", from: "🔖십자가", to: "🔖부활" },
		{ kind: "set", axis: "R", value: "📝완료" },
	];

	it("원본은 건드리지 않고 바뀔 속성만 알려 준다", () => {
		const fm: Frontmatter = { created: "2026-01-01", world: L(W201), doctrine: [L("🔖십자가")], route: L("📝완료") };
		const snapshot = JSON.stringify(fm);
		const changes = planNote(fm, ops, DEFAULT_PROPS, ctx);
		expect(JSON.stringify(fm)).toBe(snapshot);
		expect(changes).toEqual([{ key: "doctrine", before: [L("🔖십자가")], after: [L("🔖부활")] }]);
	});

	it("바뀔 것이 없으면 빈 계획 — 그런 노트는 쓰지 않는다", () => {
		expect(planNote({ doctrine: [L("🔖부활")], route: L("📝완료") }, ops, DEFAULT_PROPS, ctx)).toEqual([]);
		expect(planNote(null, [{ kind: "remove", axis: "D", value: "🔖부활" }], DEFAULT_PROPS, ctx)).toEqual([]);
	});

	it("없던 속성이 생기면 before는 undefined", () => {
		const changes = planNote({ world: L(W201) }, ops, DEFAULT_PROPS, ctx);
		expect(changes).toEqual([{ key: "route", before: undefined, after: L("📝완료") }]);
	});

	it("되돌리기 — 그새 고친 속성은 건드리지 않는다", () => {
		const fm: Frontmatter = { world: L(W201), doctrine: [L("🔖십자가")] };
		const changes = planNote(fm, ops, DEFAULT_PROPS, ctx);
		for (const op of ops) applyOp(fm, op, DEFAULT_PROPS, ctx);
		expect(fm).toEqual({ world: L(W201), doctrine: [L("🔖부활")], route: L("📝완료") });
		// 사람이 그새 doctrine을 고쳤다
		fm.doctrine = [L("🔖부활"), L("🔖성육신")];
		const done = changes.map((c) => revertChange(fm, c));
		expect(done).toEqual([false, true]);
		expect(fm).toEqual({ world: L(W201), doctrine: [L("🔖부활"), L("🔖성육신")] });
	});

	it("속성 값을 화면 글자로", () => {
		expect(describeProp([L("🔖십자가"), L("900/🔖부활|부활"), null])).toBe("🔖십자가 · 🔖부활");
		expect(describeProp(L("📝완료"))).toBe("📝완료");
		expect(describeProp(["🏷️ 설교", L("🏷️ 연구")])).toBe("「🏷️ 설교」(글자) · 🏷️ 연구");
		expect(describeProp(null)).toBe("(비어 있음)");
		expect(describeProp(undefined)).toBe("(비어 있음)");
	});
});

describe("태그 하나 더하기 · 빼기", () => {
	it("더하기: 목록 끝에 · 이미 있으면(# 붙은 것도) 그대로 · 없던 속성은 만든다", () => {
		const fm: Frontmatter = { tags: ["#기도", "설교"] };
		expect(run(fm, { kind: "tagAdd", value: "#청년사역" }, { kind: "tagAdd", value: "기도" })).toEqual([true, false]);
		expect(fm.tags).toEqual(["#기도", "설교", "청년사역"]);
		const none: Frontmatter = { world: L(W201) };
		expect(run(none, { kind: "tagAdd", value: "새태그" })).toEqual([true]);
		expect(none.tags).toEqual(["새태그"]);
	});

	it("글 한 줄로 적힌 태그에 더하면 목록으로 · 다시 빼면 글 한 줄로", () => {
		const fm: Frontmatter = { tags: "기도" };
		run(fm, { kind: "tagAdd", value: "설교" });
		expect(fm.tags).toEqual(["기도", "설교"]);
		const one: Frontmatter = { tags: "기도" };
		expect(run(one, { kind: "tagRemove", value: "없는태그" })).toEqual([false]);
		expect(one.tags).toBe("기도");
	});

	it("빼기: 마지막 태그를 빼도 속성 줄은 남긴다 · 되돌릴 수 있다", () => {
		const fm: Frontmatter = { tags: ["기도", "설교"] };
		const ops: EditOp[] = [{ kind: "tagRemove", value: "기도" }];
		const changes = planNote(fm, ops, DEFAULT_PROPS, ctx);
		expect(changes).toEqual([{ key: "tags", before: ["기도", "설교"], after: ["설교"] }]);
		run(fm, ...ops, { kind: "tagRemove", value: "설교" });
		expect(fm.tags).toBeNull();
		expect("tags" in fm).toBe(true);
		const again: Frontmatter = { tags: ["설교"] };
		expect(revertChange(again, changes[0])).toBe(true);
		expect(again.tags).toEqual(["기도", "설교"]);
	});

	it("태그 이름: #과 공백 · 쓸 수 없는 글자를 뗀다 · 숫자만은 안 된다", () => {
		expect(tagName(" #청년 사역 ")).toBe("청년사역");
		expect(tagName("AI_목회/도구!?")).toBe("AI_목회/도구");
		expect(tagName("/묵상/")).toBe("묵상");
		expect(tagName("2026")).toBe("");
		expect(tagName("#")).toBe("");
	});
});

describe("아무 속성 넣기 · 빼기", () => {
	it("없던 속성 · 빈 칸에는 어느 방식이든 넣는다", () => {
		const fm: Frontmatter = { author: null, source: "" };
		expect(
			run(fm, { kind: "propSet", key: "author", value: "홍길동", mode: "skip" }, { kind: "propSet", key: "source", value: ["a"], mode: "skip" }, { kind: "propSet", key: "rating", value: 3, mode: "skip" }),
		).toEqual([true, true, true]);
		expect(fm).toEqual({ author: "홍길동", source: ["a"], rating: 3 });
	});

	it("값이 있으면: 건너뛰기 · 덮어쓰기 · 덧붙이기", () => {
		const fm: Frontmatter = { author: "가", source: ["a", "b"], done: false, rating: 3 };
		expect(run(fm, { kind: "propSet", key: "author", value: "나", mode: "skip" })).toEqual([false]);
		expect(run(fm, { kind: "propSet", key: "author", value: "나", mode: "append" })).toEqual([true]);
		expect(fm.author).toEqual(["가", "나"]);
		expect(run(fm, { kind: "propSet", key: "source", value: ["b", "c"], mode: "append" }, { kind: "propSet", key: "source", value: ["a"], mode: "append" })).toEqual([true, false]);
		expect(fm.source).toEqual(["a", "b", "c"]);
		// 숫자 · 체크에는 덧붙이지 않는다
		expect(run(fm, { kind: "propSet", key: "rating", value: 5, mode: "append" }, { kind: "propSet", key: "done", value: true, mode: "append" })).toEqual([false, false]);
		expect(run(fm, { kind: "propSet", key: "done", value: true, mode: "overwrite" }, { kind: "propSet", key: "done", value: true, mode: "overwrite" })).toEqual([true, false]);
		expect(fm.done).toBe(true);
	});

	it("빼기는 속성 줄째로 · 되돌리면 값이 돌아온다", () => {
		const fm: Frontmatter = { world: L(W201), author: "가" };
		const ops: EditOp[] = [{ kind: "propRemove", key: "author" }, { kind: "propRemove", key: "없는속성" }];
		const changes = planNote(fm, ops, DEFAULT_PROPS, ctx);
		expect(changes).toEqual([{ key: "author", before: "가", after: undefined }]);
		expect(run(fm, ...ops)).toEqual([true, false]);
		expect("author" in fm).toBe(false);
		expect(revertChange(fm, changes[0])).toBe(true);
		expect(fm.author).toBe("가");
	});

	it("미리보기 글자: WORD 축은 값 이름 · 태그는 # · 그 밖은 있는 그대로", () => {
		expect(describeChange("world", L(W201), DEFAULT_PROPS)).toBe(W201);
		expect(describeChange("tags", ["a", "#b"], DEFAULT_PROPS)).toBe("#a #b");
		expect(describeChange("author", "홍길동", DEFAULT_PROPS)).toBe("홍길동");
		expect(describeChange("source", ["a", "b"], DEFAULT_PROPS)).toBe("a · b");
		expect(describeChange("done", true, DEFAULT_PROPS)).toBe("✓ 켬");
		expect(describeChange("author", null, DEFAULT_PROPS)).toBe("(비어 있음)");
		expect(describeChange("author", undefined, DEFAULT_PROPS)).toBe("(속성 없음)");
	});
});
