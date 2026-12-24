import { AXES, AxisId } from "./types";
import { NoteRecord } from "./word-index";

/**
 * 이어진 노트 — 미리보기 중인 노트와 값이 겹치는 노트 · 그 노트를 링크한 노트. 옵시디언에 기대지 않는다(노드에서 시험).
 * 값으로 묶어 둔 것이 쓸모 있으려면 「이 노트와 닿아 있는 다른 노트」가 그 자리에서 보여야 한다.
 */

export interface Shared {
	/** 겹친 값의 축 — 태그면 "tags" */
	kind: AxisId | "tags";
	value: string;
}

export interface Similar {
	rec: NoteRecord;
	score: number;
	shared: Shared[];
}

/** 겹친 값 하나의 무게 — 주제(D)가 가장 많은 것을 말해 주고, 영역(W) · 쓰임(O)은 같은 노트가 너무 많다. 단계(R)는 세지 않는다 */
const WEIGHT: Record<AxisId | "tags", number> = { D: 3, tags: 2, W: 1, O: 0.5, R: 0 };

/** 주제(D)나 태그가 하나도 안 겹치면 「이어진 노트」로 보지 않는다 — 영역만 같은 노트는 수백 개다 */
function close(shared: Shared[]): boolean {
	return shared.some((s) => s.kind === "D" || s.kind === "tags");
}

/**
 * 값이 겹치는 노트를 많이 겹치는 순으로. 점수가 같으면 새것부터.
 * 흔한 값일수록 덜 쳐 준다(`rarity`) — 수백 노트가 가진 주제 하나보다 몇 노트만 가진 주제 하나가 더 가깝다.
 */
export function similarNotes(target: NoteRecord, records: NoteRecord[], limit = 8): Similar[] {
	const mine: Record<AxisId | "tags", Set<string>> = {
		W: new Set(target.values.W),
		O: new Set(target.values.O),
		R: new Set(),
		D: new Set(target.values.D),
		tags: new Set(target.tags),
	};
	if (mine.D.size === 0 && mine.tags.size === 0) return [];
	// 내 값이 볼트에서 얼마나 흔한가
	const freq = new Map<string, number>();
	const bump = (key: string) => freq.set(key, (freq.get(key) ?? 0) + 1);
	const cands: { rec: NoteRecord; shared: Shared[] }[] = [];
	for (const rec of records) {
		if (rec.path === target.path) continue;
		const shared: Shared[] = [];
		for (const axis of AXES) {
			if (WEIGHT[axis] === 0) continue;
			for (const v of rec.values[axis]) if (mine[axis].has(v)) shared.push({ kind: axis, value: v });
		}
		for (const t of rec.tags) if (mine.tags.has(t)) shared.push({ kind: "tags", value: t });
		if (shared.length === 0) continue;
		for (const s of shared) bump(`${s.kind}\n${s.value}`);
		if (close(shared)) cands.push({ rec, shared });
	}
	const rarity = (s: Shared): number => 1 / Math.log2(2 + (freq.get(`${s.kind}\n${s.value}`) ?? 0));
	const out = cands.map((c) => ({ rec: c.rec, shared: c.shared, score: c.shared.reduce((n, s) => n + WEIGHT[s.kind] * rarity(s), 0) }));
	out.sort((a, b) => b.score - a.score || (a.rec.date < b.rec.date ? 1 : a.rec.date > b.rec.date ? -1 : 0) || a.rec.path.localeCompare(b.rec.path));
	// 보여 줄 때는 무거운 값(주제 → 태그 → 영역)부터
	for (const s of out) s.shared.sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]);
	return out.slice(0, limit);
}

/**
 * 그 노트를 링크한 노트의 경로들 — links = 「보내는 노트 → (받는 노트 → 횟수)」(옵시디언의 resolvedLinks 모양).
 */
export function backlinksOf(path: string, links: Record<string, Record<string, number>>): string[] {
	const out: string[] = [];
	for (const src in links) {
		if (src !== path && links[src][path]) out.push(src);
	}
	return out;
}
