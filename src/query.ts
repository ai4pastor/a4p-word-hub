import { AXES, AxisId, AxisRule, DEFAULT_RULES, Taxonomy } from "./types";
import { NoteRecord } from "./word-index";
import { resolveValue } from "./taxonomy";
import { compareKo, isUnder, nfc, parentOf } from "./text";
import { canonCovers, canonDrift, offCanon, offCanonPlain } from "./dashboard";

/**
 * 조합 필터 — 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * - 축 사이는 「그리고」. 축 안은 축마다 「또는(any)」 / 「모두(all)」를 고른다.
 * - 값 옆 숫자 = 누르면 나올 노트 수. 「또는」 축은 자기 축 조건만 빼고 세고,
 *   「모두」 축은 지금 결과 안에서 센다(더 고르면 좁혀지므로).
 * - 다시 훑는 것은 색인 한 번뿐이다(노트 수만큼).
 */

export type Dim = AxisId | "tags" | "folder" | "year";
export const DIMS: Dim[] = ["W", "O", "R", "D", "tags", "folder", "year"];

/** 「값 없음」을 뜻하는 자리 표시 */
export const EMPTY = "∅";

export type MatchMode = "any" | "all";

export interface AxisFilter {
	include: string[];
	exclude: string[];
	mode: MatchMode;
}

/** offList = 속성값 대시보드(정본 목록)에 없는 값을 가진 노트 — 대시보드를 정해 두었을 때만 */
export type IssueKind = "plain" | "unknown" | "offList" | "over" | "emptyKey" | "noWord";
export const ISSUE_KINDS: IssueKind[] = ["plain", "unknown", "offList", "over", "emptyKey", "noWord"];

export interface FilterState {
	axes: Record<AxisId, AxisFilter>;
	/** 모두 가진 노트만 */
	tags: string[];
	/** 맨 위 폴더 — 또는 */
	folders: string[];
	/** 연도 — 또는 */
	years: number[];
	/** 이름에 든 글자(띄어 쓴 낱말 모두) — 찾기 칸에 치고 있는 글자 */
	text: string;
	/** 제목 낱말 — 찾기 칸에서 Tab으로 건 낱말들. 모두 제목에 들어 있는 노트만(값이 없는 일반 노트도 찾는다) */
	titles: string[];
	/** 본문 낱말 — 노트의 글(머리말 뺀 본문) 안에 모두 들어 있는 노트만. 띄어쓰기가 든 구절도 한 덩어리로 찾는다 */
	body: string[];
	issue: IssueKind | null;
	/** 탐색기에서 고른 묶음 — 이 폴더들 아래이거나 이 노트들인 것만. 값 없는 노트도 함께 본다 */
	scope: FilterScope | null;
}

export interface FilterScope {
	/** 조건 칩에 보일 이름 */
	label: string;
	/** 볼트 기준 폴더 경로("" = 볼트 전체) */
	folders: string[];
	files: string[];
}

/** 저장해 둘 묶음의 노트 수 한도 — 넘으면 앞에서부터만 남긴다 */
export const SCOPE_FILES_MAX = 2000;

function cloneScope(s: FilterScope | null): FilterScope | null {
	return s ? { label: s.label, folders: s.folders.slice(), files: s.files.slice() } : null;
}

export const DEFAULT_MODE: Record<AxisId, MatchMode> = { W: "any", O: "any", R: "any", D: "all" };

export function emptyFilter(): FilterState {
	const ax = (axis: AxisId): AxisFilter => ({ include: [], exclude: [], mode: DEFAULT_MODE[axis] });
	return { axes: { W: ax("W"), O: ax("O"), R: ax("R"), D: ax("D") }, tags: [], folders: [], years: [], text: "", titles: [], body: [], issue: null, scope: null };
}

export function cloneFilter(f: FilterState): FilterState {
	const ax = (a: AxisFilter): AxisFilter => ({ include: a.include.slice(), exclude: a.exclude.slice(), mode: a.mode });
	return {
		axes: { W: ax(f.axes.W), O: ax(f.axes.O), R: ax(f.axes.R), D: ax(f.axes.D) },
		tags: f.tags.slice(),
		folders: f.folders.slice(),
		years: f.years.slice(),
		text: f.text,
		titles: f.titles.slice(),
		body: (f.body ?? []).slice(),
		issue: f.issue,
		scope: cloneScope(f.scope),
	};
}

/** 저장된 값(다른 판·손으로 고친 data.json)을 안전한 모양으로 */
export function normalizeFilter(raw: unknown): FilterState {
	const f = emptyFilter();
	if (!raw || typeof raw !== "object") return f;
	const o = raw as Record<string, unknown>;
	const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map(nfc) : []);
	const axes = (o.axes ?? {}) as Record<string, unknown>;
	for (const axis of AXES) {
		const a = (axes[axis] ?? {}) as Record<string, unknown>;
		f.axes[axis].include = strs(a.include);
		f.axes[axis].exclude = strs(a.exclude);
		if (a.mode === "any" || a.mode === "all") f.axes[axis].mode = a.mode;
	}
	f.tags = strs(o.tags);
	f.folders = strs(o.folders);
	f.years = Array.isArray(o.years) ? o.years.filter((x): x is number => typeof x === "number" && isFinite(x)) : [];
	f.text = typeof o.text === "string" ? o.text : "";
	addTitles(f, strs(o.titles));
	addBody(f, strs(o.body));
	f.issue = ISSUE_KINDS.includes(o.issue as IssueKind) ? (o.issue as IssueKind) : null;
	if (o.scope && typeof o.scope === "object") {
		const s = o.scope as Record<string, unknown>;
		const folders = strs(s.folders);
		const files = strs(s.files).slice(0, SCOPE_FILES_MAX);
		if (folders.length + files.length > 0) f.scope = { label: typeof s.label === "string" && s.label.trim() ? s.label.trim() : "고른 묶음", folders, files };
	}
	return f;
}

