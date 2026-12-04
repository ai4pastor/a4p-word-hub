import { cleanTags, EditOp, rawKey } from "./edit";
import { nfc } from "./text";
import { AXES, AxisId, PropertyNames } from "./types";
import { Frontmatter, readRawValues, readTags } from "./values";

/**
 * 분류 템플릿의 제안 다루기 — 옵시디언에 기대지 않는다(노드에서 시험).
 *
 * 템플릿이 노트에 쓰려던 머리말(before → after)에서 축별 제안을 읽고,
 * 지금 노트의 값 · 고른 선택에 따라 실제로 고칠 내용(EditOp)을 만든다.
 */

export type ClassKey = AxisId | "tags";
export const CLASS_KEYS: ClassKey[] = ["W", "O", "R", "D", "tags"];

export interface Proposal {
	/** 축별로 템플릿이 적으려던 값 이름(링크면 대상 이름, 아니면 글자 그대로) */
	values: Record<AxisId, string[]>;
	tags: string[];
	/** 템플릿이 실제로 바꾸려던 칸 */
	touched: ClassKey[];
	/** 템플릿이 바꾸려던 그 밖의 속성 이름 — 허브는 쓰지 않는다 */
	otherKeys: string[];
}

function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** 템플릿을 돌리기 전 · 후의 머리말에서 제안을 읽는다 */
export function readProposal(before: Frontmatter, after: Frontmatter, props: PropertyNames): Proposal {
	const values = { W: [], O: [], R: [], D: [] } as Record<AxisId, string[]>;
	const touched: ClassKey[] = [];
	const mine = new Set<string>();
	for (const axis of AXES) {
		const key = props[axis];
		if (!key) continue;
		mine.add(key);
		const names: string[] = [];
		for (const raw of readRawValues(after, key)) {
			const name = rawKey(raw);
			if (name && !names.includes(name)) names.push(name);
		}
		values[axis] = names;
		if (key in after !== key in before || !same(before[key], after[key])) touched.push(axis);
	}
	const tagsKey = props.tags;
	let tags: string[] = [];
	if (tagsKey) {
		mine.add(tagsKey);
		tags = cleanTags(readTags(after, tagsKey));
		if (tagsKey in after !== tagsKey in before || !same(before[tagsKey], after[tagsKey])) touched.push("tags");
	}
	const otherKeys: string[] = [];
	for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
		if (mine.has(key)) continue;
		if (key in after !== key in before || !same(before[key], after[key])) otherKeys.push(key);
	}
	return { values, tags, touched, otherKeys };
}

/** 기준 노트의 값을 그대로 제안으로 — 값이 있는 칸만 손댄 것으로 친다(값 입히기) */
export function proposalFromValues(values: Record<AxisId, string[]>, tags: string[]): Proposal {
	const touched: ClassKey[] = AXES.filter((axis) => values[axis].length > 0);
	if (tags.length > 0) touched.push("tags");
	return {
		values: { W: values.W.slice(), O: values.O.slice(), R: values.R.slice(), D: values.D.slice() },
		tags: tags.slice(),
		touched,
		otherKeys: [],
	};
}

export interface ClassifyOptions {
	/** 칸마다 제안을 쓸지 */
	use: Record<ClassKey, boolean>;
	/** 값이 이미 있는 칸을 어떻게 할지 — 제안으로 바꾸기 · 제안을 덧붙이기 · 그대로 두기(빈 칸만 채움) */
	existing: ExistingMode;
	/** Route에 값이 있어도 제안으로 바꾼다(끄면 비어 있을 때만 채운다) */
	overwriteRoute: boolean;
	/** 태그가 이미 있어도 제안으로 통째 바꾼다(끄면 있는 태그는 두고 덧붙인다 — 사람이 붙인 태그가 빠지지 않게) */
	replaceTags: boolean;
}

export type ExistingMode = "replace" | "append" | "keep";

export function defaultClassifyOptions(): ClassifyOptions {
	return { use: { W: true, O: true, R: true, D: true, tags: true }, existing: "replace", overwriteRoute: false, replaceTags: false };
}

/** 지금 노트의 값(색인 기록에서) */
export interface CurrentValues {
	values: Record<AxisId, string[]>;
	plain: Record<AxisId, string[]>;
	tags: string[];
}

export interface BuiltOps {
	ops: EditOp[];
	/** 목록(PKM 폴더)에 없어 뺀 값 */
	dropped: { axis: AxisId; value: string }[];
	/** 값이 이미 있어 그대로 둔 칸 */
	kept: ClassKey[];
	/** 템플릿이 손댔지만 제안이 비어 있던 칸(고르지 못함) — 건드리지 않는다 */
	empty: ClassKey[];
}

