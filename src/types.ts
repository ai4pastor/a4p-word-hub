/** WORD 네 축. 속성 이름은 설정(PropertyNames)에서 바꿀 수 있다. */
export type AxisId = "W" | "O" | "R" | "D";
export const AXES: AxisId[] = ["W", "O", "R", "D"];

export const AXIS_WORD: Record<AxisId, string> = {
	W: "World",
	O: "Outcome",
	R: "Route",
	D: "Doctrine",
};

export const AXIS_KOR: Record<AxisId, string> = {
	W: "영역",
	O: "쓰임",
	R: "단계",
	D: "주제",
};

export const AXIS_ICON: Record<AxisId, string> = {
	W: "🌍",
	O: "🎯",
	R: "🛤️",
	D: "🔖",
};

/** PKM 폴더의 값 노트 하나. value는 노트 이름 그대로(예: "📩 101 조직신학"). */
export interface ValueEntry {
	axis: AxisId;
	value: string;
	/** 앞 기호를 뗀 값(예: "101 조직신학", "설교", "입력", "구약") */
	bare: string;
	/** 묶음 이름. World는 대분류 노트 이름(예: "📖 100 신학")이나 "100", 그 밖은 "" */
	group: string;
	/** 값 노트 경로. 노트 없이 속성에서만 쓰인 값이면 null */
	path: string | null;
	/** World 대분류(📖)처럼 값이 아니라 묶음을 나타내는 노트 */
	isGroup: boolean;
	/** World 세 자리 번호(예: "201"). 없으면 null */
	code: string | null;
}

export interface Taxonomy {
	/** 축별 값(묶음 노트 제외), 보여 줄 순서대로 */
	entries: Record<AxisId, ValueEntry[]>;
	byValue: Record<AxisId, Map<string, ValueEntry>>;
	byBare: Record<AxisId, Map<string, ValueEntry>>;
	/** 축별 묶음 이름, 보여 줄 순서대로 */
	groups: Record<AxisId, string[]>;
	/** 묶음 이름 → 묶음 노트(있을 때) */
	groupEntries: Map<string, ValueEntry>;
	/** 값 이름 → 축 (묶음 노트 포함) */
	axisOf: Map<string, AxisId>;
	/** 속성값 대시보드(정본 목록)에서 읽은 값 — 대시보드를 정하지 않았으면 null */
	canon: Canon | null;
}

/** 속성값 대시보드에 적힌 값. 견줄 때는 canonKey로 다듬은 이름을 쓴다(dashboard.ts) */
export interface Canon {
	/** 축별 값 이름(다듬은 것) */
	values: Record<AxisId, Set<string>>;
	/** 축별 값의 기호를 뗀 이름(다듬은 것) — 글자로 적힌 값을 견줄 때 */
	bares: Record<AxisId, Set<string>>;
	/** 축별 값 이름(적힌 그대로, 적힌 순서) */
	names: Record<AxisId, string[]>;
	/** World 묶음 이름(다듬은 것) */
	groups: Set<string>;
	groupNames: string[];
	/**
	 * 축별 작은 묶음 — 그 축 머리글 아래의 소제목(「### 성경학」)과 그 아래 적힌 값(다듬은 이름), 적힌 순서대로.
	 * 값이 많은 D를 왼쪽 칸 · 고르기 창에서 묶어 보일 때 쓴다(World의 묶음은 📖 노트가 정한다).
	 */
	subs: Record<AxisId, { name: string; values: string[] }[]>;
	/** 네 축의 값 수(묶음 제외) */
	total: number;
}

export interface PropertyNames {
	W: string;
	O: string;
	R: string;
	D: string;
	tags: string;
}

export const DEFAULT_PROPS: PropertyNames = {
	W: "world",
	O: "outcome",
	R: "route",
	D: "doctrine",
	tags: "tags",
};

export interface AxisRule {
	min: number;
	max: number;
	/** route처럼 값이 하나뿐인 축 */
	single?: boolean;
}

/** 홈페이지 WORD 생성기와 같은 개수 기준. D는 비어 있어도 된다. */
export const DEFAULT_RULES: Record<AxisId, AxisRule> = {
	W: { min: 1, max: 2 },
	O: { min: 1, max: 2 },
	R: { min: 1, max: 1, single: true },
	D: { min: 0, max: 6 },
};

/** 값 노트 이름 앞에 붙는 기호. 홈페이지 WORD 생성기의 다섯 유형이 모두 같은 약속을 쓴다. */
export interface AxisMarkers {
	W: string[];
	/** World 대분류(묶음) */
	group: string[];
	O: string[];
	R: string[];
	D: string[];
}

export const DEFAULT_MARKERS: AxisMarkers = {
	W: ["📩"],
	group: ["📖"],
	O: ["🏷️"],
	R: ["📝"],
	D: ["🔖"],
};
