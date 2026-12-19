import { AxisId, AxisRule, AXES, DEFAULT_PROPS, DEFAULT_RULES, PropertyNames } from "./types";
import { FilterState, isEmptyFilter, normalizeFilter, SORT_KEYS, SortKey } from "./query";
import { isUnder, nfc, normalizeFolder } from "./text";

/** 설정 값 — 옵시디언에 기대지 않는다(노드에서 시험). */

export const SETTINGS_VERSION = 1;

export interface HubSettings {
	settingsVersion: number;
	/** 값 노트가 모인 폴더(볼트 기준). 빈 값이면 아직 안 정함 */
	pkmFolder: string;
	/** 목록에서 빼고 볼 폴더들 */
	excludeFolders: string[];
	props: PropertyNames;
	/** D축을 부르는 이름 — Doctrine · Discipline 등 */
	dName: string;
	rules: Record<AxisId, AxisRule>;
	/** 값 자체를 바꾸는 일(만들기 · 이름 바꾸기 · 합치기) 잠금 — 값 목록의 정본이 따로 있는 볼트용 */
	lockValues: boolean;
	/**
	 * 노트 하나를 휴지통으로 옮길 때 목록 창을 띄우지 않고 바로 옮긴다(옮긴 뒤 「되살리기」가 있다).
	 * 끄면 하나를 옮길 때도 먼저 보여 준다. 여러 노트는 늘 먼저 보여 준다.
	 */
	quickTrash: boolean;
	/**
	 * 속성값 대시보드 노트의 경로 — 분류 체계의 정본 목록을 적어 둔 노트. 빈 값이면 쓰지 않는다.
	 * 정해 두면 「대시보드에 없는 값」을 점검에서 가려 본다(AI가 지어낸 값 찾기).
	 */
	dashboardNote: string;
	/** 분류 템플릿(Templater 템플릿 노트)의 경로. 빈 값이면 「템플릿으로 분류」를 쓰지 않는다 */
	classifyTemplate: string;
	sort: SortKey;
	/** 마지막에 보던 조건 — 다시 열면 그대로 */
	lastFilter: FilterState | null;
	/** 이름 붙여 저장한 조건(즐겨찾기) */
	savedViews: SavedView[];
	/** 방금 쓴 조합(새것부터, 다섯 개까지) — 즐겨찾기 줄 끝의 「최근」 */
	recentFilters: FilterState[];
	/** 보던 화면 모양 — 옵시디언을 다시 켜도 그대로 */
	ui: UiState;
}

export interface UiState {
	view: "list" | "map" | "cross" | "board";
	healthOpen: boolean;
	/** 목록 줄에 폴더 · 값 · 태그 칸을 보일지 */
	detail: boolean;
	/** 미리보기 본문 글자 크기 배율(0.7 ~ 2, 1 = 옵시디언의 본문 크기) */
	previewZoom: number;
	cross: { row: AxisId; col: AxisId };
	openGroups: string[];
	expanded: string[];
	/** 목록을 거꾸로 줄 세웠는가(칸 이름을 한 번 더 눌렀을 때) */
	sortReverse: boolean;
}

export interface SavedView {
	name: string;
	filter: FilterState;
	/** 담을 때의 보기 · 정렬 — 부르면 함께 돌아온다(예전 판에서 담은 것에는 없다) */
	view?: UiState["view"];
	sort?: SortKey;
	sortReverse?: boolean;
}

export const DEFAULT_SETTINGS: HubSettings = {
	settingsVersion: SETTINGS_VERSION,
	pkmFolder: "",
	excludeFolders: [],
	props: { ...DEFAULT_PROPS },
	dName: "Doctrine",
	rules: cloneRules(DEFAULT_RULES),
	lockValues: false,
	quickTrash: true,
	dashboardNote: "",
	classifyTemplate: "",
	sort: "date",
	lastFilter: null,
	savedViews: [],
	recentFilters: [],
	ui: { view: "list", healthOpen: false, detail: true, previewZoom: 1, cross: { row: "O", col: "R" }, openGroups: [], expanded: [], sortReverse: false },
};

function cloneRules(r: Record<AxisId, AxisRule>): Record<AxisId, AxisRule> {
	return { W: { ...r.W }, O: { ...r.O }, R: { ...r.R }, D: { ...r.D } };
}

function str(v: unknown, fallback: string): string {
	return typeof v === "string" ? v : fallback;
}

function nonEmpty(v: unknown, fallback: string): string {
	return typeof v === "string" && v.trim() ? v.trim() : fallback;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
	const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
	if (!isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, Math.round(n)));
}

