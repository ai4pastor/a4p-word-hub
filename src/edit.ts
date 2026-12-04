import { AXES, AxisId, PropertyNames, Taxonomy } from "./types";
import { Frontmatter, parseValue, readRawValues, readTags, toLink } from "./values";
import { bareOf, linkName, nfc } from "./text";

/**
 * 머리말 값 고치기 — 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * 미리보기와 실행이 같은 함수(applyOp)를 쓴다: 미리보기는 복사본에, 실행은 processFrontMatter가 준 객체에.
 * 노트의 원래 모양을 지킨다 — 글 한 줄로 적힌 속성은 값이 하나인 동안 글 한 줄로 둔다.
 */

export type EditOp =
	/** 값 더하기 — 이미 있으면 그대로. 하나뿐인 축(route)은 바꿈 */
	| { kind: "add"; axis: AxisId; value: string }
	/** 값 빼기 — 링크든 글자든 이름이 같으면 뺀다 */
	| { kind: "remove"; axis: AxisId; value: string }
	/** from을 to로 — from이 없는 노트는 그대로 */
	| { kind: "replace"; axis: AxisId; from: string; to: string }
	/** 그 축을 이 값 하나로 */
	| { kind: "set"; axis: AxisId; value: string }
	/** 링크가 아닌 글을, 맞는 값이 있으면 링크로 */
	| { kind: "linkify"; axis: AxisId }
	/** 그 축을 이 값들로(분류 제안). 빈 목록이면 아무것도 하지 않는다 — 값을 비우는 데는 쓰지 않는다 */
	| { kind: "setAll"; axis: AxisId; values: string[] }
	/** 태그를 이 목록으로(분류 제안). 빈 목록이면 아무것도 하지 않는다 */
	| { kind: "tags"; values: string[] }
	/** 태그 하나 더하기 — 이미 있으면 그대로 */
	| { kind: "tagAdd"; value: string }
	/** 태그 하나 빼기 */
	| { kind: "tagRemove"; value: string }
	/** 아무 속성에 값 넣기 — 이미 값이 있으면 mode대로(덮어쓰기 · 덧붙이기 · 건너뛰기) */
	| { kind: "propSet"; key: string; value: PropValue; mode: PropMode }
	/** 아무 속성 줄 빼기 */
	| { kind: "propRemove"; key: string };

export type PropValue = string | number | boolean | string[];
export type PropMode = "overwrite" | "append" | "skip";
type PropOp = Extract<EditOp, { kind: "propSet" | "propRemove" }>;

function isPropOp(op: EditOp): op is PropOp {
	return op.kind === "propSet" || op.kind === "propRemove";
}

/** 값이 없는 것으로 볼 것: 속성 없음 · 빈 칸 · 빈 글 · 빈 목록 */
function isBlank(v: unknown): boolean {
	return v === undefined || v === null || v === "" || (Array.isArray(v) && v.filter((x) => x !== null && x !== "").length === 0);
}

function textList(v: unknown): string[] | null {
	if (typeof v === "string") return [v];
	if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v as string[];
	return null;
}

function applyPropOp(fm: Frontmatter, op: PropOp): boolean {
	const key = op.key.trim();
	if (!key) return false;
	if (op.kind === "propRemove") {
		if (!(key in fm)) return false;
		delete fm[key];
		return true;
	}
	const prev = fm[key];
	const value = Array.isArray(op.value) ? op.value.slice() : op.value;
	if (isBlank(prev)) {
		if (key in fm && JSON.stringify(prev ?? null) === JSON.stringify(value)) return false;
		fm[key] = value;
		return true;
	}
	if (op.mode === "skip") return false;
	if (op.mode === "overwrite") {
		if (JSON.stringify(prev) === JSON.stringify(value)) return false;
		fm[key] = value;
		return true;
	}
	// 덧붙이기 — 글과 글 목록끼리만. 숫자 · 체크 · 다른 모양은 건드리지 않는다
	const have = textList(prev);
	const more = textList(value);
	if (!have || !more) return false;
	const merged = have.slice();
	for (const x of more) if (x !== "" && !merged.includes(x)) merged.push(x);
	if (merged.length === have.length) return false;
	fm[key] = merged;
	return true;
}

