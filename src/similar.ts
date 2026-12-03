import { bareOf } from "./text";
import { ValueEntry } from "./types";

/** 글자(코드 포인트) 단위 편집 거리 */
export function levenshtein(a: string[], b: string[]): number {
	if (a.length === 0) return b.length;
	if (b.length === 0) return a.length;
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
		}
		prev = cur;
	}
	return prev[b.length];
}

/** 0~1. 한쪽이 다른 쪽을 품으면 길이가 비슷할수록 높게 본다(「성령」 → 「성령님」). */
export function similarity(a: string, b: string): number {
	if (!a || !b) return 0;
	if (a === b) return 1;
	const A = Array.from(a);
	const B = Array.from(b);
	let s = 1 - levenshtein(A, B) / Math.max(A.length, B.length);
	if (a.includes(b) || b.includes(a)) {
		const ratio = Math.min(A.length, B.length) / Math.max(A.length, B.length);
		s = Math.max(s, 0.6 + 0.4 * ratio);
	}
	return s;
}

/**
 * 목록 밖 값에 대해 PKM 폴더의 값 중 가까운 값을 고른다. 마땅한 값이 없으면 빈 배열.
 * 기준 0.6: 두 글자 낱말의 한 글자 차이(「복음」↔「믿음」 = 0.5)는 버리고, 네 글자 오타 하나(0.75)는 잡는다.
 */
export function nearest(query: string, entries: ValueEntry[], limit = 3, threshold = 0.6): ValueEntry[] {
	const q = bareOf(query).toLowerCase();
	if (!q) return [];
	return entries
		.map((e, i) => ({ e, i, s: similarity(q, e.bare.toLowerCase()) }))
		.filter((x) => x.s >= threshold)
		.sort((x, y) => y.s - x.s || x.e.bare.length - y.e.bare.length || x.i - y.i)
		.slice(0, limit)
		.map((x) => x.e);
}
