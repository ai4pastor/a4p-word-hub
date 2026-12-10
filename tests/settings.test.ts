import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, HubSettings, normalizeSettings, renameInSettings } from "../src/settings-data";

const base = (over: Partial<HubSettings>): HubSettings => ({ ...DEFAULT_SETTINGS, excludeFolders: [], ...over });

describe("설정에 적힌 경로가 이름 바꾸기를 따라간다", () => {
	it("PKM 폴더 자신 · 그 위 폴더의 이름이 바뀌면 따라 바뀐다", () => {
		const s = base({ pkmFolder: "900. 설정/910. PKM" });
		expect(renameInSettings(s, "900. 설정/910. PKM", "900. 설정/920. PKM", true)).toBe(true);
		expect(s.pkmFolder).toBe("900. 설정/920. PKM");
		expect(renameInSettings(s, "900. 설정", "900. Settings", true)).toBe(true);
		expect(s.pkmFolder).toBe("900. Settings/920. PKM");
	});

	it("빼고 볼 폴더도 따라 바뀐다 · 이름만 비슷한 폴더는 건드리지 않는다", () => {
		const s = base({ pkmFolder: "910. PKM", excludeFolders: ["170. 성경", "170. 성경 주석/원문"] });
		expect(renameInSettings(s, "170. 성경", "171. 성경", true)).toBe(true);
		expect(s.excludeFolders).toEqual(["171. 성경", "170. 성경 주석/원문"]);
		expect(s.pkmFolder).toBe("910. PKM");
	});

	it("상관없는 폴더 · 노트의 이름 바꾸기는 설정을 바꾸지 않는다", () => {
		const s = base({ pkmFolder: "910. PKM", excludeFolders: ["170. 성경"], classifyTemplate: "템플릿/분류.md" });
		expect(renameInSettings(s, "300. 설교", "310. 설교", true)).toBe(false);
		expect(renameInSettings(s, "300. 설교/a.md", "300. 설교/b.md", false)).toBe(false);
		// 노트 이름이 PKM 폴더 이름과 같아도(폴더가 아니면) 건드리지 않는다
		expect(renameInSettings(s, "910. PKM", "x", false)).toBe(false);
		expect(s).toMatchObject({ pkmFolder: "910. PKM", excludeFolders: ["170. 성경"], classifyTemplate: "템플릿/분류.md" });
	});

	it("분류 템플릿 노트의 이름이 바뀌거나 폴더째 옮겨져도 따라간다(.md를 빼고 적었어도)", () => {
		const s = base({ classifyTemplate: "템플릿/분류" });
		expect(renameInSettings(s, "템플릿/분류.md", "템플릿/WORD 분류.md", false)).toBe(true);
		expect(s.classifyTemplate).toBe("템플릿/WORD 분류.md");
		expect(renameInSettings(s, "템플릿", "900. 설정/템플릿", true)).toBe(true);
		expect(s.classifyTemplate).toBe("900. 설정/템플릿/WORD 분류.md");
	});

	it("자모가 풀린 경로(NFD)로 와도 맞춘다", () => {
		const s = base({ pkmFolder: "값 모음" });
		expect(renameInSettings(s, "값 모음".normalize("NFD"), "값 모음 2".normalize("NFD"), true)).toBe(true);
		expect(s.pkmFolder).toBe("값 모음 2");
	});
});

describe("저장된 설정 읽기", () => {
	it("노트 하나 바로 휴지통으로 — 끈 것만 꺼진다(예전 설정 파일에는 이 값이 없다)", () => {
		expect(normalizeSettings({ quickTrash: false }).quickTrash).toBe(false);
		expect(normalizeSettings({ quickTrash: "no" }).quickTrash).toBe(true);
		expect(normalizeSettings({ pkmFolder: "값" }).quickTrash).toBe(true);
	});

	it("비었거나 엉뚱한 값은 기본값으로", () => {
		for (const raw of [null, undefined, 3, "글자", [], {}]) {
			const s = normalizeSettings(raw);
			expect(s.pkmFolder).toBe("");
			expect(s.props).toEqual(DEFAULT_SETTINGS.props);
			expect(s.lockValues).toBe(false);
			expect(s.quickTrash).toBe(true);
			expect(s.ui.view).toBe("list");
		}
	});

	it("손으로 고친 값을 안전한 모양으로 다듬는다", () => {
		const s = normalizeSettings({
			pkmFolder: "/910. PKM/",
			excludeFolders: ["170. 성경/", "170. 성경", 5, ""],
			props: { W: "  topic ", O: "" },
			rules: { D: { min: -3, max: 999 } },
			lockValues: "yes",
			sort: "엉뚱",
			savedViews: [{ name: " 주일 ", filter: { axes: { W: { include: ["a"], mode: "all" } } } }, { name: "" }, "글자"],
			ui: { view: "board", cross: { row: "W", col: "W" } },
		});
		expect(s.pkmFolder).toBe("910. PKM");
		expect(s.excludeFolders).toEqual(["170. 성경"]);
		expect(s.props.W).toBe("topic");
		expect(s.props.O).toBe(DEFAULT_SETTINGS.props.O);
		expect(s.rules.D.min).toBe(0);
		expect(s.rules.D.max).toBe(50);
		expect(s.lockValues).toBe(false);
		expect(s.sort).toBe("date");
		expect(s.savedViews).toHaveLength(1);
		expect(s.savedViews[0].name).toBe("주일");
		expect(s.savedViews[0].filter.axes.W).toMatchObject({ include: ["a"], mode: "all" });
		expect(s.ui.view).toBe("board");
		// 줄과 칸이 같은 축이면 기본으로
		expect(s.ui.cross).toEqual({ row: "O", col: "R" });
	});
});
