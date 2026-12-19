import { compareKo } from "./text";
import { AXES, AxisId, Taxonomy } from "./types";

/**
 * 찾기 칸의 값 추천 — 친 글자에 맞는 값 · 태그를 고른다. 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * 「w:201 d:십자가」 문법을 몰라도 값 이름의 일부만 치면 조건으로 걸 수 있게 한다.
 * 보는 것은 찾기 칸의 마지막 낱말 하나 — 앞의 낱말은 이름 찾기로 그대로 남는다.
 */

export interface Suggestion {
	kind: AxisId | "tag";
	/** 조건에 넣을 값(태그는 # 없는 이름) */
	value: string;
	/** 볼트에서 이 값을 가진 노트 수 */
	count: number;
}

export interface SuggestSource {
	tax: Taxonomy;
	/** 축별 값 → 볼트 전체에서 쓰인 수 */
	axes: Record<AxisId, Map<string, number>>;
	tags: Map<string, number>;
}

/** 찾기 칸에서 추천에 쓸 낱말(마지막 낱말)과 그 앞의 글자. 추천하지 않을 낱말이면 word는 "" */
export function lastWord(input: string): { head: string; word: string } {
	const m = /^(.*?)(\S+)$/.exec(input);
	if (!m) return { head: input.trim(), word: "" };
	const word = m[2];
	// 「w:201」 같은 문법 조각은 그대로 둔다(Enter로 건다) · 따옴표로 묶는 중인 것도
	if (/^-?[wordWORD]:/.test(word) || word.includes('"')) return { head: m[1].trim(), word: "" };
	return { head: m[1].trim(), word };
}

const VALUES_PER_AXIS = 4;
const TAGS_MAX = 4;

/**
 * 낱말에 맞는 값 · 태그. 축 차례(W · O · R · D) → 태그. 축 안에서는 그 글자로 시작하는 것 › 번호가 맞는 것 › 들어 있는 것, 같으면 많이 쓰인 순.
 * 「#」로 시작하면 태그만. skip = 이미 조건에 든 것(축 글자 + 줄바꿈 + 값, 태그는 `tag` + 줄바꿈 + 이름).
 */
export function suggest(word: string, src: SuggestSource, skip: Set<string> = new Set()): Suggestion[] {
	const tagOnly = word.startsWith("#");
	const q = (tagOnly ? word.slice(1) : word).normalize("NFC").toLowerCase();
	if (!q) return [];
	const out: Suggestion[] = [];
	if (!tagOnly) {
		for (const axis of AXES) {
			const hits: { value: string; bare: string; rank: number; count: number }[] = [];
			for (const e of src.tax.entries[axis]) {
				if (skip.has(`${axis}\n${e.value}`)) continue;
				const bare = e.bare.toLowerCase();
				// 번호가 붙은 이름(「201 청소년부 설교」)은 번호 뒤의 이름으로도 견준다
				const name = e.code && bare.startsWith(e.code) ? bare.slice(e.code.length).trim() : bare;
				const rank = bare.startsWith(q) || name.startsWith(q) ? 0 : bare.includes(q) ? 1 : -1;
				if (rank < 0) continue;
				hits.push({ value: e.value, bare: e.bare, rank, count: src.axes[axis].get(e.value) ?? 0 });
			}
			hits.sort((a, b) => a.rank - b.rank || b.count - a.count || compareKo(a.bare, b.bare));
			for (const h of hits.slice(0, VALUES_PER_AXIS)) out.push({ kind: axis, value: h.value, count: h.count });
		}
	}
	const tags: { tag: string; rank: number; count: number }[] = [];
	for (const [tag, count] of src.tags) {
		if (skip.has(`tag\n${tag}`)) continue;
		const t = tag.toLowerCase();
		const rank = t.startsWith(q) ? 0 : t.includes(q) ? 1 : -1;
		if (rank >= 0) tags.push({ tag, rank, count });
	}
	tags.sort((a, b) => a.rank - b.rank || b.count - a.count || compareKo(a.tag, b.tag));
	for (const t of tags.slice(0, tagOnly ? TAGS_MAX * 2 : TAGS_MAX)) out.push({ kind: "tag", value: t.tag, count: t.count });
	return out;
}
