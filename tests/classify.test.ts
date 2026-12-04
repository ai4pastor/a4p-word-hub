import { describe, expect, it } from "vitest";
import { buildClassifyOps, CurrentValues, defaultClassifyOptions, readProposal, scanTemplate } from "../src/classify";
import { applyOp, EditContext, planNote, resolvePlain, revertChange, singleAxes } from "../src/edit";
import { AxisId, DEFAULT_PROPS, DEFAULT_RULES } from "../src/types";
import { Frontmatter } from "../src/values";
import { L, sampleTaxonomy } from "./helpers";

const tax = sampleTaxonomy();
const ctx: EditContext = {
	single: singleAxes(DEFAULT_RULES),
	resolvePlain: (axis, text) => resolvePlain(tax, axis, text),
};
const resolve = (axis: AxisId, name: string) => resolvePlain(tax, axis, name);
const W201 = "📩 201 청소년부 설교";
const W203 = "📩 203 대예배 설교";

function current(fm: Frontmatter): CurrentValues {
	const names = (key: string) => {
		const v = fm[key];
		const arr = v === undefined || v === null ? [] : Array.isArray(v) ? v : [v];
		return arr.map((x) => String(x).replace(/^\[\[/, "").replace(/\]\]$/, ""));
	};
	return {
		values: { W: names("world"), O: names("outcome"), R: names("route"), D: names("doctrine") },
		plain: { W: [], O: [], R: [], D: [] },
		tags: names("tags"),
	};
}

/** 분류 템플릿이 하는 일 흉내 — 네 축과 태그를 통째로 적는다 */
function templateWrites(fm: Frontmatter): Frontmatter {
	const after = JSON.parse(JSON.stringify(fm)) as Frontmatter;
	after.world = [L(W203)];
	after.outcome = [L("🏷️ 설교")];
	after.route = [L("📝입력")];
	after.doctrine = [L("🔖십자가"), L("🔖부활"), L("🔖없는값")];
	after.tags = ["산상수훈", "#청년사역"];
	return after;
}

describe("제안 읽기", () => {
	it("템플릿이 바꾼 칸과 값 이름을 읽는다", () => {
		const before: Frontmatter = { world: L(W201), route: L("📝완료"), author: "" };
		const p = readProposal(before, templateWrites(before), DEFAULT_PROPS);
		expect(p.values.W).toEqual([W203]);
		expect(p.values.R).toEqual(["📝입력"]);
		expect(p.values.D).toEqual(["🔖십자가", "🔖부활", "🔖없는값"]);
		expect(p.tags).toEqual(["산상수훈", "청년사역"]);
		expect(p.touched.sort()).toEqual(["D", "O", "R", "W", "tags"]);
		expect(p.otherKeys).toEqual([]);
	});

	it("손대지 않은 칸은 touched에 없다 · 그 밖의 속성은 따로 알린다", () => {
		const before: Frontmatter = { world: [L(W201)], doctrine: [L("🔖십자가")] };
		const after: Frontmatter = { world: [L(W201)], doctrine: [L("🔖부활")], modified: "2026-12-04" };
		const p = readProposal(before, after, DEFAULT_PROPS);
		expect(p.touched).toEqual(["D"]);
		expect(p.otherKeys).toEqual(["modified"]);
	});
});

