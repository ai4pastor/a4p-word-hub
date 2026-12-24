import { beforeEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { Notice, TFile } from "./obsidian-stub";
import type WordHubPlugin from "../src/main";
import { DEFAULT_PROPS, DEFAULT_RULES } from "../src/types";
import { Frontmatter } from "../src/values";
import { HubWriter } from "../src/writer";
import { L, sampleTaxonomy } from "./helpers";

/**
 * 쓰기 · 되돌리기 — 가짜 볼트로 본다.
 * 노트의 머리말은 notes에 객체로 들고, processFrontMatter는 그 객체를 그 자리에서 고친다(옵시디언과 같다).
 */

const HISTORY = ".obsidian/plugins/a4p-word-hub/history.json";

interface Fake {
	writer: HubWriter;
	notes: Map<string, Frontmatter>;
	disk: Map<string, string>;
	/** 이 경로로 가는 쓰기는 실패한다 */
	failing: Set<string>;
	/** processFrontMatter가 불린 경로(차례대로) */
	calls: string[];
	/** 쓰기 직전에 부르는 갈고리 */
	hook: { before: ((path: string) => void) | null };
	/** 캐시가 들고 있는 낡은 머리말(경로별) — 있으면 캐시는 이것을 돌려준다(파일은 notes가 진짜) */
	stale: Map<string, Frontmatter>;
	rename(from: string, to: string): void;
	saved(): { label: string; items: { path: string; changes: unknown[] }[] }[];
}

function fake(initial: Record<string, Frontmatter>): Fake {
	const notes = new Map<string, Frontmatter>(Object.entries(initial));
	const files = new Map<string, TFile>();
	for (const path of notes.keys()) files.set(path, new TFile(path));
	const disk = new Map<string, string>();
	const failing = new Set<string>();
	const calls: string[] = [];
	const hook: Fake["hook"] = { before: null };
	const stale = new Map<string, Frontmatter>();
	const app = {
		vault: {
			getAbstractFileByPath: (path: string) => files.get(path) ?? null,
			// 파일의 글 — 머리말을 YAML로 적어 돌려준다(캐시와 달리 늘 지금 값)
			read: async (file: TFile) => `---\n${stringify(notes.get(file.path) ?? {})}---\n본문\n`,
			adapter: {
				exists: async (path: string) => disk.has(path),
				read: async (path: string) => disk.get(path) ?? "",
				write: async (path: string, data: string) => void disk.set(path, data),
			},
		},
		metadataCache: { getFileCache: (file: TFile) => ({ frontmatter: stale.get(file.path) ?? notes.get(file.path) }) },
		fileManager: {
			processFrontMatter: async (file: TFile, fn: (fm: Frontmatter) => void) => {
				hook.before?.(file.path);
				calls.push(file.path);
				if (failing.has(file.path)) throw new Error("쓰지 못함");
				fn(notes.get(file.path) as Frontmatter);
			},
		},
		workspace: { getLeavesOfType: () => [] },
	};
	const plugin = {
		app,
		manifest: { dir: ".obsidian/plugins/a4p-word-hub" },
		settings: { props: DEFAULT_PROPS, rules: DEFAULT_RULES },
		store: { taxonomy: sampleTaxonomy() },
	} as unknown as WordHubPlugin;
	return {
		writer: new HubWriter(plugin),
		notes,
		disk,
		failing,
		calls,
		hook,
		stale,
		rename(from, to) {
			const file = files.get(from) as TFile;
			files.delete(from);
			file.move(to);
			files.set(to, file);
			notes.set(to, notes.get(from) as Frontmatter);
			notes.delete(from);
		},
		saved: () => JSON.parse(disk.get(HISTORY) ?? "[]"),
	};
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const ADD = [{ kind: "add" as const, axis: "D" as const, value: "🔖부활" }];

beforeEach(() => {
	Notice.shown.length = 0;
});

describe("쓰기 · 되돌리기", () => {
	it("쓴 것은 기록에 남고, 되돌리면 원래대로", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖십자가")] }, "b.md": { doctrine: [L("🔖부활")] } });
		const plan = f.writer.plan(["a.md", "b.md"], ADD, "부활 더하기");
		expect(plan.notes.map((n) => n.file.path)).toEqual(["a.md"]);
		expect(plan.unchanged).toBe(1);
		const res = await f.writer.apply(plan);
		expect(res.written).toBe(1);
		expect(f.notes.get("a.md")).toEqual({ doctrine: [L("🔖십자가"), L("🔖부활")] });
		expect(f.saved()).toHaveLength(1);
		expect(f.saved()[0].items.map((i) => i.path)).toEqual(["a.md"]);
		const undone = await f.writer.undoLast();
		expect(undone).toMatchObject({ restored: 1, skipped: 0, missing: 0, failed: 0 });
		expect(f.notes.get("a.md")).toEqual({ doctrine: [L("🔖십자가")] });
		expect(f.saved()).toEqual([]);
		expect(await f.writer.undoLast()).toBeNull();
	});

	it("여러 노트를 쓰는 도중에도 기록을 저장한다 — 도중에 꺼져도 이미 쓴 노트는 되돌릴 수 있다", async () => {
		const initial: Record<string, Frontmatter> = {};
		for (let i = 0; i < 45; i++) initial[`n${String(i).padStart(2, "0")}.md`] = { doctrine: [L("🔖십자가")] };
		const f = fake(initial);
		let seenAt30 = -1;
		f.hook.before = (path) => {
			if (path === "n30.md") seenAt30 = f.saved()[0]?.items.length ?? 0;
		};
		const res = await f.writer.apply(f.writer.plan(Object.keys(initial), ADD, "부활 더하기"));
		expect(res.written).toBe(45);
		// 31번째 노트를 쓰기 직전, 디스크의 기록에는 앞의 노트가 이미 들어 있다
		expect(seenAt30).toBeGreaterThanOrEqual(20);
		expect(f.saved()[0].items).toHaveLength(45);
	});

	it("미리보기 뒤에 노트가 바뀌어 고칠 것이 없어졌으면 그 노트는 건드리지 않는다", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖십자가")] }, "b.md": { doctrine: [L("🔖십자가")] } });
		const plan = f.writer.plan(["a.md", "b.md"], ADD, "부활 더하기");
		// 미리보기를 보는 사이 사람이 a에 같은 값을 직접 넣었다
		f.notes.set("a.md", { doctrine: [L("🔖십자가"), L("🔖부활")] });
		const res = await f.writer.apply(plan);
		expect(res.written).toBe(1);
		expect(f.calls).toEqual(["b.md"]);
	});

	it("쓰지 못한 노트는 실패로 세고 기록에 넣지 않는다", async () => {
		const f = fake({ "a.md": { doctrine: [] }, "b.md": { doctrine: [] } });
		f.failing.add("a.md");
		const res = await f.writer.apply(f.writer.plan(["a.md", "b.md"], ADD, "부활 더하기"));
		expect(res.failed).toEqual(["a.md"]);
		expect(f.saved()[0].items.map((i) => i.path)).toEqual(["b.md"]);
	});

	it("되돌리다 쓰지 못한 노트는 기록에 남는다 — 한 번 더 되돌릴 수 있다", async () => {
		const f = fake({ "a.md": { doctrine: [] }, "b.md": { doctrine: [] } });
		await f.writer.apply(f.writer.plan(["a.md", "b.md"], ADD, "부활 더하기"));
		f.failing.add("b.md");
		const first = await f.writer.undoLast();
		expect(first).toMatchObject({ restored: 1, failed: 1, skipped: 0 });
		expect(f.saved()[0].items.map((i) => i.path)).toEqual(["b.md"]);
		f.failing.clear();
		const second = await f.writer.undoLast();
		expect(second).toMatchObject({ restored: 1, failed: 0 });
		expect(f.notes.get("b.md")).toEqual({ doctrine: [] });
		expect(f.saved()).toEqual([]);
	});

	it("그새 사람이 고친 속성은 건드리지 않는다", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖십자가")] } });
		await f.writer.apply(f.writer.plan(["a.md"], ADD, "부활 더하기"));
		f.notes.set("a.md", { doctrine: [L("🔖성육신")] });
		const res = await f.writer.undoLast();
		expect(res).toMatchObject({ restored: 0, skipped: 1 });
		expect(f.notes.get("a.md")).toEqual({ doctrine: [L("🔖성육신")] });
		expect(f.calls).toEqual(["a.md"]);
	});

	it("고친 뒤 이름을 바꾸거나 옮긴 노트도 되돌린다", async () => {
		const f = fake({ "설교/a.md": { doctrine: [] }, "설교/b.md": { doctrine: [] } });
		await f.writer.apply(f.writer.plan(["설교/a.md", "설교/b.md"], ADD, "부활 더하기"));
		// 노트 하나는 이름을, 나머지는 폴더째 옮긴다
		f.rename("설교/a.md", "설교/가.md");
		f.writer.onRename("설교/a.md", "설교/가.md");
		await tick();
		f.rename("설교/가.md", "주일/가.md");
		f.rename("설교/b.md", "주일/b.md");
		f.writer.onRename("설교", "주일");
		await tick();
		expect(f.saved()[0].items.map((i) => i.path).sort()).toEqual(["주일/b.md", "주일/가.md"]);
		const res = await f.writer.undoLast();
		expect(res).toMatchObject({ restored: 2, missing: 0 });
		expect(f.notes.get("주일/가.md")).toEqual({ doctrine: [] });
	});

	it("모양이 다른 기록 항목이 섞여 있어도 되돌리기가 멈추지 않는다", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖부활")] } });
		f.disk.set(
			HISTORY,
			JSON.stringify([
				{ id: 1, label: "깨진 작업", time: 1, items: [{ path: "x.md" }, "글자", null] },
				{ id: 2, label: "멀쩡한 작업", time: 2, items: [{ path: "a.md", changes: [{ key: "doctrine", before: [], after: [L("🔖부활")] }] }, { path: 3 }] },
			]),
		);
		const last = await f.writer.last();
		expect(last?.label).toBe("멀쩡한 작업");
		expect(last?.items).toHaveLength(1);
		const res = await f.writer.undoLast();
		expect(res).toMatchObject({ label: "멀쩡한 작업", restored: 1 });
		expect(f.notes.get("a.md")).toEqual({ doctrine: [] });
		expect(await f.writer.undoLast()).toBeNull();
	});

	it("기록 파일이 글자로 깨져 있어도 새 작업은 기록된다", async () => {
		const f = fake({ "a.md": { doctrine: [] } });
		f.disk.set(HISTORY, "{ 깨진 글");
		const res = await f.writer.apply(f.writer.plan(["a.md"], ADD, "부활 더하기"));
		expect(res.written).toBe(1);
		expect(f.saved()).toHaveLength(1);
	});
});

