import { displayValue } from "./text";
import { AXES, AXIS_ICON, AXIS_KOR, AxisId, Taxonomy } from "./types";

/**
 * 고르기 창의 묶음 — 값을 더하고 · 빼고 · 바꾸는 창에서 값을 WORD 축별로(World는 대분류별로) 모아 보인다.
 * 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * 값이 한 줄로 섞여 있으면 찾는 값이 어느 축인지부터 가려야 한다 — 왼쪽 값 구역 · 「함께 쓰인 값」과 같은 차례로 줄 세운다.
 */

export interface Grouped {
	/** 큰 묶음의 머리글 — 축 이름(「🌍 World · 영역」) · 「# 태그」 */
	section?: string;
	/** 작은 묶음의 머리글 — World 대분류(「📖 400 신앙 & 영성」) · 「가까운 값」 */
	sub?: string;
	/** 색을 정하는 꼬리표(W · O · R · D · tag) */
	kind?: string;
}

/** 태그 묶음의 머리글 */
export const TAG_SECTION = "# 태그";

/** PKM 폴더에 값 노트가 없는 값들의 작은 묶음 이름 */
export const OFF_LIST_SUB = "⚠ 목록 밖 값";

export function axisSection(axis: AxisId, axisName: string): string {
	return `${AXIS_ICON[axis]} ${axisName} · ${AXIS_KOR[axis]}`;
}

/** 앞 항목과 견주어 이 항목 위에 그릴 머리글 — 큰 묶음이 바뀌면 작은 묶음 머리글도 다시 그린다 */
export function headsFor(prev: Grouped | undefined, cur: Grouped): { section: string | null; sub: string | null } {
	const section = cur.section && cur.section !== prev?.section ? cur.section : null;
	const sub = cur.sub && (section !== null || cur.sub !== prev?.sub) ? cur.sub : null;
	return { section, sub };
}

/** 값 하나가 드는 묶음 — World는 대분류, 값 노트가 없는 값은 「목록 밖 값」 */
export function groupOfValue(tax: Taxonomy, axis: AxisId, value: string, axisName: string): Required<Grouped> {
	const section = axisSection(axis, axisName);
	const entry = tax.byValue[axis].get(value);
	if (axis === "W") {
		if (entry) return { section, sub: entry.group ? displayValue(entry.group) : "그 밖", kind: axis };
		if (tax.groups.W.includes(value)) return { section, sub: displayValue(value), kind: axis };
		return { section, sub: OFF_LIST_SUB, kind: axis };
	}
	if (!entry) return { section, sub: OFF_LIST_SUB, kind: axis };
	// 대시보드의 소제목으로 묶인 축(D)은 그 묶음 아래에 — 묶음에 들지 않은 값은 「그 밖」
	return { section, sub: tax.groups[axis].length > 0 ? entry.group || "그 밖" : "", kind: axis };
}

/**
 * 축 안에서의 차례(작을수록 앞) — PKM 폴더의 값 순서. World는 대분류가 그 아래 값 바로 앞에 온다.
 * 값 노트가 없는 값은 맨 뒤.
 */
export function valueRanks(tax: Taxonomy, axis: AxisId): (value: string) => number {
	const rank = new Map<string, number>();
	const firstOfGroup = new Map<string, number>();
	tax.entries[axis].forEach((e, i) => {
		rank.set(e.value, i * 2 + 1);
		if (e.group && !firstOfGroup.has(e.group)) firstOfGroup.set(e.group, i * 2);
	});
	if (axis === "W") for (const [g, at] of firstOfGroup) if (!rank.has(g)) rank.set(g, at);
	return (value) => rank.get(value) ?? Number.MAX_SAFE_INTEGER;
}

export interface CountedValue {
	axis: AxisId;
	value: string;
	count: number;
}

/**
 * 노트들이 가진 값을 고르기 창에 줄 세운다: 축 차례(W · O · R · D) → 축 안에서는 World · Outcome · Route는 PKM 폴더의 순서(늘 같은 자리),
 * 값이 많은 D는 많이 쓰인 순 → 값 노트가 없는 값은 그 축의 맨 뒤(많이 쓰인 순).
 */
export function sortCounted(tax: Taxonomy, list: CountedValue[]): CountedValue[] {
	const ranks = { W: valueRanks(tax, "W"), O: valueRanks(tax, "O"), R: valueRanks(tax, "R"), D: valueRanks(tax, "D") };
	const known = (x: CountedValue): boolean => ranks[x.axis](x.value) !== Number.MAX_SAFE_INTEGER;
	return list.slice().sort((a, b) => {
		if (a.axis !== b.axis) return AXES.indexOf(a.axis) - AXES.indexOf(b.axis);
		const ka = known(a);
		const kb = known(b);
		if (ka !== kb) return ka ? -1 : 1;
		// 묶음이 있는 축은 묶음끼리 붙어 있어야 머리글이 한 번씩만 나온다
		if (ka && (a.axis !== "D" || tax.groups.D.length > 0)) return ranks[a.axis](a.value) - ranks[a.axis](b.value);
		return b.count - a.count || a.value.localeCompare(b.value, "ko");
	});
}
