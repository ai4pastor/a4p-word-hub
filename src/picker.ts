import { App, FuzzyMatch, FuzzySuggestModal, SuggestModal } from "obsidian";
import { tagName } from "./edit";
import { displayValue } from "./text";

/** 목록 안에서만 고르는 창 — 값 · 태그 찾기에 쓴다. 목록에 없는 것은 만들 수 없다. */

export interface PickItem {
	/** 고르면 돌려줄 값 */
	value: string;
	/** 목록에 보일 글자 */
	label: string;
	/** 오른쪽에 흐리게 보일 글자(묶음 · 노트 수) */
	hint?: string;
}

export class ListPicker extends FuzzySuggestModal<PickItem> {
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
		this.limit = 200;
	}

	getItems(): PickItem[] {
		return this.items;
	}

	getItemText(item: PickItem): string {
		return item.label;
	}

	renderSuggestion(match: FuzzyMatch<PickItem>, el: HTMLElement): void {
		el.addClass("a4p-hub-pick");
		el.createSpan({ text: displayValue(match.item.label) });
		if (match.item.hint) el.createSpan({ text: match.item.hint, cls: "a4p-hub-pick-hint" });
	}

	onChooseItem(item: PickItem): void {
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
		el.addClass("a4p-hub-pick");
		el.createSpan({ text: item.label });
		if (item.hint) el.createSpan({ text: item.hint, cls: "a4p-hub-pick-hint" });
	}

	onChooseSuggestion(item: PickItem): void {
		this.onPick(item.value);
	}
}
