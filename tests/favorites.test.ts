import { describe, expect, it } from "vitest";
import { addFavorite, dropRecent, favoriteFilter, favoriteNameProblem, findFavorite, moveFavorite, pushRecent, removeFavorite, renameFavorite, replaceFavorite } from "../src/favorites";
import { emptyFilter, FilterState } from "../src/query";
import { normalizeSettings } from "../src/settings-data";

function filter(edit: (f: FilterState) => void): FilterState {
	const f = emptyFilter();
	edit(f);
	return f;
}

const sermon = filter((f) => {
	f.axes.W.include = ["📩 201 청소년부 설교"];
	f.axes.R.include = ["📝완료"];
});
const cross = filter((f) => (f.axes.D.include = ["🔖십자가", "🔖부활"]));

describe("즐겨찾기", () => {
	it("담기 — 받은 목록은 그대로 두고 새 목록을 돌려준다 · 조건은 복사해 둔다", () => {
		const none: ReturnType<typeof addFavorite> = [];
		const one = addFavorite(none, " 청소년 설교 ", sermon);
		expect(none).toHaveLength(0);
		expect(one).toHaveLength(1);
		expect(one[0].name).toBe("청소년 설교");
		sermon.axes.W.include.push("나중에 더한 값");
		expect(one[0].filter.axes.W.include).toEqual(["📩 201 청소년부 설교"]);
		sermon.axes.W.include.pop();
	});

	it("탐색기에서 고른 묶음은 담지 않는다", () => {
		const scoped = filter((f) => {
			f.axes.D.include = ["🔖십자가"];
			f.scope = { label: "설교 폴더", folders: ["300. 설교"], files: [] };
		});
		expect(favoriteFilter(scoped).scope).toBeNull();
		expect(scoped.scope).not.toBeNull();
		expect(addFavorite([], "십자가", scoped)[0].filter.scope).toBeNull();
	});

	it("지금 조건과 같은 조합 찾기 — 고른 순서는 따지지 않는다", () => {
		const views = addFavorite(addFavorite([], "청소년 설교", sermon), "십자가와 부활", cross);
		expect(findFavorite(views, sermon)).toBe(0);
		expect(findFavorite(views, filter((f) => (f.axes.D.include = ["🔖부활", "🔖십자가"])))).toBe(1);
		expect(findFavorite(views, filter((f) => (f.axes.D.include = ["🔖부활"])))).toBe(-1);
		expect(findFavorite(views, emptyFilter())).toBe(-1);
	});

	it("이름 검사 — 빈 이름 · 겹치는 이름 · 너무 긴 이름", () => {
		const views = addFavorite(addFavorite([], "가", sermon), "나", cross);
		expect(favoriteNameProblem(views, "  ")).toBeTruthy();
		expect(favoriteNameProblem(views, "가")).toBeTruthy();
		expect(favoriteNameProblem(views, "가", 0)).toBeNull();
		expect(favoriteNameProblem(views, "나", 0)).toBeTruthy();
		expect(favoriteNameProblem(views, "다")).toBeNull();
		expect(favoriteNameProblem(views, "가".repeat(41))).toBeTruthy();
	});

	it("이름 바꾸기 · 조합 바꿔 담기 · 빼기", () => {
		const views = addFavorite(addFavorite([], "가", sermon), "나", cross);
		expect(renameFavorite(views, 1, " 다 ").map((v) => v.name)).toEqual(["가", "다"]);
		const swapped = replaceFavorite(views, 0, cross);
		expect(swapped[0].name).toBe("가");
		expect(findFavorite(swapped, cross)).toBe(0);
		expect(findFavorite(views, cross)).toBe(1);
		expect(removeFavorite(views, 0).map((v) => v.name)).toEqual(["나"]);
		expect(views.map((v) => v.name)).toEqual(["가", "나"]);
	});

	it("앞뒤로 옮기기 — 끝에서는 그대로", () => {
		const views = ["가", "나", "다"].reduce((acc, n) => addFavorite(acc, n, sermon), [] as ReturnType<typeof addFavorite>);
		expect(moveFavorite(views, 2, -1).map((v) => v.name)).toEqual(["가", "다", "나"]);
		expect(moveFavorite(views, 0, 1).map((v) => v.name)).toEqual(["나", "가", "다"]);
		expect(moveFavorite(views, 0, -1)).toBe(views);
		expect(moveFavorite(views, 2, 1)).toBe(views);
	});

	it("예전 「저장한 보기」가 그대로 즐겨찾기가 된다(저장 자리가 같다)", () => {
		const s = normalizeSettings({ savedViews: [{ name: "주일 설교", filter: { axes: { W: { include: ["📩 203 대예배 설교"] } } } }] });
		expect(s.savedViews).toHaveLength(1);
		expect(findFavorite(s.savedViews, filter((f) => (f.axes.W.include = ["📩 203 대예배 설교"])))).toBe(0);
	});
});

describe("최근 조합", () => {
	const other = filter((f) => (f.axes.O.include = ["🏷️ 설교"]));

	it("방금 쓴 조합이 맨 앞에 — 같은 조합은 한 번만, 다섯 개까지", () => {
		let list = pushRecent([], [], sermon);
		list = pushRecent(list, [], cross);
		list = pushRecent(list, [], sermon);
		expect(list.map((f) => findFavorite([{ name: "s", filter: sermon }], f))).toEqual([0, -1]);
		expect(list).toHaveLength(2);
		for (let i = 0; i < 8; i++) list = pushRecent(list, [], filter((f) => (f.text = `글자${i}`)));
		expect(list).toHaveLength(5);
		expect(list[0].titles).toEqual(["글자7"]);
		expect(list[0].text).toBe("");
	});

	it("치고 있던 글자는 제목 낱말로 접어 남긴다 — 치는 중과 Enter로 건 뒤가 한 번만 남는다", () => {
		const typing = filter((f) => {
			f.titles = ["강의안"];
			f.text = "5기";
		});
		const committed = filter((f) => (f.titles = ["강의안", "5기"]));
		const list = pushRecent(pushRecent([], [], typing), [], committed);
		expect(list).toHaveLength(1);
		expect(list[0].titles).toEqual(["강의안", "5기"]);
		expect(typing.text).toBe("5기");
	});

	it("빈 조건 · 맨 앞과 같은 조합 · 즐겨찾기에 있는 조합은 넣지 않는다(받은 배열 그대로)", () => {
		const one = pushRecent([], [], sermon);
		expect(pushRecent(one, [], emptyFilter())).toBe(one);
		expect(pushRecent(one, [], sermon)).toBe(one);
		expect(pushRecent(one, addFavorite([], "십자가", cross), cross)).toBe(one);
	});

	it("탐색기에서 고른 묶음은 떼고 남긴다 · 즐겨찾기에 담으면 최근에서 걷는다", () => {
		const scoped = filter((f) => {
			f.axes.O.include = ["🏷️ 설교"];
			f.scope = { label: "폴더", folders: ["300. 설교"], files: [] };
		});
		const list = pushRecent(pushRecent([], [], sermon), [], scoped);
		expect(list[0].scope).toBeNull();
		expect(dropRecent(list, other)).toHaveLength(1);
		expect(dropRecent(list, cross)).toHaveLength(2);
	});
});