describe("제안 → 고칠 내용", () => {
	it("값 없는 노트: 네 축과 태그를 채우고, 목록 밖 값은 뺀다", () => {
		const fm: Frontmatter = {};
		const p = readProposal(fm, templateWrites(fm), DEFAULT_PROPS);
		const built = buildClassifyOps(p, current(fm), defaultClassifyOptions(), resolve);
		expect(built.dropped).toEqual([{ axis: "D", value: "🔖없는값" }]);
		expect(built.kept).toEqual([]);
		const changes = planNote(fm, built.ops, DEFAULT_PROPS, ctx);
		const after = Object.fromEntries(changes.map((c) => [c.key, c.after]));
		expect(after.world).toEqual([L(W203)]);
		expect(after.outcome).toEqual([L("🏷️ 설교")]);
		// route는 값이 하나뿐인 축 — 글 한 줄로
		expect(after.route).toBe(L("📝입력"));
		expect(after.doctrine).toEqual([L("🔖십자가"), L("🔖부활")]);
		expect(after.tags).toEqual(["산상수훈", "청년사역"]);
	});

	it("다시 분류: Route는 값이 있으면 그대로(따로 켜야 바꾼다)", () => {
		const fm: Frontmatter = { world: L(W201), route: L("📝완료") };
		const p = readProposal(fm, templateWrites(fm), DEFAULT_PROPS);
		const built = buildClassifyOps(p, current(fm), defaultClassifyOptions(), resolve);
		expect(built.kept).toEqual(["R"]);
		const keys = planNote(fm, built.ops, DEFAULT_PROPS, ctx).map((c) => c.key);
		expect(keys).not.toContain("route");
		expect(keys).toContain("world");

		const opt = defaultClassifyOptions();
		opt.overwriteRoute = true;
		const forced = buildClassifyOps(p, current(fm), opt, resolve);
		const route = planNote(fm, forced.ops, DEFAULT_PROPS, ctx).find((c) => c.key === "route");
		expect(route?.after).toBe(L("📝입력"));
	});

	it("빈 칸만 채우기: 값이 있는 칸은 건드리지 않는다", () => {
		const fm: Frontmatter = { world: L(W201), tags: ["기존"] };
		const p = readProposal(fm, templateWrites(fm), DEFAULT_PROPS);
		const opt = defaultClassifyOptions();
		opt.existing = "keep";
		const built = buildClassifyOps(p, current(fm), opt, resolve);
		expect(built.kept.sort()).toEqual(["W", "tags"]);
		const keys = planNote(fm, built.ops, DEFAULT_PROPS, ctx).map((c) => c.key).sort();
		expect(keys).toEqual(["doctrine", "outcome", "route"]);
	});

	it("덧붙이기: 있는 값은 두고 제안을 더한다 · Route는 그대로", () => {
		const fm: Frontmatter = { world: L(W201), doctrine: [L("🔖성육신")], route: L("📝완료"), tags: ["기존"] };
		const p = readProposal(fm, templateWrites(fm), DEFAULT_PROPS);
		const opt = defaultClassifyOptions();
		opt.existing = "append";
		const built = buildClassifyOps(p, current(fm), opt, resolve);
		const after = Object.fromEntries(planNote(fm, built.ops, DEFAULT_PROPS, ctx).map((c) => [c.key, c.after]));
		expect(after.world).toEqual([L(W201), L(W203)]);
		expect(after.doctrine).toEqual([L("🔖성육신"), L("🔖십자가"), L("🔖부활")]);
		expect(after.tags).toEqual(["기존", "산상수훈", "청년사역"]);
		expect("route" in after).toBe(false);
	});

	it("칸을 끄면 그 칸은 쓰지 않는다", () => {
		const fm: Frontmatter = {};
		const p = readProposal(fm, templateWrites(fm), DEFAULT_PROPS);
		const opt = defaultClassifyOptions();
		opt.use.D = false;
		opt.use.tags = false;
		const built = buildClassifyOps(p, current(fm), opt, resolve);
		expect(built.ops.map((o) => o.kind)).toEqual(["setAll", "setAll", "setAll"]);
		expect(built.dropped).toEqual([]);
	});

	it("제안이 빈 칸은 값을 지우지 않는다", () => {
		const fm: Frontmatter = { doctrine: [L("🔖십자가")], tags: ["기존"] };
		const after: Frontmatter = { doctrine: [], tags: [], world: [L(W203)] };
		const p = readProposal(fm, after, DEFAULT_PROPS);
		const built = buildClassifyOps(p, current(fm), defaultClassifyOptions(), resolve);
		const keys = planNote(fm, built.ops, DEFAULT_PROPS, ctx).map((c) => c.key);
		expect(keys).toEqual(["world"]);
		expect(built.empty).toEqual(["D", "tags"]);
	});

	it("기호 없이 적은 제안도 PKM 폴더의 값으로 맞춘다", () => {
		const fm: Frontmatter = {};
		const after: Frontmatter = { outcome: ["설교"], world: ["[[201 청소년부 설교]]"] };
		const p = readProposal(fm, after, DEFAULT_PROPS);
		const built = buildClassifyOps(p, current(fm), defaultClassifyOptions(), resolve);
		expect(built.ops).toEqual([
			{ kind: "setAll", axis: "W", values: [W201] },
			{ kind: "setAll", axis: "O", values: ["🏷️ 설교"] },
		]);
	});
});

