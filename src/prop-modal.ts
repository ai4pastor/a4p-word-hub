import { AbstractInputSuggest, App, Modal } from "obsidian";
import { EditOp, PropMode, PropValue } from "./edit";

/**
 * 아무 속성이나 고른 노트에 넣고 빼는 창 — WORD 축과 태그 말고 author · source 같은 속성을 한 번에.
 * 여기서는 무엇을 할지만 정하고, 바뀔 내용 미리보기 → 적용 → 되돌리기는 허브의 다른 고치기와 같은 길을 탄다.
 */

export type PropKind = "text" | "list" | "number" | "checkbox" | "date";

export interface KnownProp {
	name: string;
	kind: PropKind;
	/** 고른 노트 가운데 이 속성이 있는 노트 수 */
	count: number;
}

export interface PropModalOptions {
	/** 고른 노트 수 */
	total: number;
	/** 이름 자동완성에 쓸 속성(볼트에서 쓰는 것) */
	known: KnownProp[];
	/** 고른 노트들이 가진 속성(빼기 목록) */
	present: KnownProp[];
	/** 이 창에서 다루지 않는 속성 이름 → 까닭 */
	reserved: Map<string, string>;
	onSubmit: (ops: EditOp[], label: string) => void;
}

const KIND_LABEL: Record<PropKind, string> = { text: "글", list: "목록", number: "숫자", checkbox: "체크", date: "날짜" };

class NameSuggest extends AbstractInputSuggest<KnownProp> {
	constructor(
		app: App,
		private inputEl: HTMLInputElement,
		private items: KnownProp[],
		private onPick: (prop: KnownProp) => void,
	) {
		super(app, inputEl);
		inputEl.addEventListener("focus", () => inputEl.dispatchEvent(new Event("input")));
	}

	getSuggestions(query: string): KnownProp[] {
		const q = query.trim().toLowerCase();
		return (q ? this.items.filter((p) => p.name.toLowerCase().includes(q)) : this.items).slice(0, 100);
	}

	renderSuggestion(prop: KnownProp, el: HTMLElement): void {
		el.addClass("a4p-hub-pick");
		el.createSpan({ text: prop.name });
		el.createSpan({ cls: "a4p-hub-pick-hint", text: KIND_LABEL[prop.kind] });
	}

	selectSuggestion(prop: KnownProp): void {
		this.inputEl.value = prop.name;
		this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		this.close();
		this.onPick(prop);
	}
}

interface Row {
	el: HTMLElement;
	name: HTMLInputElement;
	kind: HTMLSelectElement;
	valueHost: HTMLElement;
	value: HTMLInputElement;
}

export class PropModal extends Modal {
	private tab: "set" | "remove" = "set";
	private mode: PropMode = "skip";
	private rows: Row[] = [];
	private removing = new Set<string>();
	private bodyEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private goBtn!: HTMLButtonElement;
	private done = false;

	constructor(
		app: App,
		private opts: PropModalOptions,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, opts } = this;
		this.modalEl.addClass("a4p-hub-bulk", "a4p-hub-propmodal");
		this.titleEl.setText(`속성 고치기 — 노트 ${opts.total.toLocaleString()}개`);

		const seg = contentEl.createDiv({ cls: "a4p-hub-seg a4p-hub-pm-seg" });
		const tabBtn = (id: "set" | "remove", text: string) => {
			const b = seg.createEl("button", { cls: "a4p-hub-segbtn", text });
			b.dataset.tab = id;
			b.addEventListener("click", () => {
				this.tab = id;
				this.render();
			});
		};
		tabBtn("set", "속성 넣기");
		tabBtn("remove", "속성 빼기");

