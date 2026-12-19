import { App, prepareFuzzySearch, SuggestModal } from "obsidian";
import { tagName } from "./edit";
import { Grouped, headsFor } from "./pick-groups";
import { displayValue } from "./text";

/** 목록 안에서만 고르는 창 — 값 · 태그 찾기에 쓴다. 목록에 없는 것은 만들 수 없다. */

export interface PickItem extends Grouped {
	/** 고르면 돌려줄 값 */
	value: string;
	/** 목록에 보일 글자 */
	label: string;
	/** 오른쪽에 흐리게 보일 글자(노트 수) */
	hint?: string;
}

/** 묶음 머리글을 그린다 — 큰 묶음(축) · 작은 묶음(World 대분류). 머리글을 눌러도 아무것도 고르지 않는다 */
export function renderHeads(into: HTMLElement, prev: Grouped | undefined, cur: Grouped): boolean {
	const heads = headsFor(prev, cur);
	const stop = (el: HTMLElement) => {
		el.addEventListener("click", (e) => e.stopPropagation());
		el.addEventListener("mousedown", (e) => e.stopPropagation());
	};
	if (heads.section) stop(into.createDiv({ cls: `a4p-hub-pick-sec ${cur.kind ? `is-${cur.kind}` : ""}`.trim(), text: heads.section }));
	if (heads.sub) stop(into.createDiv({ cls: `a4p-hub-pick-sub ${cur.kind ? `is-${cur.kind}` : ""}`.trim(), text: heads.sub }));
	return !!(heads.section || heads.sub);
}

/**
 * 묶음(section)이 있는 목록은 글자를 쳐도 묶음 차례를 지킨다(축 → 대분류) — 맞는 것만 남길 뿐 다시 줄 세우지 않는다.
 * 묶음이 없는 목록(노트 · 즐겨찾기 · 태그)은 예전처럼 잘 맞는 순.
 */
export class ListPicker extends SuggestModal<PickItem> {
	private grouped: boolean;
	/** 지금 보이는 목록에서의 자리 — 앞 항목과 견주어 머리글을 그린다 */
	private shown: PickItem[] = [];
	private at = new Map<PickItem, number>();

	constructor(
		app: App,
		placeholder: string,
		private items: PickItem[],
		private onPick: (item: PickItem) => void,
		emptyText = "맞는 값이 없습니다",
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.setInstructions([
			{ command: "↑↓", purpose: "이동" },
			{ command: "↵", purpose: "고르기" },
			{ command: "esc", purpose: "닫기" },
		]);
		this.emptyStateText = emptyText;
		this.grouped = items.some((it) => !!it.section);
		this.limit = this.grouped ? 500 : 200;
	}

	getSuggestions(query: string): PickItem[] {
		const q = query.trim();
		let out = this.items;
		if (q) {
			const search = prepareFuzzySearch(q);
			const hits: { item: PickItem; score: number }[] = [];
			for (const item of this.items) {
				const hit = search(item.label) ?? search(displayValue(item.label));
				if (hit) hits.push({ item, score: hit.score });
			}
			if (!this.grouped) hits.sort((a, b) => b.score - a.score);
			out = hits.map((h) => h.item);
		}
		this.shown = out.slice(0, this.limit);
		this.at = new Map(this.shown.map((item, i) => [item, i]));
		return this.shown;
	}

	renderSuggestion(item: PickItem, el: HTMLElement): void {
		// 줄(suggestion-item) 안에 머리글과 값 줄을 함께 넣는다 — 가리키는 표시는 값 줄에만 든다(스타일 `a4p-hub-pickwrap`)
		el.addClass("a4p-hub-pickwrap");
		const i = this.at.get(item) ?? 0;
		renderHeads(el, i > 0 ? this.shown[i - 1] : undefined, item);
		const row = el.createDiv({ cls: "a4p-hub-pick" });
		row.toggleClass("is-indent", !!item.sub);
		row.createSpan({ text: displayValue(item.label) });
		if (item.hint) row.createSpan({ text: item.hint, cls: "a4p-hub-pick-hint" });
	}

	onChooseSuggestion(item: PickItem): void {
		this.onPick(item);
	}
}

/**
 * 태그 고르기 — 볼트에서 쓰는 태그 가운데 고르거나, 친 글자로 새 태그를 더한다.
 * 이미 있는 태그를 먼저 보여 주고(비슷한 태그가 또 생기지 않게), 새 태그는 맨 아래에 둔다.
 */
export class TagPicker extends SuggestModal<PickItem> {
	constructor(
		app: App,
		placeholder: string,
		/** 볼트의 태그(많이 쓴 순) — value는 # 없는 이름 */
		private items: PickItem[],
		/** 이 노트가 이미 가진 태그 */
		private have: Set<string>,
		private onPick: (tag: string) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.setInstructions([
			{ command: "↑↓", purpose: "이동" },
			{ command: "↵", purpose: "더하기" },
			{ command: "esc", purpose: "닫기" },
		]);
		this.emptyStateText = "태그 이름을 적어 주세요 — 글자 · 숫자 · _ · - · / 만 쓸 수 있습니다";
		this.limit = 200;
	}

	getSuggestions(query: string): PickItem[] {
		const name = tagName(query);
		const q = name.toLowerCase();
		const rest = this.items.filter((it) => !this.have.has(it.value));
		const hit = q ? rest.filter((it) => it.value.toLowerCase().includes(q)) : rest;
		// 친 글자와 똑같은 태그 › 그 글자로 시작하는 태그 › 나머지(많이 쓴 순 그대로)
		const rank = (it: PickItem) => (it.value.toLowerCase() === q ? 0 : it.value.toLowerCase().startsWith(q) ? 1 : 2);
		const out = q ? hit.slice().sort((a, b) => rank(a) - rank(b)) : hit.slice();
		if (name && !this.have.has(name) && !this.items.some((it) => it.value === name)) {
			out.push({ value: name, label: `#${name}`, hint: "새 태그로 더하기" });
		}
		return out.slice(0, this.limit);
	}

	renderSuggestion(item: PickItem, el: HTMLElement): void {
		el.addClass("a4p-hub-pickwrap");
		const row = el.createDiv({ cls: "a4p-hub-pick" });
		row.createSpan({ text: item.label });
		if (item.hint) row.createSpan({ text: item.hint, cls: "a4p-hub-pick-hint" });
	}

	onChooseSuggestion(item: PickItem): void {
		this.onPick(item.value);
	}
}
