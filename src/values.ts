/** 프론트매터 값 읽기·쓰기 도우미 — 옵시디언에 기대지 않는다(노드에서 시험). */

export type Frontmatter = Record<string, unknown>;

const LINK_RE = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/;

/**
 * 속성 값을 문자열 목록으로 읽는다. 글 한 줄("[[📝완료]]")과 목록(["[[📝완료]]"]) 둘 다 받는다.
 * 따옴표 없이 [[값]]을 적어 YAML이 [["값"]]으로 읽은 경우도 링크로 되살린다.
 */
export function readRawValues(fm: Frontmatter | null | undefined, key: string): string[] {
	if (!fm || !key) return [];
	const v = fm[key];
	if (v === undefined || v === null) return [];
	const arr = Array.isArray(v) ? v : [v];
	const out: string[] = [];
	for (const x of arr) {
		if (x === null || x === undefined) continue;
		if (Array.isArray(x)) {
			if (x.length === 1 && typeof x[0] === "string") out.push(`[[${x[0]}]]`);
			continue;
		}
		const s = String(x).trim();
		if (s) out.push(s);
	}
	return out;
}

export interface ParsedValue {
	raw: string;
	/** 링크면 대상 글자, 아니면 null */
	target: string | null;
	isLink: boolean;
}

export function parseValue(raw: string): ParsedValue {
	const t = raw.trim();
	const m = t.match(LINK_RE);
	if (m) return { raw, target: m[1].trim(), isLink: true };
	return { raw, target: null, isLink: false };
}

export function toLink(value: string): string {
	return `[[${value}]]`;
}

/** 링크면 대상을, 아니면 글자 그대로 돌려준다(목록에서 지울 때 비교용) */
export function valueKey(raw: string): string {
	const p = parseValue(raw);
	return p.isLink && p.target ? p.target : raw.trim();
}

export function readTags(fm: Frontmatter | null | undefined, key: string): string[] {
	return readRawValues(fm, key).map((t) => t.replace(/^#+/, "").trim()).filter(Boolean);
}
