import { cloneFilter, filterKey, FilterState } from "./query";
import type { SavedView } from "./settings-data";

/**
 * 즐겨찾기 — 자주 쓰는 조건 조합에 이름을 붙여 둔 것. 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * - 저장 자리는 예전 「저장한 보기」(`savedViews`)를 그대로 쓴다 — 이미 저장해 둔 것이 즐겨찾기가 된다.
 * - 탐색기에서 고른 묶음(scope)은 담지 않는다. 그때그때 고른 노트 수천 개의 경로라 다시 부를 조합이 아니다.
 * - 목록을 고치는 함수는 새 배열을 돌려준다(받은 배열은 그대로).
 */

/** 즐겨찾기를 몇 개까지 — 위쪽 줄이 목록을 밀어내지 않게 */
export const FAVORITES_MAX = 40;

/** 즐겨찾기에 담을 조건 — 묶음은 뺀다 */
export function favoriteFilter(f: FilterState): FilterState {
	const out = cloneFilter(f);
	out.scope = null;
	return out;
}

/** 지금 조건과 같은 조합의 즐겨찾기가 몇 번째인가 — 없으면 -1. 고른 순서가 달라도 같은 조합으로 본다 */
export function findFavorite(views: SavedView[], f: FilterState): number {
	const key = filterKey(f);
	return views.findIndex((v) => filterKey(v.filter) === key);
}

/** 이름이 왜 안 되는지 — 괜찮으면 null. skip = 이름을 바꾸는 중인 그 즐겨찾기(자기 이름과는 겹쳐도 된다) */
export function favoriteNameProblem(views: SavedView[], name: string, skip = -1): string | null {
	const n = name.trim();
	if (!n) return "이름을 적어 주세요.";
	if (n.length > 40) return "이름이 너무 깁니다(40자까지).";
	if (views.some((v, i) => i !== skip && v.name === n)) return "같은 이름의 즐겨찾기가 이미 있습니다.";
	return null;
}

export function addFavorite(views: SavedView[], name: string, f: FilterState): SavedView[] {
	return [...views, { name: name.trim(), filter: favoriteFilter(f) }];
}

export function renameFavorite(views: SavedView[], index: number, name: string): SavedView[] {
	return views.map((v, i) => (i === index ? { ...v, name: name.trim() } : v));
}

/** 그 즐겨찾기의 조합을 지금 조건으로 바꿔 담는다(이름은 그대로) */
export function replaceFavorite(views: SavedView[], index: number, f: FilterState): SavedView[] {
	return views.map((v, i) => (i === index ? { ...v, filter: favoriteFilter(f) } : v));
}

export function removeFavorite(views: SavedView[], index: number): SavedView[] {
	return views.filter((_, i) => i !== index);
}

/** 앞(-1) · 뒤(+1)로 한 칸 — 끝에서는 그대로 */
export function moveFavorite(views: SavedView[], index: number, delta: number): SavedView[] {
	const to = index + delta;
	if (index < 0 || index >= views.length || to < 0 || to >= views.length) return views;
	const out = views.slice();
	const [item] = out.splice(index, 1);
	out.splice(to, 0, item);
	return out;
}