export function isEmptyFilter(f: FilterState): boolean {
	return (
		AXES.every((a) => f.axes[a].include.length === 0 && f.axes[a].exclude.length === 0) &&
		f.tags.length === 0 &&
		f.folders.length === 0 &&
		f.years.length === 0 &&
		!f.text.trim() &&
		f.titles.length === 0 &&
		f.body.length === 0 &&
		!f.issue &&
		!f.scope
	);
}

export function activeCount(f: FilterState): number {
	let n = f.tags.length + f.folders.length + f.years.length + f.titles.length + f.body.length + (f.issue ? 1 : 0) + (f.scope ? 1 : 0);
	for (const a of AXES) n += f.axes[a].include.length + f.axes[a].exclude.length;
	return n;
}

// ── 값 넣고 빼기 ─────────────────────────────────────────

function toggle<T>(list: T[], v: T): T[] {
	return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

/** 값을 조건에 넣는다(이미 있으면 뺀다). 「빼고 보기」에 있던 값이면 그쪽에서 옮긴다 */
export function toggleInclude(f: FilterState, axis: AxisId, value: string): void {
	const a = f.axes[axis];
	a.exclude = a.exclude.filter((x) => x !== value);
	a.include = toggle(a.include, value);
}

export function toggleExclude(f: FilterState, axis: AxisId, value: string): void {
	const a = f.axes[axis];
	a.include = a.include.filter((x) => x !== value);
	a.exclude = toggle(a.exclude, value);
}

// ── 묶음(World 대분류 ↔ 하위 값)을 아는 고르기 ────────────

function membersOf(tax: Taxonomy, axis: AxisId, group: string): string[] {
	return tax.entries[axis].filter((e) => e.group === group).map((e) => e.value);
}

function isGroupName(tax: Taxonomy, axis: AxisId, value: string): boolean {
	return tax.groups[axis].includes(value);
}

/**
 * 값을 눌러 고른다 — 묶음이 있는 축(World의 대분류 · 대시보드 소제목으로 묶인 D)은 묶음과 하위 값의 관계를 따른다.
 * - 하위 값을 고르면 그 대분류는 풀린다(「그 영역 전체」 → 「그 값만」). 대분류가 켜진 채면 「또는」이라 전체가 그대로 나온다.
 * - 대분류를 고르면 그 아래에서 따로 골라 둔 값은 풀린다(전체가 덮는다). 「빼고 보기」로 둔 하위 값은 남는다(전체에서 그것만 빼고).
 * - 이미 고른 값을 다시 누르면 그 값만 풀린다.
 */
export function pickInclude(f: FilterState, axis: AxisId, value: string, tax: Taxonomy): void {
	const a = f.axes[axis];
	const wasOn = a.include.includes(value);
	toggleInclude(f, axis, value);
	if (wasOn || value === EMPTY || tax.groups[axis].length === 0) return;
	const parent = tax.byValue[axis].get(value)?.group ?? "";
	if (parent) {
		a.include = a.include.filter((v) => v !== parent);
		a.exclude = a.exclude.filter((v) => v !== parent);
	} else if (isGroupName(tax, axis, value)) {
		const kids = new Set(membersOf(tax, axis, value));
		a.include = a.include.filter((v) => !kids.has(v));
	}
}

/** 값을 빼고 본다 — 대분류를 빼면 그 아래 값에 걸어 둔 조건은 뜻이 없어 함께 풀린다 */
export function pickExclude(f: FilterState, axis: AxisId, value: string, tax: Taxonomy): void {
	const a = f.axes[axis];
	const wasOff = a.exclude.includes(value);
	toggleExclude(f, axis, value);
	if (wasOff || value === EMPTY) return;
	if (isGroupName(tax, axis, value)) {
		const kids = new Set(membersOf(tax, axis, value));
		a.include = a.include.filter((v) => !kids.has(v));
		a.exclude = a.exclude.filter((v) => !kids.has(v));
	}
}

/**
 * 밖에서 들어온 조건(예전 판이 저장한 것 · 즐겨찾기 · 글자 입력)을 같은 약속으로 다듬는다. 결과는 바뀌지 않는다.
 * 「또는」이면 대분류가 하위 값을 덮으니 하위 값을, 「모두」면 하위 값이 더 좁으니 대분류를 뺀다. 바꾼 것이 있으면 true.
 */
export function tidyFilter(f: FilterState, tax: Taxonomy): boolean {
	let changed = false;
	for (const axis of AXES) {
		if (tax.groups[axis].length === 0) continue;
		const a = f.axes[axis];
		const before = a.include.length + a.exclude.length;
		for (const g of a.exclude.filter((v) => isGroupName(tax, axis, v))) {
			const kids = new Set(membersOf(tax, axis, g));
			a.include = a.include.filter((v) => !kids.has(v));
			a.exclude = a.exclude.filter((v) => !kids.has(v));
		}
		for (const g of a.include.filter((v) => isGroupName(tax, axis, v))) {
			const kids = new Set(membersOf(tax, axis, g));
			if (!a.include.some((v) => kids.has(v))) continue;
			if (a.mode === "all") a.include = a.include.filter((v) => v !== g);
			else a.include = a.include.filter((v) => !kids.has(v));
		}
		if (a.include.length + a.exclude.length !== before) changed = true;
	}
	return changed;
}

/**
 * 조건을 견줄 열쇠 — 고른 순서가 달라도 같은 조합이면 같다(즐겨찾기가 지금 조건과 같은지 볼 때).
 * 값이 하나뿐인 축의 「또는 / 모두」는 결과가 같아 넣지 않는다.
 */
export function filterKey(f: FilterState): string {
	const sorted = (list: string[]): string[] => list.slice().sort();
	return JSON.stringify([
		AXES.map((x) => {
			const a = f.axes[x];
			return [sorted(a.include), sorted(a.exclude), a.include.length > 1 ? a.mode : ""];
		}),
		sorted(f.tags),
		sorted(f.folders),
		f.years.slice().sort((p, q) => p - q),
		f.text.trim(),
		sorted(f.titles.map((w) => w.toLowerCase())),
		sorted(f.body.map(bodyKey)),
		f.issue ?? "",
		f.scope ? [f.scope.label, sorted(f.scope.folders), sorted(f.scope.files)] : null,
	]);
}

/**
 * 제목 낱말을 건다 — 띄어 쓴 낱말마다 하나씩. 이미 건 낱말(대소문자 무시)은 다시 넣지 않는다. 넣은 것이 있으면 true.
 */
export function addTitles(f: FilterState, words: string[]): boolean {
	let added = false;
	for (const raw of words) {
		for (const w of nfc(raw).split(/\s+/)) {
			if (!w || f.titles.some((t) => t.toLowerCase() === w.toLowerCase())) continue;
			f.titles.push(w);
			added = true;
		}
	}
	return added;
}

/** 본문 낱말을 견줄 모양 — NFC · 소문자 · 겹친 공백은 하나로 */
export function bodyKey(word: string): string {
	return nfc(word).toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * 본문 낱말을 건다 — 구절은 쪼개지 않고 한 덩어리로(「하나님의 나라」). 이미 건 것(대소문자 무시)은 다시 넣지 않는다. 넣은 것이 있으면 true.
 */
export function addBody(f: FilterState, words: string[]): boolean {
	let added = false;
	for (const raw of words) {
		const w = nfc(raw).replace(/\s+/g, " ").trim();
		if (!w || f.body.some((b) => bodyKey(b) === bodyKey(w))) continue;
		f.body.push(w);
		added = true;
	}
	return added;
}

/** 조건이 글자(제목 · 본문)로 찾는 중인가 — 그때는 WORD 값이 없는 노트도 함께 본다 */
export function searchesTitle(f: FilterState): boolean {
	return f.titles.length > 0 || f.text.trim().length > 0 || f.body.length > 0;
}

export function toggleTag(f: FilterState, tag: string): void {
	f.tags = toggle(f.tags, tag);
}

export function toggleFolder(f: FilterState, folder: string): void {
	f.folders = toggle(f.folders, folder);
}

export function toggleYear(f: FilterState, year: number): void {
	f.years = toggle(f.years, year);
}

// ── 검사(점검) ────────────────────────────────────────────

function isKnown(tax: Taxonomy, axis: AxisId, value: string): boolean {
	return tax.byValue[axis].has(value) || (axis === "W" && tax.groupEntries.has(value));
}

/** 노트 하나에 걸린 문제 종류 */
export function issuesOf(rec: NoteRecord, tax: Taxonomy, rules: Record<AxisId, AxisRule> = DEFAULT_RULES): IssueKind[] {
	const out: IssueKind[] = [];
	if (!rec.anyWord) {
		out.push("noWord");
		if (rec.hasKey.W || rec.hasKey.O || rec.hasKey.R) out.push("emptyKey");
		return out;
	}
	let plain = false;
	let unknown = false;
	let offList = false;
	let over = false;
	let emptyKey = false;
	const canon = tax.canon;
	for (const axis of AXES) {
		const n = rec.values[axis].length + rec.plain[axis].length;
		if (rec.plain[axis].length > 0) plain = true;
		if (n > rules[axis].max) over = true;
		if (n === 0 && rec.hasKey[axis] && rules[axis].min > 0) emptyKey = true;
		for (const v of rec.values[axis]) if (!isKnown(tax, axis, v)) unknown = true;
		if (!offList && canonCovers(canon, axis)) {
			for (const v of rec.values[axis]) if (offCanon(canon, axis, v)) offList = true;
			for (const t of rec.plain[axis]) if (offCanonPlain(canon, axis, t)) offList = true;
		}
	}
	if (plain) out.push("plain");
	if (unknown) out.push("unknown");
	if (offList) out.push("offList");
	if (over) out.push("over");
	if (emptyKey) out.push("emptyKey");
	return out;
}

/**
 * 노트마다 걸린 문제를 기억해 둔다 — 점검으로 모아 보는 동안 조건을 바꿀 때마다 노트 전부를 다시 따지지 않게.
 * 분류 체계 · 대시보드 목록 · 규칙이 바뀌면 새로 따진다. 노트 기록은 바뀌면 새 객체가 되므로 기록을 열쇠로 쓴다.
 */
let issueMemo: { tax: Taxonomy; canon: Taxonomy["canon"]; rules: string; map: WeakMap<NoteRecord, IssueKind[]> } | null = null;

export function issueLookup(tax: Taxonomy, rules: Record<AxisId, AxisRule> = DEFAULT_RULES): (rec: NoteRecord) => IssueKind[] {
	const key = JSON.stringify(rules);
	if (!issueMemo || issueMemo.tax !== tax || issueMemo.canon !== tax.canon || issueMemo.rules !== key) issueMemo = { tax, canon: tax.canon, rules: key, map: new WeakMap() };
	const map = issueMemo.map;
	return (rec) => {
		let out = map.get(rec);
		if (!out) map.set(rec, (out = issuesOf(rec, tax, rules)));
		return out;
	};
}

export interface IssueDetail {
	/** 어느 축의 일인가 — 값 없는 노트처럼 축이 없으면 null */
	axis: AxisId | null;
	/** 걸린 값(또는 「3개」 같은 짧은 까닭). 빈 칸이면 "" */
	text: string;
}

/** 그 노트가 그 점검에 왜 걸렸는지 — 목록의 줄에서 까닭을 보여 줄 때 쓴다 */
export function issueDetail(rec: NoteRecord, kind: IssueKind, tax: Taxonomy, rules: Record<AxisId, AxisRule> = DEFAULT_RULES): IssueDetail[] {
	const out: IssueDetail[] = [];
	if (kind === "noWord") return rec.anyWord ? out : [{ axis: null, text: "" }];
	const canon = tax.canon;
	for (const axis of AXES) {
		const n = rec.values[axis].length + rec.plain[axis].length;
		if (kind === "plain") for (const t of rec.plain[axis]) out.push({ axis, text: t });
		else if (kind === "unknown") {
			for (const v of rec.values[axis]) if (!isKnown(tax, axis, v)) out.push({ axis, text: v });
		} else if (kind === "offList") {
			if (!canonCovers(canon, axis)) continue;
			for (const v of rec.values[axis]) if (offCanon(canon, axis, v)) out.push({ axis, text: v });
			for (const t of rec.plain[axis]) if (offCanonPlain(canon, axis, t)) out.push({ axis, text: t });
		} else if (kind === "over") {
			if (rec.anyWord && n > rules[axis].max) out.push({ axis, text: `${n}개` });
		} else if (kind === "emptyKey") {
			if (n === 0 && rec.hasKey[axis] && rules[axis].min > 0) out.push({ axis, text: "" });
		}
	}
	return out;
}

export interface HealthSummary {
	/** 문제 종류별 노트 수 */
	notes: Record<IssueKind, number>;
	/** 축별 건수 — 화면의 「world 2 · outcome 6」 줄 */
	plain: Record<AxisId, number>;
	unknown: Record<AxisId, number>;
	over: Record<AxisId, number>;
	emptyKey: Record<AxisId, number>;
	/** PKM 폴더에 없는데 쓰인 값(축별, 많이 쓰인 순) */
	unknownValues: Record<AxisId, [string, number][]>;
	/** 한 번도 안 쓰인 값 */
	unused: Record<AxisId, string[]>;
	total: number;
	/** 속성값 대시보드를 정해 두었는가 — 아래 넷은 그때만 뜻이 있다 */
	hasCanon: boolean;
	/** 축별: 대시보드에 없는 값을 가진 노트 수 */
	offList: Record<AxisId, number>;
	/** 대시보드에 없는데 쓰인 값(축별, 많이 쓰인 순). plain = 링크가 아니라 글자로 적힌 것 */
	offValues: Record<AxisId, { value: string; count: number; plain: boolean }[]>;
	/** 대시보드에는 있는데 값 노트가 없는 값 */
	canonMissing: Record<AxisId, string[]>;
	/** 값 노트는 있는데 대시보드에 없는 값 */
	canonExtra: Record<AxisId, string[]>;
}

export function healthSummary(records: NoteRecord[], tax: Taxonomy, rules: Record<AxisId, AxisRule> = DEFAULT_RULES): HealthSummary {
	const zero = (): Record<AxisId, number> => ({ W: 0, O: 0, R: 0, D: 0 });
	const notes: Record<IssueKind, number> = { plain: 0, unknown: 0, offList: 0, over: 0, emptyKey: 0, noWord: 0 };
	const canon = tax.canon;
	const offList = zero();
	const offLinked: Record<AxisId, Map<string, number>> = { W: new Map(), O: new Map(), R: new Map(), D: new Map() };
	const offPlain: Record<AxisId, Map<string, number>> = { W: new Map(), O: new Map(), R: new Map(), D: new Map() };
	const plain = zero();
	const unknown = zero();
	const over = zero();
	const emptyKey = zero();
	const unknownMap: Record<AxisId, Map<string, number>> = { W: new Map(), O: new Map(), R: new Map(), D: new Map() };
	const used: Record<AxisId, Set<string>> = { W: new Set(), O: new Set(), R: new Set(), D: new Set() };

	for (const rec of records) {
		for (const kind of issuesOf(rec, tax, rules)) notes[kind]++;
		if (!rec.anyWord) {
			for (const axis of AXES) if (rec.hasKey[axis] && rules[axis].min > 0) emptyKey[axis]++;
			continue;
		}
		for (const axis of AXES) {
			const n = rec.values[axis].length + rec.plain[axis].length;
			if (rec.plain[axis].length > 0) plain[axis]++;
			if (n > rules[axis].max) over[axis]++;
			if (n === 0 && rec.hasKey[axis] && rules[axis].min > 0) emptyKey[axis]++;
			let hasUnknown = false;
			for (const v of rec.values[axis]) {
				used[axis].add(v);
				if (!isKnown(tax, axis, v)) {
					hasUnknown = true;
					unknownMap[axis].set(v, (unknownMap[axis].get(v) ?? 0) + 1);
				}
			}
			if (hasUnknown) unknown[axis]++;
			if (canonCovers(canon, axis)) {
				let off = false;
				for (const v of rec.values[axis]) {
					if (!offCanon(canon, axis, v)) continue;
					off = true;
					offLinked[axis].set(v, (offLinked[axis].get(v) ?? 0) + 1);
				}
				for (const t of rec.plain[axis]) {
					if (!offCanonPlain(canon, axis, t)) continue;
					off = true;
					offPlain[axis].set(t, (offPlain[axis].get(t) ?? 0) + 1);
				}
				if (off) offList[axis]++;
			}
		}
	}

	const unknownValues = {} as Record<AxisId, [string, number][]>;
	const unused = {} as Record<AxisId, string[]>;
	for (const axis of AXES) {
		unknownValues[axis] = Array.from(unknownMap[axis].entries()).sort((a, b) => b[1] - a[1] || compareKo(a[0], b[0]));
		unused[axis] = tax.entries[axis].filter((e) => !used[axis].has(e.value)).map((e) => e.value);
	}
	const offValues = {} as HealthSummary["offValues"];
	for (const axis of AXES) {
		offValues[axis] = [
			...Array.from(offLinked[axis].entries()).map(([value, count]) => ({ value, count, plain: false })),
			...Array.from(offPlain[axis].entries()).map(([value, count]) => ({ value, count, plain: true })),
		].sort((a, b) => b.count - a.count || compareKo(a.value, b.value));
	}
	const drift = canonDrift(tax);
	return {
		notes,
		plain,
		unknown,
		over,
		emptyKey,
		unknownValues,
		unused,
		total: records.length,
		hasCanon: !!canon && canon.total > 0,
		offList,
		offValues,
		canonMissing: drift.missing,
		canonExtra: drift.extra,
	};
}

// ── 조건 맞추기 ───────────────────────────────────────────

interface CompiledAxis {
	active: boolean;
	mode: MatchMode;
	/** 고른 값마다 「이 중 하나를 가지면 맞음」 묶음 — 대분류를 고르면 그 아래 값 전부 */
	alts: Set<string>[];
	/** alts를 합친 것(「또는」 빠른 판정 · 「함께 쓰인 값」에서 빼기) */
	union: Set<string>;
	wantEmpty: boolean;
	exclude: Set<string>;
	excludeEmpty: boolean;
}

export interface CompiledFilter {
	axes: Record<AxisId, CompiledAxis>;
	tags: string[];
	folders: Set<string>;
	years: Set<number>;
	words: string[];
	/** 본문 낱말마다 그 낱말이 본문에 든 노트의 경로들 — 아직 읽지 못한 낱말은 빈 묶음(읽는 대로 채워진다) */
	body: ReadonlySet<string>[];
	issue: IssueKind | null;
	/** 묶음 조건 — 없으면 null */
	scope: { folders: string[]; files: Set<string>; all: boolean } | null;
	tax: Taxonomy;
	rules: Record<AxisId, AxisRule>;
	/** 노트에 걸린 문제(기억해 둔 것) — 점검 조건이 있을 때 쓴다 */
	issues: (rec: NoteRecord) => IssueKind[];
	/** World 값 → 묶음 이름 */
	groupOf: Map<string, string>;
	/** 축별 값 → 묶음 이름(묶음이 없는 축은 빈 지도). `groupOfBy.W`가 `groupOf`다 */
	groupOfBy: Record<AxisId, Map<string, string>>;
}

const NO_PATHS: ReadonlySet<string> = new Set();

/** bodyHits = 본문 낱말(`bodyKey`) → 그 낱말이 본문에 든 노트의 경로들. 본문은 화면 쪽이 읽어 준다(여기서는 파일을 읽지 않는다) */
export function compileFilter(
	f: FilterState,
	tax: Taxonomy,
	rules: Record<AxisId, AxisRule> = DEFAULT_RULES,
	bodyHits?: (word: string) => ReadonlySet<string> | undefined,
): CompiledFilter {
	const groupOfBy = { W: new Map(), O: new Map(), R: new Map(), D: new Map() } as Record<AxisId, Map<string, string>>;
	const membersBy = { W: new Map(), O: new Map(), R: new Map(), D: new Map() } as Record<AxisId, Map<string, string[]>>;
	for (const axis of AXES) {
		for (const e of tax.entries[axis]) {
			if (!e.group) continue;
			groupOfBy[axis].set(e.value, e.group);
			const list = membersBy[axis].get(e.group);
			if (list) list.push(e.value);
			else membersBy[axis].set(e.group, [e.value]);
		}
	}
	const groupOf = groupOfBy.W;
	const expand = (axis: AxisId, value: string): Set<string> => {
		const set = new Set<string>([value]);
		for (const m of membersBy[axis].get(value) ?? []) set.add(m);
		return set;
	};

	const axes = {} as Record<AxisId, CompiledAxis>;
	for (const axis of AXES) {
		const a = f.axes[axis];
		const alts = a.include.filter((v) => v !== EMPTY).map((v) => expand(axis, v));
		const union = new Set<string>();
		for (const s of alts) for (const v of s) union.add(v);
		const exclude = new Set<string>();
		for (const v of a.exclude) if (v !== EMPTY) for (const x of expand(axis, v)) exclude.add(x);
		axes[axis] = {
			active: a.include.length > 0 || a.exclude.length > 0,
			mode: a.mode,
			alts,
			union,
			wantEmpty: a.include.includes(EMPTY),
			exclude,
			excludeEmpty: a.exclude.includes(EMPTY),
		};
	}
	return {
		axes,
		tags: f.tags.slice(),
		folders: new Set(f.folders),
		years: new Set(f.years),
		words: [...f.titles, ...f.text.split(/\s+/)].map((w) => nfc(w).toLowerCase()).filter(Boolean),
		body: f.body
			.map(bodyKey)
			.filter(Boolean)
			.map((w) => bodyHits?.(w) ?? NO_PATHS),
		issue: f.issue,
		scope: f.scope ? { folders: f.scope.folders.filter(Boolean), files: new Set(f.scope.files), all: f.scope.folders.includes("") } : null,
		tax,
		rules,
		issues: issueLookup(tax, rules),
		groupOf,
		groupOfBy,
	};
}

function passesAxis(rec: NoteRecord, axis: AxisId, c: CompiledAxis): boolean {
	if (!c.active) return true;
	const vals = rec.values[axis];
	// 「값 없음」 = 링크로 적힌 값이 없음. 글자로만 적힌 노트도 여기에 든다 —
	// 왼쪽 숫자 · 교차표 · 흐름의 「값 없음」 칸이 모두 같은 기준이어야 누른 숫자와 나온 노트 수가 맞는다
	const isEmpty = vals.length === 0;
	if (c.excludeEmpty && isEmpty) return false;
	if (c.exclude.size > 0) for (const v of vals) if (c.exclude.has(v)) return false;
	if (c.alts.length === 0 && !c.wantEmpty) return true;
	if (c.mode === "any") {
		if (c.wantEmpty && isEmpty) return true;
		for (const v of vals) if (c.union.has(v)) return true;
		return false;
	}
	if (c.wantEmpty && !isEmpty) return false;
	for (const alt of c.alts) {
		let hit = false;
		for (const v of vals) {
			if (alt.has(v)) {
				hit = true;
				break;
			}
		}
		if (!hit) return false;
	}
	return true;
}

function passesDim(rec: NoteRecord, c: CompiledFilter, dim: Dim): boolean {
	switch (dim) {
		case "tags":
			for (const t of c.tags) if (!rec.tags.includes(t)) return false;
			return true;
		case "folder":
			return c.folders.size === 0 || c.folders.has(rec.top);
		case "year":
			return c.years.size === 0 || c.years.has(rec.year);
		default:
			return passesAxis(rec, dim, c.axes[dim]);
	}
}

/** 글자 찾기·점검처럼 어느 축의 숫자에도 늘 걸리는 조건 */
function passesFixed(rec: NoteRecord, c: CompiledFilter): boolean {
	for (const w of c.words) if (!rec.lower.includes(w)) return false;
	for (const set of c.body) if (!set.has(rec.path)) return false;
	if (c.issue && !c.issues(rec).includes(c.issue)) return false;
	if (c.scope && !c.scope.all && !c.scope.files.has(rec.path) && !c.scope.folders.some((d) => isUnder(rec.path, d))) return false;
	return true;
}

export function matches(rec: NoteRecord, c: CompiledFilter): boolean {
	if (!passesFixed(rec, c)) return false;
	for (const dim of DIMS) if (!passesDim(rec, c, dim)) return false;
	return true;
}

/**
 * 그 축의 「빼고 보기」에 걸려 떨어진 노트인가.
 * 그런 노트는 그 축에서 값을 더 골라도 나오지 않으므로, 값 옆 숫자(누르면 나올 노트 수)에 세면 안 된다.
 */
function excludedBy(rec: NoteRecord, c: CompiledFilter, dim: Dim): boolean {
	if (dim === "tags" || dim === "folder" || dim === "year") return false;
	const a = c.axes[dim];
	const vals = rec.values[dim];
	if (a.excludeEmpty && vals.length === 0) return true;
	if (a.exclude.size > 0) for (const v of vals) if (a.exclude.has(v)) return true;
	return false;
}

function dimMode(c: CompiledFilter, dim: Dim): MatchMode {
	if (dim === "tags") return "all";
	if (dim === "folder" || dim === "year") return "any";
	return c.axes[dim].mode;
}

export interface Facets {
	axes: Record<AxisId, Map<string, number>>;
	/** World 묶음 이름 → 노트 수 */
	groups: Map<string, number>;
	/** 축별 묶음 이름 → 노트 수. `groupsBy.W`가 `groups`다 */
	groupsBy: Record<AxisId, Map<string, number>>;
	tags: Map<string, number>;
	folders: Map<string, number>;
	years: Map<number, number>;
}

export interface CoValue {
	axis: AxisId;
	value: string;
	count: number;
}

export interface QueryResult {
	hits: NoteRecord[];
	/** 값 옆 숫자 — 누르면 나올 노트 수(「또는」 축은 자기 축 조건만 빼고, 「모두」 축은 지금 결과 안에서) */
	facets: Facets;
	/**
	 * 그 칸의 조건만 빼고 센 수(「모두」 칸도). 왼쪽 목록의 줄 세우기 · 무엇을 보일지에 쓴다 —
	 * 그 칸 안에서 값을 골라도 이 수는 바뀌지 않으므로, 누른 줄이 자리를 옮기지 않는다.
	 */
	base: Facets;
	/** 값 · 폴더 · 연도 조건과 상관없이 센 수(글자 찾기 · 점검 · 묶음만 걸림) — 줄이 있고 없고를 정한다. 태그는 세지 않는다 */
	uni: Facets;
	/** 결과 노트들이 함께 가진 값(조건에 든 값은 뺌) — 축 순서(W · O · R · D)대로, 축 안에서는 많은 순 */
	co: CoValue[];
	/** 살펴본 노트 수 */
	scanned: number;
}

function bump<K>(map: Map<K, number>, key: K): void {
	map.set(key, (map.get(key) ?? 0) + 1);
}

function countDim(rec: NoteRecord, c: CompiledFilter, dim: Dim, facets: Facets): void {
	switch (dim) {
		case "tags":
			for (const t of rec.tags) bump(facets.tags, t);
			return;
		case "folder":
			bump(facets.folders, rec.top);
			return;
		case "year":
			bump(facets.years, rec.year);
			return;
		default: {
			const vals = rec.values[dim];
			if (vals.length === 0) {
				bump(facets.axes[dim], EMPTY);
				return;
			}
				for (const v of vals) bump(facets.axes[dim], v);
			const gof = c.groupOfBy[dim];
			if (dim === "W" || gof.size > 0) {
				// 한 노트가 같은 묶음의 값을 여럿 가져도 그 묶음에는 한 번만 센다
				let seen: string | null = null;
				let more: Set<string> | null = null;
				for (const v of vals) {
					const g = gof.get(v) ?? (dim === "W" && c.tax.groupEntries.has(v) ? v : "");
					if (!g || g === seen || more?.has(g)) continue;
					if (seen === null) seen = g;
					else (more ??= new Set()).add(g);
					bump(facets.groupsBy[dim], g);
				}
			}
		}
	}
}

function newFacets(): Facets {
	const groups = new Map<string, number>();
	return {
		axes: { W: new Map(), O: new Map(), R: new Map(), D: new Map() },
		groups,
		groupsBy: { W: groups, O: new Map(), R: new Map(), D: new Map() },
		tags: new Map(),
		folders: new Map(),
		years: new Map(),
	};
}

const UNI_DIMS: Dim[] = ["W", "O", "R", "D", "folder", "year"];

/** coLimit = 「함께 쓰인 값」을 축마다 몇 개까지 */
export function runQuery(records: NoteRecord[], c: CompiledFilter, coLimit = 24): QueryResult {
	const facets = newFacets();
	const base = newFacets();
	const uni = newFacets();
	const coMaps: Record<AxisId, Map<string, number>> = { W: new Map(), O: new Map(), R: new Map(), D: new Map() };
	const hits: NoteRecord[] = [];

	for (const rec of records) {
		if (!passesFixed(rec, c)) continue;
		for (const dim of UNI_DIMS) countDim(rec, c, dim, uni);
		let failed: Dim | null = null;
		let fails = 0;
		for (const dim of DIMS) {
			if (passesDim(rec, c, dim)) continue;
			fails++;
			failed = dim;
			if (fails > 1) break;
		}
		if (fails === 0) {
			hits.push(rec);
			for (const dim of DIMS) {
				countDim(rec, c, dim, facets);
				countDim(rec, c, dim, base);
			}
			for (const axis of AXES) for (const v of rec.values[axis]) bump(coMaps[axis], v);
		} else if (fails === 1 && failed && !excludedBy(rec, c, failed)) {
			countDim(rec, c, failed, base);
			if (dimMode(c, failed) === "any") countDim(rec, c, failed, facets);
		}
	}

	const co: CoValue[] = [];
	for (const axis of AXES) {
		const inc = c.axes[axis];
		const list: CoValue[] = [];
		for (const [value, count] of coMaps[axis]) {
			if (inc.union.has(value)) continue;
			// 결과 전부가 가진 값은 좁히는 데 쓸모가 없다
			if (count === hits.length && hits.length > 1) continue;
			list.push({ axis, value, count });
		}
		list.sort((a, b) => b.count - a.count || compareKo(a.value, b.value));
		for (const x of list.slice(0, coLimit)) co.push(x);
	}
	return { hits, facets, base, uni, co, scanned: records.length };
}

// ── 지도 · 교차표 ─────────────────────────────────────────

/** 진하기 0~4 — 0은 노트 없음. 제곱근 비례라 적은 수도 눈에 띈다 */
export function heatLevel(count: number, max: number): number {
	if (!count) return 0;
	return Math.max(1, Math.min(4, Math.ceil(4 * Math.sqrt(count / Math.max(1, max)))));
}

export interface CrossTab {
	rows: string[];
	cols: string[];
	/** crossKey(줄, 칸) → 노트 수 */
	cells: Map<string, number>;
	rowTotal: Map<string, number>;
	colTotal: Map<string, number>;
	max: number;
}

export function crossKey(row: string, col: string): string {
	return `${row}\n${col}`;
}

/**
 * 두 축을 가로세로로 — 줄 값과 칸 값을 함께 가진 노트 수. 값이 없는 노트는 EMPTY 줄 · 칸에 센다.
 * 순서는 PKM 폴더의 값 순서(D는 많이 쓰인 순), 값 노트가 없는 값은 그 뒤, EMPTY는 맨 끝.
 */
export function crossTab(hits: NoteRecord[], rowAxis: AxisId, colAxis: AxisId, tax: Taxonomy): CrossTab {
	const cells = new Map<string, number>();
	const rowTotal = new Map<string, number>();
	const colTotal = new Map<string, number>();
	const of = (rec: NoteRecord, axis: AxisId): string[] => (rec.values[axis].length > 0 ? rec.values[axis] : [EMPTY]);
	let max = 0;
	for (const rec of hits) {
		const rs = of(rec, rowAxis);
		const cs = of(rec, colAxis);
		for (const r of rs) bump(rowTotal, r);
		for (const c of cs) bump(colTotal, c);
		for (const r of rs) {
			for (const c of cs) {
				const k = crossKey(r, c);
				const n = (cells.get(k) ?? 0) + 1;
				cells.set(k, n);
				if (n > max) max = n;
			}
		}
	}
	const order = (axis: AxisId, totals: Map<string, number>): string[] => {
		const known = tax.entries[axis].map((e) => e.value).filter((v) => totals.has(v));
		if (axis === "D") known.sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || compareKo(a, b));
		const seen = new Set(known);
		const rest = Array.from(totals.keys())
			.filter((v) => v !== EMPTY && !seen.has(v))
			.sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || compareKo(a, b));
		return [...known, ...rest, ...(totals.has(EMPTY) ? [EMPTY] : [])];
	};
	return { rows: order(rowAxis, rowTotal), cols: order(colAxis, colTotal), cells, rowTotal, colTotal, max };
}