/** 저장된 data.json(없는 키 · 다른 판 · 손으로 고친 값)을 안전한 설정으로 */
export function normalizeSettings(raw: unknown): HubSettings {
	const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = DEFAULT_SETTINGS;
	const p = (o.props && typeof o.props === "object" ? o.props : {}) as Record<string, unknown>;
	const r = (o.rules && typeof o.rules === "object" ? o.rules : {}) as Record<string, unknown>;

	const rules = cloneRules(DEFAULT_RULES);
	for (const axis of AXES) {
		const a = (r[axis] && typeof r[axis] === "object" ? r[axis] : {}) as Record<string, unknown>;
		rules[axis].min = clampInt(a.min, 0, 20, rules[axis].min);
		rules[axis].max = clampInt(a.max, Math.max(1, rules[axis].min), 50, rules[axis].max);
	}

	const u = (o.ui && typeof o.ui === "object" ? o.ui : {}) as Record<string, unknown>;
	const uc = (u.cross && typeof u.cross === "object" ? u.cross : {}) as Record<string, unknown>;
	const axisOr = (v: unknown, fallback: AxisId): AxisId => (AXES.includes(v as AxisId) ? (v as AxisId) : fallback);
	const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []);
	const crossRow = axisOr(uc.row, "O");
	const crossCol = axisOr(uc.col, "R");
	const ui: UiState = {
		view: u.view === "map" || u.view === "cross" || u.view === "board" ? u.view : "list",
		healthOpen: u.healthOpen === true,
		detail: u.detail !== false,
		previewZoom: Math.round(Math.min(2, Math.max(0.7, typeof u.previewZoom === "number" && isFinite(u.previewZoom) ? u.previewZoom : 1)) * 10) / 10,
		cross: crossRow === crossCol ? { row: "O", col: "R" } : { row: crossRow, col: crossCol },
		openGroups: strList(u.openGroups),
		expanded: strList(u.expanded),
		sortReverse: u.sortReverse === true,
	};

	const exclude = Array.isArray(o.excludeFolders)
		? Array.from(new Set(o.excludeFolders.filter((x): x is string => typeof x === "string").map(normalizeFolder).filter(Boolean)))
		: [];

	return {
		settingsVersion: SETTINGS_VERSION,
		pkmFolder: normalizeFolder(str(o.pkmFolder, d.pkmFolder)),
		excludeFolders: exclude,
		props: {
			W: nonEmpty(p.W, d.props.W),
			O: nonEmpty(p.O, d.props.O),
			R: nonEmpty(p.R, d.props.R),
			D: nonEmpty(p.D, d.props.D),
			tags: nonEmpty(p.tags, d.props.tags),
		},
		dName: nonEmpty(o.dName, d.dName),
		rules,
		lockValues: o.lockValues === true,
		quickTrash: o.quickTrash !== false,
		dashboardNote: str(o.dashboardNote, d.dashboardNote).trim().normalize("NFC"),
		classifyTemplate: str(o.classifyTemplate, d.classifyTemplate).trim().normalize("NFC"),
		sort: SORT_KEYS.includes(o.sort as SortKey) ? (o.sort as SortKey) : "date",
		lastFilter: o.lastFilter ? normalizeFilter(o.lastFilter) : null,
		savedViews: Array.isArray(o.savedViews)
			? o.savedViews
					.filter((v): v is { name: string; filter: unknown; view?: unknown; sort?: unknown; sortReverse?: unknown } => !!v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string")
					.map((v) => {
						const out: SavedView = { name: v.name.trim(), filter: normalizeFilter(v.filter) };
						if (v.view === "list" || v.view === "map" || v.view === "cross" || v.view === "board") out.view = v.view;
						if (SORT_KEYS.includes(v.sort as SortKey)) out.sort = v.sort as SortKey;
						if (v.sortReverse === true) out.sortReverse = true;
						return out;
					})
					.filter((v) => v.name)
					.slice(0, 50)
			: [],
		recentFilters: Array.isArray(o.recentFilters)
			? o.recentFilters
					.map((f) => normalizeFilter(f))
					.filter((f) => !isEmptyFilter(f))
					.slice(0, 5)
			: [],
		ui,
	};
}

/**
 * 폴더 · 노트의 이름이 바뀌거나 옮겨졌을 때 — 설정에 적힌 경로(PKM 폴더 · 빼고 볼 폴더 · 분류 템플릿)를 따라 바꾼다.
 * 안 바꾸면 PKM 폴더 · 빼고 볼 폴더의 보호가 옛 경로에 묶여, 값 노트가 보통 노트처럼 고쳐지고 옮겨질 수 있다.
 * 바뀐 것이 있으면 true.
 */
export function renameInSettings(s: HubSettings, oldPath: string, newPath: string, isFolder: boolean): boolean {
	const from = nfc(oldPath);
	const to = nfc(newPath);
	if (!from || from === to) return false;
	const moved = (p: string): string => (p === from ? to : isUnder(p, from) ? to + p.slice(from.length) : p);
	let changed = false;
	if (isFolder) {
		const pkm = s.pkmFolder ? moved(s.pkmFolder) : "";
		if (pkm !== s.pkmFolder) {
			s.pkmFolder = pkm;
			changed = true;
		}
		const exclude = s.excludeFolders.map(moved);
		if (exclude.some((p, i) => p !== s.excludeFolders[i])) {
			s.excludeFolders = Array.from(new Set(exclude));
			changed = true;
		}
	}
	// 노트 경로(분류 템플릿 · 속성값 대시보드)는 .md를 빼고 적었을 수도 있다
	for (const key of ["classifyTemplate", "dashboardNote"] as const) {
		const path = s[key];
		if (!path) continue;
		const full = path.toLowerCase().endsWith(".md") ? path : `${path}.md`;
		const next = moved(full);
		if (next !== full) {
			s[key] = next;
			changed = true;
		}
	}
	return changed;
}
