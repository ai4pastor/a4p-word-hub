import { App, Modal } from "obsidian";

/** 이름 하나를 묻는 창 — 값 이름 바꾸기 · 새 값 만들기 · 보기 저장에 쓴다. */

export interface NameModalOptions {
	title: string;
	/** 입력 칸 위 설명 줄들 */
	lines?: string[];
	initial: string;
	placeholder?: string;
	cta: string;
	/** 문제가 있으면 안내 글자, 괜찮으면 null */
	validate(name: string): string | null;
	onSubmit(name: string): void | Promise<void>;
}

export class NameModal extends Modal {
	private done = false;

	constructor(
		app: App,
		private opts: NameModalOptions,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, opts } = this;
		this.modalEl.addClass("a4p-hub-name");
		this.titleEl.setText(opts.title);
		for (const line of opts.lines ?? []) contentEl.createEl("p", { cls: "a4p-hub-name-line", text: line });

		const input = contentEl.createEl("input", { type: "text", cls: "a4p-hub-name-input" });
		input.value = opts.initial;
		input.placeholder = opts.placeholder ?? "";
		input.spellcheck = false;
		const status = contentEl.createDiv({ cls: "a4p-hub-name-status" });
		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		const cancel = foot.createEl("button", { text: "닫기" });
		const ok = foot.createEl("button", { cls: "mod-cta", text: opts.cta });

		const check = (): string | null => {
			const problem = opts.validate(input.value.trim().normalize("NFC"));
			status.setText(problem ?? "");
			ok.disabled = !!problem;
			return problem;
		};
		const submit = () => {
			if (this.done || check()) return;
			this.done = true;
			const name = input.value.trim().normalize("NFC");
			this.close();
			void opts.onSubmit(name);
		};
		input.addEventListener("input", () => check());
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				submit();
			}
		});
		cancel.addEventListener("click", () => this.close());
		ok.addEventListener("click", submit);
		check();
		// 처음에는 안내를 비워 둔다 — 아직 아무것도 안 쳤는데 꾸짖지 않게
		status.setText("");
		window.setTimeout(() => {
			input.focus();
			input.setSelectionRange(input.value.length, input.value.length);
		}, 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** 파일 이름으로 쓸 수 없거나 링크를 깨뜨리는 글자 */
export function badNameChar(name: string): string | null {
	const m = name.match(/[\\/:#^|[\]<>"?*]/);
	return m ? m[0] : null;
}
