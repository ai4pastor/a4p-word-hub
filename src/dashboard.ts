import { codeOf, folderAxis, markerAxis } from "./taxonomy";
import { bareOf, compareKo, linkName, nfc, stripVariation } from "./text";
import { AXES, AxisId, AxisMarkers, Canon, DEFAULT_MARKERS, Taxonomy } from "./types";

/**
 * 속성값 대시보드 — 분류 체계의 정본 목록을 적어 둔 노트 읽기. 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * PKM 폴더는 「지금 볼트에 있는 값 노트」이고, 대시보드는 「원래 정해 둔 값」이다. AI가 분류하다가 목록에 없는
 * 값을 지어내면(값 노트까지 만들면) PKM 폴더만 봐서는 드러나지 않는다 — 대시보드와 견줘야 보인다.
 *
 * 읽는 법: 대시보드 본문의 링크([[…]])를 값으로 본다.
 * - 축은 ① 이름 앞 기호(📩 · 🏷️ · 📝 · 🔖, 📖는 World 묶음) ② 기호가 없으면 그 링크가 놓인 머리글의 축
 *   (머리글에 World · Outcome · Route · Doctrine/Discipline 이 들어 있으면 그 아래는 그 축).
 * - 어느 쪽으로도 축을 알 수 없는 링크(안내 문서 링크 등)는 건너뛴다. 끼워 넣기(![[…]])와 코드 블록도 건너뛴다.
 */

/** 견줄 때 쓰는 이름 — 자모 · 표시 선택자(🏷️/🏷) · 겹친 공백 차이는 같은 것으로 본다 */
export function canonKey(name: string): string {
	return stripVariation(nfc(name)).replace(/\s+/g, " ").trim();
}

export function emptyCanon(): Canon {
	const rec = <T>(make: () => T): Record<AxisId, T> => ({ W: make(), O: make(), R: make(), D: make() });
	return { values: rec(() => new Set<string>()), bares: rec(() => new Set<string>()), names: rec(() => [] as string[]), groups: new Set(), groupNames: [], subs: rec(() => [] as { name: string; values: string[] }[]), total: 0 };
}

const LINK = /(!?)\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;

