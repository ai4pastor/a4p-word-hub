import { splitNote } from "./note-body";
import { nfc } from "./text";

/**
 * 본문에서 찾기 — 옵시디언에 기대지 않는 부분(노드에서 시험).
 *
 * 낱말마다 「그 낱말이 본문에 든 노트」를 기억해 두고(`BodyHits`), 노트가 바뀌면 그 노트만 다시 따진다.
 * 본문 자체는 들고 있지 않는다 — 읽는 일은 화면 쪽(`body-finder.ts`)이 하고, 여기는 무엇을 읽어야 하는지와 읽은 결과만 다룬다.
 */

/** 견줄 모양 — NFC · 소문자 · 겹친 공백과 줄바꿈은 빈칸 하나로. 낱말(`bodyKey`)과 본문을 같은 모양으로 만들어 견준다 */
export function foldText(text: string): string {
	return nfc(text).toLowerCase().replace(/\s+/g, " ");
}

/** 노트 원문 → 견줄 본문(머리말은 뺀다 — 속성 값은 왼쪽 값 칸이 찾는다) */
export function bodyOf(raw: string): string {
	return foldText(splitNote(raw).body);
}

export interface Snippet {
	before: string;
	hit: string;
	after: string;
}

/**
 * 본문에서 낱말이 처음 나오는 대목 — 앞뒤로 span 글자씩. 목록의 줄에 「왜 이 노트가 나왔는지」를 보여 준다.
 * 여러 낱말이면 가장 먼저 나오는 것. 못 찾으면 null.
 */
export function snippetOf(raw: string, words: string[], span = 26): Snippet | null {
	const text = nfc(splitNote(raw).body).replace(/\s+/g, " ");
	const lower = text.toLowerCase();
	// 소문자로 바꾸며 길이가 달라지는 글자가 있으면 자리가 어긋난다 — 그때는 발췌를 내지 않는다
	if (lower.length !== text.length) return null;
	let at = -1;
	let len = 0;
	for (const w of words) {
		if (!w) continue;
		const i = lower.indexOf(w);
		if (i >= 0 && (at < 0 || i < at)) {
			at = i;
			len = w.length;
		}
	}
	if (at < 0) return null;
	const from = Math.max(0, at - span);
	const to = Math.min(text.length, at + len + span);
	return {
		before: (from > 0 ? "…" : "") + text.slice(from, at),
		hit: text.slice(at, at + len),
		after: text.slice(at + len, to) + (to < text.length ? "…" : ""),
	};
}

interface WordHits {
	/** 그 낱말이 본문에 든 노트 */
	paths: Set<string>;
	/** 따져 본 노트 — 여기 없는 노트는 아직 모른다(새 노트 · 바뀐 노트) */
	seen: Set<string>;
	/** 마지막으로 쓴 차례 — 오래 안 쓴 낱말부터 버린다 */
	used: number;
}

/** 기억해 둘 낱말 수 — 넘으면 오래 안 쓴 것부터 버린다 */
export const BODY_WORDS_MAX = 16;

export class BodyHits {
	private words = new Map<string, WordHits>();
	private clock = 0;

	/** 그 낱말이 본문에 든 노트들 — 아직 한 번도 따져 보지 않은 낱말이면 undefined */
	get(word: string): ReadonlySet<string> | undefined {
		return this.words.get(word)?.paths;
	}

	/** 낱말들을 쓸 채비 — 없던 낱말은 빈 채로 만든다. 지금 쓰는 낱말은 버리지 않는다 */
	want(words: string[]): void {
		for (const w of words) {
			const e = this.words.get(w);
			if (e) e.used = ++this.clock;
			else this.words.set(w, { paths: new Set(), seen: new Set(), used: ++this.clock });
		}
		if (this.words.size <= BODY_WORDS_MAX) return;
		const keep = new Set(words);
		const old = Array.from(this.words.entries())
			.filter(([w]) => !keep.has(w))
			.sort((a, b) => a[1].used - b[1].used);
		while (this.words.size > BODY_WORDS_MAX && old.length > 0) this.words.delete((old.shift() as [string, WordHits])[0]);
	}

	/** 그 노트에서 아직 따져 보지 않은 낱말들(words 가운데) */
	missing(path: string, words: string[]): string[] {
		return words.filter((w) => !this.words.get(w)?.seen.has(path));
	}

	/** 낱말들에 대해 모든 노트를 따져 보았는가 */
	ready(words: string[], paths: Iterable<string>): boolean {
		const entries = words.map((w) => this.words.get(w));
		if (entries.some((e) => !e)) return false;
		for (const p of paths) for (const e of entries) if (!(e as WordHits).seen.has(p)) return false;
		return true;
	}

	/** 노트 하나를 읽은 결과를 적는다 — body = `bodyOf`로 만든 본문 */
	note(path: string, body: string, words: string[]): void {
		for (const w of words) {
			const e = this.words.get(w);
			if (!e) continue;
			if (w && body.includes(w)) e.paths.add(path);
			else e.paths.delete(path);
			e.seen.add(path);
		}
	}

	/** 읽지 못한 노트 — 따져 본 것으로 치고(다시 읽으려 들지 않게) 결과에서는 뺀다 */
	skip(path: string, words: string[]): void {
		for (const w of words) {
			const e = this.words.get(w);
			if (!e) continue;
			e.paths.delete(path);
			e.seen.add(path);
		}
	}

	/** 노트가 바뀌었다 — 다음에 다시 따진다(그때까지 결과에는 예전 판정이 남는다) */
	touch(path: string): void {
		for (const e of this.words.values()) e.seen.delete(path);
	}

	/** 노트가 없어졌다(지워짐 · 이름 바뀜) */
	forget(path: string): void {
		for (const e of this.words.values()) {
			e.seen.delete(path);
			e.paths.delete(path);
		}
	}

	clear(): void {
		this.words.clear();
	}

	get size(): number {
		return this.words.size;
	}
}