type TagOp = Extract<EditOp, { kind: "tags" | "tagAdd" | "tagRemove" }>;

function isTagOp(op: EditOp): op is TagOp {
	return op.kind === "tags" || op.kind === "tagAdd" || op.kind === "tagRemove";
}

/** 그 고치기가 건드리는 속성 이름 */
export function opKey(op: EditOp, props: PropertyNames): string {
	if (isPropOp(op)) return op.key.trim();
	return isTagOp(op) ? props.tags : props[op.axis];
}

/**
 * 사람이 친 글자를 태그 이름으로 — 앞의 #과 공백을 떼고, 태그에 쓸 수 없는 글자를 뺀다.
 * 옵시디언 태그는 글자 · 숫자 · _ · - · / 만 쓰고, 숫자만으로는 만들 수 없다. 쓸 수 없으면 "".
 */
export function tagName(text: string): string {
	const t = nfc(text)
		.replace(/^[#\s]+/, "")
		.replace(/[^\p{L}\p{N}_\-/]+/gu, "")
		.replace(/^\/+|\/+$/g, "");
	return /^\d+$/.test(t) ? "" : t;
}

/** 태그 글자 다듬기 — 앞의 #을 떼고 빈 것 · 겹친 것을 뺀다 */
export function cleanTags(tags: string[]): string[] {
	const out: string[] = [];
	for (const raw of tags) {
		const t = nfc(String(raw ?? "").trim().replace(/^#+/, "").trim());
		if (t && !out.includes(t)) out.push(t);
	}
	return out;
}

function applyTagOp(fm: Frontmatter, key: string, op: TagOp): boolean {
	if (!key) return false;
	if (op.kind === "tags") return applyTags(fm, key, op.values);
	const value = cleanTags([op.value])[0];
	if (!value) return false;
	const prev = fm[key];
	const raw = readRawValues(fm, key);
	const nameOf = (r: string) => cleanTags([r])[0] ?? "";
	if (op.kind === "tagAdd") {
		if (raw.some((r) => nameOf(r) === value)) return false;
		fm[key] = [...raw, value];
		return true;
	}
	const next = raw.filter((r) => nameOf(r) !== value);
	if (next.length === raw.length) return false;
	// 마지막 태그를 빼도 속성 줄은 남긴다(「tags:」) · 글 한 줄로 적혀 있었으면 하나 남을 때 글 한 줄로
	if (next.length === 0) fm[key] = null;
	else if (next.length === 1 && typeof prev === "string") fm[key] = next[0];
	else fm[key] = next;
	return true;
}

function applyTags(fm: Frontmatter, key: string, values: string[]): boolean {
	if (!key) return false;
	const next = cleanTags(values);
	if (next.length === 0) return false;
	const current = cleanTags(readTags(fm, key));
	if (current.length === next.length && next.every((t) => current.includes(t))) return false;
	fm[key] = next;
	return true;
}

export interface EditContext {
	/** 값이 하나뿐인 축 */
	single: Record<AxisId, boolean>;
	/** 링크가 아닌 글 → 값 이름(맞는 값이 없으면 null). linkify에만 쓴다 */
	resolvePlain?: (axis: AxisId, text: string) => string | null;
}

export interface KeyChange {
	key: string;
	/** 바뀌기 전 속성 값(없던 속성이면 undefined) */
	before: unknown;
	after: unknown;
}

/** 비교용 이름: 링크면 값 이름(경로 · 별칭 뗌), 아니면 글자 그대로 */
export function rawKey(raw: string): string {
	const p = parseValue(raw);
	return p.isLink && p.target ? linkName(p.target) : nfc(raw.trim());
}

function dedup(list: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of list) {
		const k = rawKey(raw);
		if (seen.has(k)) continue;
		seen.add(k);
		out.push(raw);
	}
	return out;
}

function writeAxis(fm: Frontmatter, key: string, next: string[], single: boolean): void {
	const prev = fm[key];
	if (next.length === 0) {
		// 없던 속성을 새로 만들지 않는다. 있던 속성은 줄을 남기고 비운다(「world:」)
		if (key in fm) fm[key] = null;
		return;
	}
	if (next.length === 1 && !Array.isArray(prev) && (single || typeof prev === "string")) {
		fm[key] = next[0];
		return;
	}
	fm[key] = next;
}

/** 값 하나를 고친다. 바뀌었으면 true */
export function applyOp(fm: Frontmatter, op: EditOp, props: PropertyNames, ctx: EditContext): boolean {
	if (isTagOp(op)) return applyTagOp(fm, props.tags, op);
	if (isPropOp(op)) return applyPropOp(fm, op);
	const key = props[op.axis];
	if (!key) return false;
	const single = ctx.single[op.axis];
	const current = readRawValues(fm, key);
	let next: string[];

	switch (op.kind) {
		case "add": {
			const value = nfc(op.value);
			if (current.some((r) => rawKey(r) === value && parseValue(r).isLink)) return false;
			next = single ? [toLink(value)] : dedup([...current.filter((r) => rawKey(r) !== value), toLink(value)]);
			break;
		}
		case "remove": {
			const value = nfc(op.value);
			next = current.filter((r) => rawKey(r) !== value);
			if (next.length === current.length) return false;
			break;
		}
		case "replace": {
			const from = nfc(op.from);
			if (!current.some((r) => rawKey(r) === from)) return false;
			next = dedup(current.map((r) => (rawKey(r) === from ? toLink(nfc(op.to)) : r)));
			break;
		}
		case "set": {
			const value = nfc(op.value);
			if (current.length === 1 && rawKey(current[0]) === value && parseValue(current[0]).isLink) return false;
			next = [toLink(value)];
			break;
		}
		case "setAll": {
			const names: string[] = [];
			for (const v of op.values) {
				const name = nfc(String(v ?? "").trim());
				if (name && !names.includes(name)) names.push(name);
			}
			const want = single ? names.slice(0, 1) : names;
			if (want.length === 0) return false;
			const linked = current.filter((r) => parseValue(r).isLink).map(rawKey);
			// 같은 값들이 이미 링크로 적혀 있으면(순서만 달라도) 그대로 둔다
			if (linked.length === current.length && current.length === want.length && want.every((v) => linked.includes(v))) return false;
			// 이미 링크로 적힌 값은 원문 그대로(경로 · 별칭이 붙어 있을 수 있다)
			next = want.map((v) => current.find((r) => parseValue(r).isLink && rawKey(r) === v) ?? toLink(v));
			break;
		}
		case "linkify": {
			let touched = false;
			next = dedup(
				current.map((r) => {
					if (parseValue(r).isLink) return r;
					const found = ctx.resolvePlain?.(op.axis, r.trim()) ?? null;
					if (!found) return r;
					touched = true;
					return toLink(found);
				}),
			);
			if (!touched) return false;
			break;
		}
	}

	const hadKey = key in fm;
	const before = JSON.stringify(fm[key] ?? null);
	writeAxis(fm, key, next, single);
	return key in fm !== hadKey || JSON.stringify(fm[key] ?? null) !== before;
}

function clone<T>(v: T): T {
	return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

/**
 * 노트 하나에 고치기를 적용하면 무엇이 바뀌는지 — 원본은 건드리지 않는다.
 * 빈 배열이면 바뀔 것이 없는 노트(그런 노트는 쓰지 않는다 — 옵시디언이 한 줄 목록 등을 다시 쓰기 때문).
 */
export function planNote(fm: Frontmatter | null | undefined, ops: EditOp[], props: PropertyNames, ctx: EditContext): KeyChange[] {
	const orig = (fm ?? {}) as Frontmatter;
	const work = clone(orig);
	for (const op of ops) applyOp(work, op, props, ctx);
	const changes: KeyChange[] = [];
	const keys = Array.from(new Set(ops.map((op) => opKey(op, props)).filter(Boolean)));
	for (const key of keys) {
		const had = key in orig;
		const has = key in work;
		if (had === has && JSON.stringify(orig[key] ?? null) === JSON.stringify(work[key] ?? null)) continue;
		changes.push({ key, before: had ? clone(orig[key]) : undefined, after: has ? clone(work[key]) : undefined });
	}
	return changes;
}

/**
 * 되돌리기 — 지금 값이 그때 쓴 값(after)과 같을 때만 예전 값으로 돌린다.
 * 그새 사람이 고쳤으면 건드리지 않고 false.
 */
export function revertChange(fm: Frontmatter, change: KeyChange): boolean {
	const now = change.key in fm ? fm[change.key] : undefined;
	if (JSON.stringify(now ?? null) !== JSON.stringify(change.after ?? null)) return false;
	if (change.before === undefined) delete fm[change.key];
	else fm[change.key] = clone(change.before);
	return true;
}

/** 속성 값을 화면에 보일 글자로 — 링크는 값 이름만, 링크가 아닌 글은 「…」(글자)로 구별한다 */
export function describeProp(v: unknown): string {
	const list = readRawValues({ v } as Frontmatter, "v").map((raw) => (parseValue(raw).isLink ? rawKey(raw) : `「${rawKey(raw)}」(글자)`));
	return list.length > 0 ? list.join(" · ") : "(비어 있음)";
}

/** 아무 속성 값을 화면에 보일 글자로 */
export function describeAny(v: unknown): string {
	if (v === undefined) return "(속성 없음)";
	if (isBlank(v)) return "(비어 있음)";
	if (Array.isArray(v)) return v.map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(" · ");
	if (typeof v === "boolean") return v ? "✓ 켬" : "✗ 끔";
	if (typeof v === "object") return JSON.stringify(v);
	return String(v);
}

/** 미리보기에 보일 글자 — WORD 축은 값 이름으로, 태그는 #으로, 그 밖의 속성은 있는 그대로 */
export function describeChange(key: string, v: unknown, props: PropertyNames): string {
	if (v === undefined) return "(속성 없음)";
	if (key === props.tags) {
		const tags = cleanTags(readTags({ v } as Frontmatter, "v"));
		return tags.length > 0 ? tags.map((t) => `#${t}`).join(" ") : "(비어 있음)";
	}
	if (AXES.some((axis) => props[axis] === key)) return describeProp(v);
	return describeAny(v);
}

/** 링크가 아닌 글에 맞는 값: 이름 그대로 → 앞 기호를 뗀 이름. 비슷한 값으로 짐작하지는 않는다 */
export function resolvePlain(tax: Taxonomy, axis: AxisId, text: string): string | null {
	const t = nfc(text.trim());
	if (!t) return null;
	const e = tax.byValue[axis].get(t) ?? tax.byBare[axis].get(t) ?? tax.byBare[axis].get(bareOf(t));
	return e ? e.value : null;
}

export function singleAxes(rules: Record<AxisId, { max: number; single?: boolean }>): Record<AxisId, boolean> {
	const out = {} as Record<AxisId, boolean>;
	for (const axis of AXES) out[axis] = !!rules[axis].single || rules[axis].max === 1;
	return out;
}

// ── 작업 기록(되돌리기용) ─────────────────────────────────

export interface BatchItem {
	path: string;
	changes: KeyChange[];
}

export interface Batch {
	id: number;
	/** 화면에 보일 설명. 예: 「노트 12개 — 🔖청소년사역 → 🔖제자도」 */
	label: string;
	time: number;
	items: BatchItem[];
}