export function parseDashboard(text: string, markers: AxisMarkers = DEFAULT_MARKERS): Canon {
	const canon = emptyCanon();
	let body = nfc(text);
	const fm = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body);
	if (fm) body = body.slice(fm[0].length);

	let section: AxisId | null = null;
	/** 축 머리글의 깊이(#의 수) · 그 아래 소제목 — 소제목은 축 머리글보다 깊은 머리글만 */
	let sectionLevel = 0;
	let sub = "";
	let fenced = false;
	for (const line of body.split(/\r?\n/)) {
		if (/^\s*(```|~~~)/.test(line)) {
			fenced = !fenced;
			continue;
		}
		if (fenced) continue;
		const head = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
		if (head) {
			// 머리글 안의 링크 글자는 빼고 낱말만 본다(「### [[📖 100 신학]]」은 축을 바꾸지 않는다)
			const words = head[2].replace(LINK, " ");
			const axis = folderAxis(words) ?? headAxis(words);
			if (axis) {
				section = axis;
				sectionLevel = head[1].length;
				sub = "";
			} else {
				// 축 머리글 아래의 글자뿐인 소제목(「### 성경학」)이 작은 묶음 — 같은 깊이 · 더 얕은 머리글이 오면 묶음이 끝난다
				const title = words.replace(/\s+/g, " ").trim();
				sub = section && head[1].length > sectionLevel && title && title === head[2].replace(/\s+/g, " ").trim() ? title : "";
			}
		}
		LINK.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = LINK.exec(line)) !== null) {
			if (m[1]) continue;
			const name = linkName(m[2]);
			if (!name) continue;
			const byMarker = markerAxis(name, markers);
			const axis = byMarker?.axis ?? section;
			if (!axis) continue;
			const code = axis === "W" ? codeOf(bareOf(name)) : null;
			const isGroup = byMarker ? byMarker.isGroup : axis === "W" && !!code && code.endsWith("00");
			const key = canonKey(name);
			if (isGroup) {
				if (!canon.groups.has(key)) {
					canon.groups.add(key);
					canon.groupNames.push(name);
				}
				continue;
			}
			if (canon.values[axis].has(key)) continue;
			canon.values[axis].add(key);
			canon.names[axis].push(name);
			if (sub && axis === section) {
				let box = canon.subs[axis].find((s) => s.name === sub);
				if (!box) canon.subs[axis].push((box = { name: sub, values: [] }));
				box.values.push(key);
			}
			const bare = canonKey(bareOf(name));
			if (bare) canon.bares[axis].add(bare);
		}
	}
	canon.total = AXES.reduce((n, a) => n + canon.values[a].size, 0);
	return canon;
}

/** 대시보드의 소제목으로 묶는 축 — 값이 많은 D만(World는 📖 노트가, Route는 일의 차례가 정한다) */
export const GROUPED_BY_CANON: AxisId[] = ["D"];

/**
 * 대시보드의 소제목대로 값을 묶는다 — 값의 `group`과 `tax.groups`를 채우고, 값의 차례를 대시보드에 적힌 순서로 바꾼다.
 * 묶음이 둘 이상일 때만(하나뿐이면 묶을 까닭이 없다). 대시보드가 없거나 소제목이 없으면 예전처럼 이름순 한 목록.
 * 대시보드에 없는 값은 묶음 없이 맨 뒤에 남는다. 대시보드가 바뀔 때마다 다시 부른다.
 */
export function applyCanonGroups(tax: Taxonomy): void {
	for (const axis of GROUPED_BY_CANON) {
		const entries = tax.entries[axis];
		for (const e of entries) e.group = "";
		tax.groups[axis] = [];
		entries.sort((a, b) => compareKo(a.bare, b.bare));
		const subs = tax.canon?.subs[axis] ?? [];
		const order = new Map<string, number>();
		const groupOf = new Map<string, string>();
		for (const s of subs) {
			for (const key of s.values) {
				if (order.has(key)) continue;
				order.set(key, order.size);
				groupOf.set(key, s.name);
			}
		}
		const used = new Set<string>();
		for (const e of entries) {
			const g = groupOf.get(canonKey(e.value));
			if (g) used.add(g);
		}
		// 값 이름과 겹치는 소제목은 묶음으로 쓰지 않는다(조건에서 값과 묶음을 가릴 수 없다)
		const names = subs.map((s) => s.name).filter((n) => used.has(n) && !tax.byValue[axis].has(n));
		if (names.length < 2) continue;
		const ok = new Set(names);
		for (const e of entries) {
			const g = groupOf.get(canonKey(e.value));
			e.group = g && ok.has(g) ? g : "";
		}
		tax.groups[axis] = names;
		const rank = (e: { value: string; group: string }) => (e.group ? (order.get(canonKey(e.value)) ?? 0) : Number.MAX_SAFE_INTEGER);
		entries.sort((a, b) => rank(a) - rank(b) || compareKo(a.bare, b.bare));
	}
}

/** 「W — 지식 영역」처럼 축 글자만 적은 머리글 */
function headAxis(words: string): AxisId | null {
	const m = /(?:^|[\s(])([WORD])\s*[—–\-:·]/.exec(words);
	return m ? (m[1] as AxisId) : null;
}

/** 그 축을 대시보드가 다루는가 — 한 값도 적지 않은 축은 견주지 않는다(전부 「없는 값」으로 쏟아지지 않게) */
export function canonCovers(canon: Canon | null | undefined, axis: AxisId): canon is Canon {
	return !!canon && canon.values[axis].size > 0;
}

/** 링크로 적힌 값이 대시보드에 없는가(대시보드를 정하지 않았거나 그 축을 다루지 않으면 false) */
export function offCanon(canon: Canon | null | undefined, axis: AxisId, value: string): boolean {
	if (!canonCovers(canon, axis)) return false;
	const key = canonKey(value);
	return !(canon.values[axis].has(key) || (axis === "W" && canon.groups.has(key)));
}

/** 글자로 적힌 값이 대시보드의 어느 값으로도 읽히지 않는가 — 이름 그대로이거나 기호를 뗀 이름이 같으면 읽히는 것 */
export function offCanonPlain(canon: Canon | null | undefined, axis: AxisId, text: string): boolean {
	if (!canonCovers(canon, axis)) return false;
	const key = canonKey(text);
	if (canon.values[axis].has(key) || (axis === "W" && canon.groups.has(key))) return false;
	const bare = canonKey(bareOf(text));
	return !(bare && canon.bares[axis].has(bare));
}

export interface CanonDrift {
	/** 대시보드에는 있는데 PKM 폴더에 값 노트가 없는 값 */
	missing: Record<AxisId, string[]>;
	/** PKM 폴더에 값 노트는 있는데 대시보드에 없는 값 */
	extra: Record<AxisId, string[]>;
}

/** 대시보드와 PKM 폴더의 값 노트가 서로 어긋난 곳 */
export function canonDrift(tax: Taxonomy): CanonDrift {
	const missing: Record<AxisId, string[]> = { W: [], O: [], R: [], D: [] };
	const extra: Record<AxisId, string[]> = { W: [], O: [], R: [], D: [] };
	const canon = tax.canon;
	if (!canon) return { missing, extra };
	for (const axis of AXES) {
		if (!canonCovers(canon, axis)) continue;
		const have = new Set(tax.entries[axis].map((e) => canonKey(e.value)));
		for (const name of canon.names[axis]) if (!have.has(canonKey(name))) missing[axis].push(name);
		for (const e of tax.entries[axis]) if (!canon.values[axis].has(canonKey(e.value))) extra[axis].push(e.value);
	}
	// World 묶음(📖)도 견준다 — 묶음을 하나라도 적은 대시보드일 때만
	if (canon.groups.size > 0) {
		const have = new Set(Array.from(tax.groupEntries.keys()).map(canonKey));
		for (const name of canon.groupNames) if (!have.has(canonKey(name))) missing.W.push(name);
		for (const name of tax.groupEntries.keys()) if (!canon.groups.has(canonKey(name))) extra.W.push(name);
	}
	return { missing, extra };
}

/** 「World 69(묶음 9) · Outcome 9 · Route 4 · D 179」 */
export function describeCanon(canon: Canon, word: (axis: AxisId) => string): string {
	return AXES.filter((a) => canon.values[a].size > 0)
		.map((a) => `${word(a)} ${canon.values[a].size}${a === "W" && canon.groups.size > 0 ? `(묶음 ${canon.groups.size})` : ""}`)
		.join(" · ");
}