// ── 정렬 ─────────────────────────────────────────────────

export type SortKey = "date" | "name" | "mtime" | "folder" | "world" | "route";
export const SORT_KEYS: SortKey[] = ["date", "name", "mtime", "folder", "world", "route"];

export interface SortOptions {
	/** 거꾸로 — 목록의 칸 이름을 한 번 더 누르면 */
	reverse?: boolean;
	/** 단계 값의 차례(분류 체계의 Route 순서) — 「단계」로 줄 세울 때 */
	routeOrder?: string[];
}

/**
 * 목록 줄 세우기. 날짜 · 고친 순은 새것부터, 이름 · 폴더 · 영역은 가나다 · 번호순, 단계는 일의 차례(입력 → …).
 * 폴더 · 영역 · 단계는 같은 것끼리 모은 뒤 그 안에서 새것부터. 값이 없는 노트는 맨 뒤.
 */
export function sortHits(hits: NoteRecord[], key: SortKey, opts: SortOptions = {}): NoteRecord[] {
	const out = hits.slice();
	const byDate = (a: NoteRecord, b: NoteRecord): number =>
		Number(a.dateGuessed) - Number(b.dateGuessed) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || b.mtime - a.mtime || compareKo(a.path, b.path);
	const last = "\uffff";
	if (key === "name") out.sort((a, b) => compareKo(a.name, b.name) || compareKo(a.path, b.path));
	else if (key === "mtime") out.sort((a, b) => b.mtime - a.mtime || compareKo(a.path, b.path));
	else if (key === "folder") out.sort((a, b) => compareKo(parentOf(a.path), parentOf(b.path)) || byDate(a, b));
	else if (key === "world") out.sort((a, b) => compareKo(a.values.W[0] ?? last, b.values.W[0] ?? last) || byDate(a, b));
	else if (key === "route") {
		const order = opts.routeOrder ?? [];
		const rank = (r: NoteRecord): number => {
			if (r.values.R.length === 0) return Number.MAX_SAFE_INTEGER;
			const i = order.indexOf(r.values.R[0]);
			return i >= 0 ? i : order.length;
		};
		out.sort((a, b) => rank(a) - rank(b) || byDate(a, b));
	} else out.sort(byDate);
	if (opts.reverse) out.reverse();
	return out;
}