describe("캐시가 쓰기를 못 따라왔을 때", () => {
	it("방금 고친 노트를 곧바로 되돌려도 되돌린다(캐시는 고치기 전 값)", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖십자가")] } });
		const before = { doctrine: [L("🔖십자가")] };
		await f.writer.apply(f.writer.plan(["a.md"], ADD, "부활 더하기"));
		expect(f.notes.get("a.md")).toEqual({ doctrine: [L("🔖십자가"), L("🔖부활")] });
		// 캐시는 아직 고치기 전 값을 들고 있다
		f.stale.set("a.md", before);
		const res = await f.writer.undoLast();
		expect(res).toMatchObject({ restored: 1, skipped: 0 });
		expect(f.notes.get("a.md")).toEqual({ doctrine: [L("🔖십자가")] });
		expect(f.saved()).toHaveLength(0);
	});

	it("캐시로는 고칠 것이 없어 보여도 파일이 다르면 쓴다", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖십자가")] } });
		const plan = f.writer.plan(["a.md"], ADD, "부활 더하기");
		// 미리보기 뒤에 캐시만 「이미 부활이 있다」고 잘못 들고 있다
		f.stale.set("a.md", { doctrine: [L("🔖십자가"), L("🔖부활")] });
		const res = await f.writer.apply(plan);
		expect(res.written).toBe(1);
		expect(f.notes.get("a.md")).toEqual({ doctrine: [L("🔖십자가"), L("🔖부활")] });
	});

	it("파일도 그대로면 쓰지 않는다(머리말을 다시 적지 않게)", async () => {
		const f = fake({ "a.md": { doctrine: [L("🔖십자가")] } });
		const plan = f.writer.plan(["a.md"], ADD, "부활 더하기");
		// 미리보기 뒤에 다른 곳에서 이미 부활을 넣었다
		f.notes.set("a.md", { doctrine: [L("🔖십자가"), L("🔖부활")] });
		const res = await f.writer.apply(plan);
		expect(res.written).toBe(0);
		expect(f.calls).toEqual([]);
	});
});
