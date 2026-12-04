import { describe, expect, it } from "vitest";
import type { App, Plugin } from "obsidian";
import { TFile, TFolder } from "./obsidian-stub";
import { DEFAULT_SETTINGS, HubSettings } from "../src/settings-data";
import { HubStore } from "../src/store";
import { Frontmatter } from "../src/values";
import { L } from "./helpers";

/** 색인 — 가짜 볼트로 다시 만들기 겹침과 PKM 폴더 보호를 본다. */

(globalThis as unknown as { window: unknown }).window = globalThis;

type Handler = (...args: unknown[]) => void;

function fakeVault(count: number, settings: HubSettings) {
	const files: TFile[] = [];
	const folders = new Map<string, TFolder>();
	const cache = new Map<string, Frontmatter>();
	const handlers = new Map<string, Handler[]>();
	const on = (name: string, cb: Handler) => {
		handlers.set(name, [...(handlers.get(name) ?? []), cb]);
		return { name, cb };
	};
	const add = (path: string, fm: Frontmatter) => {
		const f = new TFile(path);
		files.push(f);
		cache.set(path, fm);
		return f;
	};
	for (let i = 0; i < count; i++) add(`노트/n${i}.md`, { doctrine: [L("🔖십자가")] });
	const app = {
		vault: {
			getMarkdownFiles: () => files,
			getAbstractFileByPath: (path: string) => files.find((f) => f.path === path) ?? folders.get(path) ?? null,
			on,
		},
		metadataCache: { getFileCache: (file: TFile) => ({ frontmatter: cache.get(file.path) }), on },
	} as unknown as App;
	const store = new HubStore(app, () => settings);
	store.register({ registerEvent: () => undefined } as unknown as Plugin);
	return {
		store,
		files,
		folders,
		cache,
		add,
		fire: (name: string, ...args: unknown[]) => (handlers.get(name) ?? []).forEach((h) => h(...args)),
	};
}

const settingsWith = (over: Partial<HubSettings>): HubSettings => ({ ...DEFAULT_SETTINGS, ...over });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("색인 다시 만들기", () => {
	it("겹쳐 불러도 만드는 동안 바뀐 노트가 빠지지 않는다", async () => {
		const v = fakeVault(9000, settingsWith({}));
		const target = v.files[0];
		const first = v.store.ensureReady();
		// 만드는 도중에 「다시 만들기」가 두 번 겹친다(폴더 옮기기 · 설정 칸에 경로를 치는 동안)
		const again = [v.store.rebuild(), v.store.rebuild()];
		let done = false;
		void Promise.all([first, ...again]).then(() => (done = true));
		let n = 0;
		const states = new Set<string>();
		while (!done) {
			// 맨 앞 노트(이미 훑고 지나간 노트)를 계속 바꾼다 — 만드는 중이면 「끝난 뒤 다시 읽을 것」에 적혀야 한다
			n++;
			const fm: Frontmatter = { doctrine: [L(`🔖값${n}`)] };
			v.cache.set(target.path, fm);
			states.add(v.store.state);
			v.fire("changed", target, "", { frontmatter: fm });
			await tick();
		}
		expect(n).toBeGreaterThan(3);
		expect(v.store.state).toBe("ready");
		// 만드는 동안에는 늘 「만드는 중」이어야 한다(쉬는 중으로 보이면 바뀐 노트를 버린다)
		expect(Array.from(states)).toEqual(["building"]);
		expect(v.store.index.get(target.path)?.values.D).toEqual([`🔖값${n}`]);
	});
});

describe("색인 다시 만들기 — 되풀이", () => {
	it("끝난 뒤에 다시 부르면 그때마다 새로 만든다(한 번만 되고 마는 일이 없다)", async () => {
		const v = fakeVault(30, settingsWith({}));
		const target = v.files[0];
		await v.store.ensureReady();
		for (let round = 1; round <= 4; round++) {
			// 색인이 모르게 바뀐 것(다시 읽기를 눌러야 잡히는 것)을 흉내 낸다
			v.cache.set(target.path, { doctrine: [L(`🔖판${round}`)] });
			await v.store.rebuild();
			expect(v.store.state).toBe("ready");
			expect(v.store.index.get(target.path)?.values.D).toEqual([`🔖판${round}`]);
		}
	});

	it("만드는 도중에 부른 것과 끝난 뒤에 부른 것이 섞여도 마지막 상태가 반영된다", async () => {
		const v = fakeVault(5000, settingsWith({}));
		const target = v.files[0];
		const first = v.store.ensureReady();
		const queued = v.store.rebuild();
		await Promise.all([first, queued]);
		v.cache.set(target.path, { doctrine: [L("🔖나중")] });
		await v.store.rebuild();
		expect(v.store.index.get(target.path)?.values.D).toEqual(["🔖나중"]);
		v.cache.set(target.path, { doctrine: [L("🔖더나중")] });
		v.store.invalidate();
		await v.store.ensureReady();
		expect(v.store.index.get(target.path)?.values.D).toEqual(["🔖더나중"]);
	});
});

describe("PKM 폴더 보호", () => {
	it("값 노트 · 빼고 볼 폴더의 노트는 범위 밖", () => {
		const v = fakeVault(0, settingsWith({ pkmFolder: "900. 설정/910. PKM", excludeFolders: ["170. 성경"] }));
		expect(v.store.inScope("900. 설정/910. PKM/🔖십자가.md")).toBe(false);
		expect(v.store.inScope("170. 성경/창세기 1.md")).toBe(false);
		expect(v.store.inScope("300. 설교/a.md")).toBe(true);
		expect(v.store.inScope("300. 설교/그림.png")).toBe(false);
	});

	it("PKM 폴더를 정해 두었는데 볼트에 없으면 알아챈다 — 그동안은 고치기를 막는다", () => {
		const settings = settingsWith({ pkmFolder: "910. PKM" });
		const v = fakeVault(0, settings);
		expect(v.store.pkmMissing()).toBe(true);
		v.folders.set("910. PKM", new TFolder("910. PKM"));
		expect(v.store.pkmMissing()).toBe(false);
		// 아직 폴더를 정하지 않은 볼트는 막을 까닭이 없다
		settings.pkmFolder = "";
		expect(v.store.pkmMissing()).toBe(false);
	});
});