// ── 글자로 조건 넣기 ──────────────────────────────────────

export interface ParsedQuery {
	adds: { axis: AxisId; value: string; exclude: boolean }[];
	tags: string[];
	/** 「b:낱말」 · 「본문:낱말」 — 본문에서 찾을 낱말 */
	body: string[];
	/** 값으로 못 맞춘 조각 — 그대로 이름 찾기에 쓴다 */
	text: string;
	/** 「w:없는값」처럼 축은 적었는데 맞는 값이 없던 조각 */
	unresolved: string[];
}

const PREFIX: Record<string, AxisId> = { w: "W", o: "O", r: "R", d: "D" };

function tokenize(input: string): string[] {
	const out: string[] = [];
	const re = /(-?(?:[a-zA-Z]|본문):)?"([^"]*)"|\S+/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(input)) !== null) {
		if (m[2] !== undefined) out.push((m[1] ?? "") + m[2]);
		else out.push(m[0]);
	}
	return out;
}

/**
 * 「w:201 d:십자가 -r:완료 #청소년부 거울」 → 조건. 축 글자는 w·o·r·d, 앞의 -는 「빼고」, #은 태그.
 * 값은 이름·번호·앞부분으로 맞춘다(「없음」은 값이 빈 노트).
 */
export function parseQuery(input: string, tax: Taxonomy): ParsedQuery {
	const out: ParsedQuery = { adds: [], tags: [], body: [], text: "", unresolved: [] };
	const rest: string[] = [];
	for (const tok of tokenize(nfc(input))) {
		const b = tok.match(/^(?:[bB]|본문):(.+)$/);
		if (b) {
			if (b[1].trim()) out.body.push(b[1].trim());
			continue;
		}
		const m = tok.match(/^(-)?([wordWORD]):(.+)$/);
		if (m) {
			const axis = PREFIX[m[2].toLowerCase()];
			const q = m[3].trim();
			if (q === "없음" || q === EMPTY) {
				out.adds.push({ axis, value: EMPTY, exclude: !!m[1] });
				continue;
			}
			const entry = resolveValue(tax, axis, q);
			if (entry) out.adds.push({ axis, value: entry.value, exclude: !!m[1] });
			else out.unresolved.push(tok);
			continue;
		}
		if (tok.startsWith("#") && tok.length > 1) {
			out.tags.push(tok.slice(1));
			continue;
		}
		rest.push(tok);
	}
	out.text = rest.join(" ");
	return out;
}