		this.bodyEl = contentEl.createDiv({ cls: "a4p-hub-pm-body" });
		this.statusEl = contentEl.createDiv({ cls: "a4p-hub-name-status" });
		contentEl.createDiv({
			cls: "a4p-hub-bulk-note",
			text: "World · Outcome · Route · D · 태그는 여기서 다루지 않습니다(값 더하기 · 빼기로). 다음 화면에서 노트별로 바뀔 내용을 먼저 보여 줍니다.",
		});
		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		foot.createEl("button", { text: "닫기" }).addEventListener("click", () => this.close());
		this.goBtn = foot.createEl("button", { cls: "mod-cta", text: "바뀔 내용 미리보기" });
		this.goBtn.addEventListener("click", () => this.submit());
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private render(): void {
		this.contentEl.querySelectorAll<HTMLElement>(".a4p-hub-pm-seg .a4p-hub-segbtn").forEach((b) => b.toggleClass("is-on", b.dataset.tab === this.tab));
		this.statusEl.setText("");
		this.bodyEl.empty();
		this.rows = [];
		if (this.tab === "set") this.renderSet();
		else this.renderRemove();
	}

	// ── 넣기 ──────────────────────────────────────────────

	private renderSet(): void {
		const el = this.bodyEl;
		const modeLine = el.createDiv({ cls: "a4p-hub-pm-mode" });
		modeLine.createSpan({ text: "이미 값이 있는 노트는" });
		const select = modeLine.createEl("select", { cls: "dropdown" });
		const modes: [PropMode, string][] = [
			["skip", "건너뛰기 (빈 칸에만 넣음)"],
			["overwrite", "덮어쓰기"],
			["append", "덧붙이기 (글 · 목록만)"],
		];
		for (const [value, text] of modes) select.createEl("option", { value, text });
		select.value = this.mode;
		select.addEventListener("change", () => (this.mode = select.value as PropMode));

		const rowsEl = el.createDiv({ cls: "a4p-hub-pm-rows" });
		const addRow = (focus: boolean) => {
			const rowEl = rowsEl.createDiv({ cls: "a4p-hub-pm-row" });
			const name = rowEl.createEl("input", { type: "text", cls: "a4p-hub-pm-name" });
			name.placeholder = "속성 이름";
			name.spellcheck = false;
			const kind = rowEl.createEl("select", { cls: "dropdown a4p-hub-pm-kind" });
			for (const k of Object.keys(KIND_LABEL) as PropKind[]) kind.createEl("option", { value: k, text: KIND_LABEL[k] });
			const valueHost = rowEl.createDiv({ cls: "a4p-hub-pm-value" });
			const row: Row = { el: rowEl, name, kind, valueHost, value: valueHost.createEl("input") };
			const setKind = (k: PropKind) => {
				kind.value = k;
				this.renderValue(row);
			};
			kind.addEventListener("change", () => this.renderValue(row));
			new NameSuggest(this.app, name, this.opts.known, (prop) => setKind(prop.kind));
			const x = rowEl.createSpan({ cls: "a4p-hub-chip-x", text: "×" });
			x.title = "이 줄 빼기";
			x.addEventListener("click", () => {
				if (this.rows.length <= 1) {
					name.value = "";
					row.value.value = "";
					return;
				}
				this.rows = this.rows.filter((r) => r !== row);
				rowEl.remove();
			});
			this.rows.push(row);
			this.renderValue(row);
			if (focus) window.setTimeout(() => name.focus(), 0);
		};
		addRow(true);
		const more = el.createSpan({ cls: "a4p-hub-clear", text: "+ 속성 줄 더하기" });
		more.addEventListener("click", () => addRow(true));
	}

	private renderValue(row: Row): void {
		const kind = row.kind.value as PropKind;
		const prev = row.value.type === "checkbox" ? "" : row.value.value;
		row.valueHost.empty();
		const input = row.valueHost.createEl("input");
		if (kind === "checkbox") {
			input.type = "checkbox";
			row.valueHost.createSpan({ cls: "a4p-hub-bulk-note", text: " 켬으로 넣기" });
			input.checked = true;
		} else {
			input.type = kind === "number" ? "number" : kind === "date" ? "date" : "text";
			input.placeholder = kind === "list" ? "쉼표로 나눠 여러 개" : "값";
			input.spellcheck = false;
			if (kind === "text" || kind === "list") input.value = prev;
		}
		row.value = input;
	}