/**
 * 제안 → 고칠 내용.
 * - PKM 폴더에 없는 값은 쓰지 않는다(dropped로 알린다).
 * - 제안이 빈 칸은 건드리지 않는다 — 분류가 값을 지우는 일은 없다.
 * - Route는 따로 켜지 않는 한 비어 있을 때만 채운다(분류 템플릿은 늘 「입력」을 적는다).
 * - 태그는 따로 켜지 않는 한 있는 태그에 덧붙인다(통째로 바꾸지 않는다).
 */
export function buildClassifyOps(
	proposal: Proposal,
	current: CurrentValues,
	options: ClassifyOptions,
	resolve: (axis: AxisId, name: string) => string | null,
): BuiltOps {
	const ops: EditOp[] = [];
	const dropped: { axis: AxisId; value: string }[] = [];
	const kept: ClassKey[] = [];
	const empty: ClassKey[] = [];
	for (const axis of AXES) {
		if (!options.use[axis] || !proposal.touched.includes(axis)) continue;
		if (proposal.values[axis].length === 0) {
			empty.push(axis);
			continue;
		}
		const values: string[] = [];
		for (const name of proposal.values[axis]) {
			const found = resolve(axis, nfc(name));
			if (!found) dropped.push({ axis, value: name });
			else if (!values.includes(found)) values.push(found);
		}
		if (values.length === 0) continue;
		const has = current.values[axis].length + current.plain[axis].length > 0;
		if (has && (options.existing === "keep" || (axis === "R" && !options.overwriteRoute))) {
			kept.push(axis);
			continue;
		}
		// 덧붙이기: 있는 값은 두고 없는 값만 더한다(Route는 값이 하나뿐이라 바꾸기와 같다)
		if (has && options.existing === "append" && axis !== "R") for (const value of values) ops.push({ kind: "add", axis, value });
		else ops.push({ kind: "setAll", axis, values });
	}
	if (options.use.tags && proposal.touched.includes("tags")) {
		if (proposal.tags.length === 0) empty.push("tags");
		else if (current.tags.length > 0 && options.existing === "keep") kept.push("tags");
		// 태그는 따로 켜지 않는 한 덧붙인다 — 「바꾸기」가 사람이 붙인 태그까지 지우지 않게
		else if (current.tags.length > 0 && (options.existing === "append" || !options.replaceTags)) for (const value of proposal.tags) ops.push({ kind: "tagAdd", value });
		else ops.push({ kind: "tags", values: proposal.tags.slice() });
	}
	return { ops, dropped, kept, empty };
}

// ── 템플릿 살펴보기 ────────────────────────────────────

export interface TemplateScan {
	/** 템플릿에 적힌 바깥 주소(호스트) */
	hosts: string[];
	/** 실행 중에 사람에게 묻는 창을 띄운다 */
	prompts: boolean;
	/** 속성을 쓰는 부분(processFrontMatter)이 있다 */
	writesFrontmatter: boolean;
	/** 속성 말고 노트 · 파일을 직접 고칠 수 있는 부분이 있다 */
	otherWrites: boolean;
	/** 밖으로 요청을 보내는 코드가 있다(주소를 글자로 적지 않았어도) */
	requests: boolean;
	/** 다른 스크립트 · 템플릿을 불러 쓴다 — 그 안은 살펴보지 못한다 */
	external: boolean;
}

/**
 * 템플릿 글자만 보고 어림한다 — 실행하지 않는다.
 * 어림일 뿐 보증이 아니다: 조립한 주소 · 불러 쓰는 스크립트 안은 보지 못한다. 그래서 화면에서도 「없다」고 단정하지 않는다.
 */
export function scanTemplate(text: string): TemplateScan {
	const hosts: string[] = [];
	const re = /https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		const host = m[1].toLowerCase();
		if (!hosts.includes(host)) hosts.push(host);
	}
	return {
		hosts,
		prompts: /tp\.system\.(prompt|suggester|multi_suggester)\s*\(/.test(text),
		writesFrontmatter: /processFrontMatter\s*\(/.test(text),
		otherWrites:
			/vault\.(modify|modifyBinary|process|append|create|createFolder|copy|delete|trash|rename)\s*\(|adapter\.(write|writeBinary|append|remove|rmdir|rename|copy|mkdir|trashSystem|trashLocal)\s*\(|tp\.file\.(move|rename|create_new)\s*\(|fileManager\.(renameFile|trashFile)\s*\(/.test(
				text,
			),
		requests: /\b(requestUrl|request|fetch)\s*\(|XMLHttpRequest|WebSocket|tp\.web\./.test(text),
		external: /tp\.user\.|tp\.file\.include\s*\(|\brequire\s*\(/.test(text),
	};
}
