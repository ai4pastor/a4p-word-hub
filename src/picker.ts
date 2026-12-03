import { App, FuzzyMatch, FuzzySuggestModal } from "obsidian";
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
