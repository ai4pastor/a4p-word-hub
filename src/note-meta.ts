/** 노트 이름·속성에서 날짜와 보일 제목을 읽는다 — 옵시디언에 기대지 않는다. */

function valid(y: number, m: number, d: number): boolean {
	return y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31;
}

function iso(y: number, m: number, d: number): string {
	return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export interface NameDate {
	/** "YYYY-MM-DD" */
	date: string;
	/** 날짜 부분을 뗀 나머지 이름 */
	rest: string;
}

/**
 * 파일 이름의 날짜: 「261129_제목」(YYMMDD) · 「2026-11-29 제목」 · 「20261129_제목」 · 「2026년 11월 29일」.
 * 앞머리에 있을 때만 날짜를 떼고, 가운데 있는 날짜는 읽기만 한다.
 */
export function dateFromName(name: string): NameDate | null {
	let m = name.match(/^(\d{4})[-.](\d{1,2})[-.](\d{1,2})(?!\d)[\s_\-.]*/);
	if (m && valid(+m[1], +m[2], +m[3])) return { date: iso(+m[1], +m[2], +m[3]), rest: name.slice(m[0].length) };
	m = name.match(/^(\d{4})(\d{2})(\d{2})(?!\d)[\s_\-.]*/);
	if (m && valid(+m[1], +m[2], +m[3])) return { date: iso(+m[1], +m[2], +m[3]), rest: name.slice(m[0].length) };
	m = name.match(/^(\d{2})(\d{2})(\d{2})(?!\d)[\s_\-.]*/);
	if (m && valid(2000 + +m[1], +m[2], +m[3])) return { date: iso(2000 + +m[1], +m[2], +m[3]), rest: name.slice(m[0].length) };
	m = name.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
	if (m && valid(+m[1], +m[2], +m[3])) return { date: iso(+m[1], +m[2], +m[3]), rest: name };
	// 뒤보기(look-behind) 대신 「맨 앞이거나 숫자가 아닌 글자 뒤」로 적는다(iOS 16.4 아래는 뒤보기를 읽지 못한다)
	m = name.match(/(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
	if (m && valid(+m[1], +m[2], +m[3])) return { date: iso(+m[1], +m[2], +m[3]), rest: name };
	return null;
}

/** 속성 값(「2026-03-17T21:48」 · 「2026-02-13 23:23」 · 숫자 · Date)의 날짜 */
export function dateFromProperty(v: unknown): string | null {
	if (v === null || v === undefined) return null;
	if (v instanceof Date) return isNaN(v.getTime()) ? null : iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
	if (typeof v === "number") {
		if (v < 1e11) return null;
		const d = new Date(v);
		return isNaN(d.getTime()) ? null : iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
	}
	if (typeof v !== "string") return null;
	const m = v.trim().match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/);
	if (m && valid(+m[1], +m[2], +m[3])) return iso(+m[1], +m[2], +m[3]);
	return null;
}

export function dateFromTime(ms: number): string {
	const d = new Date(ms);
	return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** 목록에 보일 짧은 날짜. "2026-11-29" → "26.11.29" */
export function shortDate(date: string): string {
	return `${date.slice(2, 4)}.${date.slice(5, 7)}.${date.slice(8, 10)}`;
}

/**
 * 노트들의 위키링크 — 하나면 `[[이름]]`, 여럿이면 `- [[이름]]` 목록.
 * 같은 이름의 노트가 볼트에 둘 이상이면(`count(name) > 1`) 경로를 적고 이름을 보이는 글자로 둔다(`[[폴더/이름|이름]]`).
 */
export function linkList(notes: { path: string; name: string }[], count: (name: string) => number): string {
	const link = (n: { path: string; name: string }): string => {
		if (count(n.name) <= 1) return `[[${n.name}]]`;
		const noExt = n.path.replace(/\.md$/i, "");
		return `[[${noExt}|${n.name}]]`;
	};
	if (notes.length === 1) return link(notes[0]);
	return notes.map((n) => `- ${link(n)}`).join("\n");
}