describe("여러 값으로 정하기 · 태그", () => {
	it("같은 값이면(순서만 달라도) 쓰지 않는다", () => {
		const fm: Frontmatter = { doctrine: [L("🔖부활"), L("🔖십자가")] };
		expect(applyOp(fm, { kind: "setAll", axis: "D", values: ["🔖십자가", "🔖부활"] }, DEFAULT_PROPS, ctx)).toBe(false);
		expect(fm.doctrine).toEqual([L("🔖부활"), L("🔖십자가")]);
	});

	it("글 한 줄로 적힌 속성은 값이 하나면 글 한 줄로 둔다", () => {
		const fm: Frontmatter = { world: L(W201) };
		expect(applyOp(fm, { kind: "setAll", axis: "W", values: [W203] }, DEFAULT_PROPS, ctx)).toBe(true);
		expect(fm.world).toBe(L(W203));
	});

	it("글자로 적힌 값은 링크로 바꿔 적는다 · 별칭 붙은 링크는 원문 그대로", () => {
		const fm: Frontmatter = { doctrine: ["십자가", "[[🔖부활|부활]]"] };
		expect(applyOp(fm, { kind: "setAll", axis: "D", values: ["🔖십자가", "🔖부활"] }, DEFAULT_PROPS, ctx)).toBe(true);
		expect(fm.doctrine).toEqual([L("🔖십자가"), "[[🔖부활|부활]]"]);
	});

	it("빈 목록은 아무것도 하지 않는다", () => {
		const fm: Frontmatter = { doctrine: [L("🔖십자가")], tags: ["a"] };
		expect(applyOp(fm, { kind: "setAll", axis: "D", values: [] }, DEFAULT_PROPS, ctx)).toBe(false);
		expect(applyOp(fm, { kind: "tags", values: [] }, DEFAULT_PROPS, ctx)).toBe(false);
		expect(fm).toEqual({ doctrine: [L("🔖십자가")], tags: ["a"] });
	});

	it("태그: #을 떼고 목록으로 · 같으면 쓰지 않는다 · 되돌릴 수 있다", () => {
		const fm: Frontmatter = { tags: "옛태그" };
		const ops = [{ kind: "tags" as const, values: ["#산상수훈", "청년사역", "산상수훈"] }];
		const changes = planNote(fm, ops, DEFAULT_PROPS, ctx);
		expect(changes).toEqual([{ key: "tags", before: "옛태그", after: ["산상수훈", "청년사역"] }]);
		applyOp(fm, ops[0], DEFAULT_PROPS, ctx);
		expect(applyOp(fm, { kind: "tags", values: ["청년사역", "산상수훈"] }, DEFAULT_PROPS, ctx)).toBe(false);
		expect(revertChange(fm, changes[0])).toBe(true);
		expect(fm.tags).toBe("옛태그");
	});
});

describe("템플릿 살펴보기", () => {
	it("바깥 주소 · 속성 쓰기 · 물음창 · 다른 쓰기를 어림한다", () => {
		const text = [
			'await tp.obsidian.requestUrl({ url: "https://api.openai.com/v1/chat/completions" });',
			'await tp.obsidian.requestUrl({ url: "https://api.openai.com/v1/other" });',
			"await tp.app.fileManager.processFrontMatter(file, (fm) => { fm.world = []; });",
		].join("\n");
		expect(scanTemplate(text)).toEqual({ hosts: ["api.openai.com"], prompts: false, writesFrontmatter: true, otherWrites: false });
		const other = scanTemplate('const a = await tp.system.suggester(["a"], ["a"]); await app.vault.modify(file, "x");');
		expect(other).toEqual({ hosts: [], prompts: true, writesFrontmatter: false, otherWrites: true });
	});
});
