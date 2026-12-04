import { App, Modal } from "obsidian";
import { describeChange } from "./edit";
import { PropertyNames } from "./types";
import { Plan } from "./writer";

/** 여러 노트를 고치기 전 — 무엇이 바뀌는지 먼저 보여 주고, 「적용」을 눌러야 쓴다. */

const SHOW_MAX = 300;

export class BulkModal extends Modal {
	private done = false;

	constructor(
		app: App,
		private plan: Plan,
		private props: PropertyNames,
		private onApply: () => void | Promise<void>,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, plan } = this;
		this.modalEl.addClass("a4p-hub-bulk");
		this.titleEl.setText("바뀔 내용 미리보기");

		const total = plan.notes.length;
		const head = contentEl.createDiv({ cls: "a4p-hub-bulk-head" });
		head.createEl("strong", { text: plan.label });
		const summary = total > 0 ? `노트 ${total.toLocaleString()}개가 바뀝니다` : "바뀔 노트가 없습니다";
		head.createDiv({ text: plan.unchanged > 0 ? `${summary} · 이미 맞아서 그대로인 노트 ${plan.unchanged.toLocaleString()}개` : summary });
		head.createDiv({ cls: "a4p-hub-bulk-note", text: "속성(머리말)만 고칩니다. 본문은 그대로이고, 적용한 뒤 「되돌리기」로 돌릴 수 있습니다." });

		if (total > 0) {
			const list = contentEl.createDiv({ cls: "a4p-hub-bulk-list" });
			for (const note of plan.notes.slice(0, SHOW_MAX)) {
				const row = list.createDiv({ cls: "a4p-hub-bulk-row" });
				row.createDiv({ cls: "a4p-hub-bulk-name", text: note.file.basename }).title = note.file.path;
				for (const c of note.changes) {
					const line = row.createDiv({ cls: "a4p-hub-bulk-change" });
					line.createSpan({ cls: "a4p-hub-bulk-key", text: c.key });
					line.createSpan({ cls: "a4p-hub-bulk-before", text: describeChange(c.key, c.before, this.props) });
					line.createSpan({ cls: "a4p-hub-bulk-arrow", text: "→" });
					line.createSpan({ cls: "a4p-hub-bulk-after", text: describeChange(c.key, c.after, this.props) });
				}
			}
			if (total > SHOW_MAX) list.createDiv({ cls: "a4p-hub-bulk-more", text: `… 그 밖에 ${(total - SHOW_MAX).toLocaleString()}개 (같은 방식으로 바뀝니다)` });
		}

		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		const cancel = foot.createEl("button", { text: total > 0 ? "닫기 (쓰지 않음)" : "닫기" });
		cancel.addEventListener("click", () => this.close());
		if (total > 0) {
			const apply = foot.createEl("button", { cls: "mod-cta", text: `노트 ${total.toLocaleString()}개에 적용` });
			apply.addEventListener("click", () => {
				if (this.done) return;
				this.done = true;
				this.close();
				void this.onApply();
			});
			window.setTimeout(() => apply.focus(), 0);
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