/** 조건을 짧은 글자로 — 저장한 보기 이름·창 제목에 쓴다. 예: "201 · 십자가 · 완료 빼고" */
export function describeFilter(f: FilterState, tax: Taxonomy): string {
	const parts: string[] = [];
	const short = (axis: AxisId, value: string): string => {
		if (value === EMPTY) return "없음";
		const e = tax.byValue[axis].get(value) ?? tax.groupEntries.get(value);
		if (!e) return value;
		return e.bare;
	};
	for (const axis of AXES) {
		for (const v of f.axes[axis].include) parts.push(short(axis, v));
		for (const v of f.axes[axis].exclude) parts.push(`${short(axis, v)} 빼고`);
	}
	if (f.scope) parts.push(f.scope.label);
	for (const t of f.tags) parts.push(`#${t}`);
	for (const d of f.folders) parts.push(d || "볼트 맨 위");
	for (const y of f.years) parts.push(String(y));
	for (const w of f.titles) parts.push(`「${w}」`);
	for (const w of f.body) parts.push(`본문「${w}」`);
	if (f.text.trim()) parts.push(`「${f.text.trim()}」`);
	return parts.join(" · ");
}

// ── 조건 하나씩 ──────────────────────────────────────────

export interface FilterPart {
	/** 화면에 보일 이름 — 「십자가」 · 「완료 빼고」 · 「#청소년부」 … */
	label: string;
	/** 그 조건 하나만 뺀다 */
	drop(f: FilterState): void;
}

