import { App, Modal } from "obsidian";
import { Grouped } from "./pick-groups";
import { renderHeads } from "./picker";
import { displayValue } from "./text";

/**
 * 여러 개를 한 번에 고르는 창 — 값 여러 개를 골라 한 번의 미리보기로 넘긴다.
 * 글자를 쳐서 좁히고, 누르거나 Enter로 고르고, 고른 것은 위에 칩으로 모인다.
 */

/** section · sub = 목록의 묶음 머리글(축 · World 대분류) · kind = 칩 색을 정하는 꼬리표(W · O · R · D · tag) */
export interface MultiItem extends Grouped {
	/** 고르면 돌려줄 값 */
	key: string;
	label: string;
	/** 오른쪽에 흐리게 보일 글자(노트 수) */
	hint?: string;
}

export interface MultiPickOptions {
	title: string;
	placeholder: string;
	items: MultiItem[];
	/** 고른 개수 → 단추 글자 */
	cta: (count: number) => string;
	onSubmit: (keys: string[]) => void;
	/** 목록에 없는 글자로 새 항목을 만들 수 있을 때(새 태그) — 만들 수 없으면 null */
	create?: (query: string) => MultiItem | null;
	emptyText?: string;
}

const SHOW_MAX = 500;

export class MultiPickModal extends Modal {
	private picked = new Map<string, MultiItem>();
	private shown: MultiItem[] = [];
	private cursor = 0;
	private inputEl!: HTMLInputElement;
	private chosenEl!: HTMLElement;
	private listEl!: HTMLElement;
	private goBtn!: HTMLButtonElement;
	private done = false;

	constructor(
		app: App,
		private opts: MultiPickOptions,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, opts } = this;
		this.modalEl.addClass("a4p-hub-bulk", "a4p-hub-multi");
		this.titleEl.setText(opts.title);

		this.inputEl = contentEl.createEl("input", { type: "text", cls: "a4p-hub-mp-input" });
		this.inputEl.placeholder = opts.placeholder;
		this.inputEl.spellcheck = false;
		this.chosenEl = contentEl.createDiv({ cls: "a4p-hub-chips a4p-hub-mp-chosen" });
		this.listEl = contentEl.createDiv({ cls: "a4p-hub-mp-list" });
		contentEl.createDiv({ cls: "a4p-hub-bulk-note", text: "↑↓ 이동 · Enter 고르기/풀기 · ⌘/Ctrl+Enter 다음으로" });

		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		foot.createEl("button", { text: "닫기" }).addEventListener("click", () => this.close());
		this.goBtn = foot.createEl("button", { cls: "mod-cta" });
		this.goBtn.addEventListener("click", () => this.submit());

		this.inputEl.addEventListener("input", () => {
			this.cursor = 0;
			this.renderList();
		});
		this.inputEl.addEventListener("keydown", (e) => this.onKey(e));
		this.renderChosen();
		this.renderList();
		window.setTimeout(() => this.inputEl.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private onKey(e: KeyboardEvent): void {
		if (e.isComposing) return;
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			const n = this.shown.length;
			if (n === 0) return;
			this.cursor = (this.cursor + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
			this.syncCursor(true);
		} else if (e.key === "Enter") {
			e.preventDefault();
			if (e.metaKey || e.ctrlKey) {
				this.submit();
				return;
			}
			const item = this.shown[this.cursor];
			if (!item) return;
			this.toggle(item);
			// 다음 것을 바로 찾을 수 있게 친 글자를 비운다
			if (this.inputEl.value) {
				this.inputEl.value = "";
				this.cursor = 0;
				this.renderList();
			}
		} else if (e.key === "Backspace" && !this.inputEl.value && this.picked.size > 0) {
			const last = Array.from(this.picked.keys()).pop();
			if (last) {
				this.picked.delete(last);
				this.renderChosen();
				this.renderList();
			}
		}
	}

	private toggle(item: MultiItem): void {
		if (this.picked.has(item.key)) this.picked.delete(item.key);
		else this.picked.set(item.key, item);
		this.renderChosen();
		this.syncRows();
	}

	private matches(): MultiItem[] {
		const q = this.inputEl.value.trim().toLowerCase().normalize("NFC");
		const items = this.opts.items;
		const hit = q ? items.filter((it) => it.label.toLowerCase().includes(q) || displayValue(it.label).toLowerCase().includes(q)) : items.slice();
		const made = q ? (this.opts.create?.(this.inputEl.value) ?? null) : null;
		if (made && !items.some((it) => it.key === made.key)) hit.push(made);
		return hit.slice(0, SHOW_MAX);
	}

	private renderList(): void {
		const el = this.listEl;
		el.empty();
		this.shown = this.matches();
		if (this.shown.length === 0) {
			el.createDiv({ cls: "a4p-hub-empty", text: this.opts.emptyText ?? "맞는 값이 없습니다" });
			return;
		}
		this.cursor = Math.min(this.cursor, this.shown.length - 1);
		this.shown.forEach((item, i) => {
			// 축 · 대분류가 바뀌는 자리에 머리글 — 글자를 쳐서 좁혀도 묶음 차례는 그대로다
			renderHeads(el, i > 0 ? this.shown[i - 1] : undefined, item);
			const row = el.createDiv({ cls: "a4p-hub-mp-row" });
			row.toggleClass("is-indent", !!item.sub);
			row.dataset.key = item.key;
			row.createSpan({ cls: "a4p-hub-mp-check" });
			row.createSpan({ cls: "a4p-hub-mp-label", text: displayValue(item.label) });
			if (item.hint) row.createSpan({ cls: "a4p-hub-pick-hint", text: item.hint });
			row.addEventListener("click", () => {
				this.cursor = i;
				this.toggle(item);
				this.syncCursor(false);
				this.inputEl.focus();
			});
		});
		this.syncRows();
		this.syncCursor(false);
	}

	private syncRows(): void {
		this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-mp-row").forEach((row) => {
			row.toggleClass("is-picked", this.picked.has(row.dataset.key ?? ""));
		});
	}

	private syncCursor(scroll: boolean): void {
		const rows = this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-mp-row");
		rows.forEach((row, i) => row.toggleClass("is-cursor", i === this.cursor));
		if (scroll) rows[this.cursor]?.scrollIntoView({ block: "nearest" });
	}

	private renderChosen(): void {
		const el = this.chosenEl;
		el.empty();
		if (this.picked.size === 0) el.createSpan({ cls: "a4p-hub-hint", text: "고른 것이 여기에 모입니다" });
		for (const item of this.picked.values()) {
			const chip = el.createSpan({ cls: `a4p-hub-chip ${item.kind ? `is-${item.kind}` : ""}`.trim() });
			chip.createSpan({ cls: "a4p-hub-chip-label", text: displayValue(item.label) });
			const x = chip.createSpan({ cls: "a4p-hub-chip-x", text: "×" });
			x.title = "고른 것에서 빼기";
			x.addEventListener("click", () => {
				this.picked.delete(item.key);
				this.renderChosen();
				this.syncRows();
				this.inputEl.focus();
			});
		}
		this.goBtn.setText(this.opts.cta(this.picked.size));
		this.goBtn.disabled = this.picked.size === 0;
	}

	private submit(): void {
		if (this.done || this.picked.size === 0) return;
		this.done = true;
		const keys = Array.from(this.picked.keys());
		this.close();
		this.opts.onSubmit(keys);
	}
}