	private readRows(): { ops: EditOp[]; names: string[] } | string {
		const ops: EditOp[] = [];
		const names: string[] = [];
		for (const row of this.rows) {
			const key = row.name.value.trim().normalize("NFC");
			if (!key) continue;
			if (/[:\n#]/.test(key)) return `속성 이름 「${key}」에는 쌍점(:) · # · 줄바꿈을 쓸 수 없습니다.`;
			const why = this.opts.reserved.get(key.toLowerCase());
			if (why) return `「${key}」는 여기서 고치지 않습니다 — ${why}`;
			if (names.includes(key)) return `「${key}」를 두 번 적었습니다.`;
			const kind = row.kind.value as PropKind;
			let value: PropValue;
			if (kind === "checkbox") value = row.value.checked;
			else if (kind === "number") {
				if (row.value.value.trim() === "" || !isFinite(Number(row.value.value))) return `「${key}」에 넣을 숫자를 적어 주세요.`;
				value = Number(row.value.value);
			} else if (kind === "list") {
				value = row.value.value.split(",").map((x) => x.trim()).filter(Boolean);
				if (value.length === 0) return `「${key}」에 넣을 값을 적어 주세요(쉼표로 나눠 여러 개).`;
			} else {
				value = row.value.value.trim();
				if (!value) return `「${key}」에 넣을 ${kind === "date" ? "날짜를 골라" : "값을 적어"} 주세요.`;
			}
			names.push(key);
			ops.push({ kind: "propSet", key, value, mode: this.mode });
		}
		if (ops.length === 0) return "넣을 속성의 이름을 적어 주세요.";
		return { ops, names };
	}

	// ── 빼기 ──────────────────────────────────────────────

	private renderRemove(): void {
		const el = this.bodyEl;
		const present = this.opts.present;
		if (present.length === 0) {
			el.createDiv({ cls: "a4p-hub-empty", text: "고른 노트에 뺄 수 있는 속성이 없습니다." });
			return;
		}
		el.createDiv({ cls: "a4p-hub-pm-mode", text: "고른 노트들이 가진 속성입니다. 표시한 속성은 줄째로 빠집니다(적용 뒤 「되돌리기」로 돌릴 수 있습니다)." });
		const list = el.createDiv({ cls: "a4p-hub-mp-list" });
		for (const prop of present) {
			const row = list.createEl("label", { cls: "a4p-hub-mp-row a4p-hub-pm-check" });
			const cb = row.createEl("input", { type: "checkbox" });
			cb.checked = this.removing.has(prop.name);
			cb.addEventListener("change", () => {
				if (cb.checked) this.removing.add(prop.name);
				else this.removing.delete(prop.name);
			});
			row.createSpan({ cls: "a4p-hub-mp-label", text: prop.name });
			row.createSpan({ cls: "a4p-hub-pick-hint", text: `노트 ${prop.count.toLocaleString()}개` });
		}
	}

	private submit(): void {
		if (this.done) return;
		let ops: EditOp[];
		let label: string;
		if (this.tab === "set") {
			const read = this.readRows();
			if (typeof read === "string") {
				this.statusEl.setText(read);
				return;
			}
			ops = read.ops;
			const how = this.mode === "overwrite" ? "덮어쓰기" : this.mode === "append" ? "덧붙이기" : "빈 칸에만";
			label = `속성 넣기(${how}) — ${read.names.join(" · ")}`;
		} else {
			const names = this.opts.present.map((p) => p.name).filter((n) => this.removing.has(n));
			if (names.length === 0) {
				this.statusEl.setText("뺄 속성에 표시해 주세요.");
				return;
			}
			ops = names.map((key) => ({ kind: "propRemove", key }) as EditOp);
			label = `속성 빼기 — ${names.join(" · ")}`;
		}
		this.done = true;
		this.close();
		this.opts.onSubmit(ops, label);
	}
}