/**
 * 걸려 있는 조건을 하나씩 — 결과가 0일 때 「이 조건을 빼면 몇 개」를 보여 주는 데 쓴다.
 * 탐색기에서 고른 묶음(scope)과 점검은 「좁히는 조건」이 아니라 「보는 범위」라 넣지 않는다.
 */
export function filterParts(f: FilterState, tax: Taxonomy): FilterPart[] {
	const parts: FilterPart[] = [];
	const short = (axis: AxisId, value: string): string => {
		if (value === EMPTY) return `${axis} 값 없음`;
		return (tax.byValue[axis].get(value) ?? tax.groupEntries.get(value))?.bare ?? value;
	};
	for (const axis of AXES) {
		for (const v of f.axes[axis].include) parts.push({ label: short(axis, v), drop: (x) => (x.axes[axis].include = x.axes[axis].include.filter((y) => y !== v)) });
		for (const v of f.axes[axis].exclude) parts.push({ label: `${short(axis, v)} 빼고`, drop: (x) => (x.axes[axis].exclude = x.axes[axis].exclude.filter((y) => y !== v)) });
	}
	for (const t of f.tags) parts.push({ label: `#${t}`, drop: (x) => (x.tags = x.tags.filter((y) => y !== t)) });
	for (const d of f.folders) parts.push({ label: d || "볼트 맨 위", drop: (x) => (x.folders = x.folders.filter((y) => y !== d)) });
	for (const y of f.years) parts.push({ label: String(y), drop: (x) => (x.years = x.years.filter((z) => z !== y)) });
	for (const w of f.titles) parts.push({ label: `제목 「${w}」`, drop: (x) => (x.titles = x.titles.filter((y) => y !== w)) });
	for (const w of f.body) parts.push({ label: `본문 「${w}」`, drop: (x) => (x.body = x.body.filter((y) => y !== w)) });
	if (f.text.trim()) parts.push({ label: `제목 「${f.text.trim()}」`, drop: (x) => (x.text = "") });
	return parts;
}
