import { App, Modal, TFile } from "obsidian";

/**
 * 고른 노트를 휴지통으로 — 무엇이 옮겨지는지 먼저 보여 주고, 단추를 눌러야 옮긴다.
 * 영구 삭제는 하지 않는다(시스템 휴지통 또는 볼트의 .trash 폴더). 허브의 「되돌리기」로는 돌릴 수 없어
 * 그 점을 창에 적는다.
 */

const SHOW_MAX = 300;

export interface TrashItem {
	file: TFile;
	/** 이 노트를 링크하는 다른 노트 수(함께 옮기는 노트는 뺀 수) */
	linkedFrom: number;
}

export class TrashModal extends Modal {
	private done = false;

	constructor(
		app: App,
		private items: TrashItem[],
		/** 옮겨질 곳을 사람 말로(예: 「시스템 휴지통」) */
		private where: string,
		private onConfirm: () => void | Promise<void>,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, items } = this;
		this.modalEl.addClass("a4p-hub-bulk", "a4p-hub-trash");
		this.titleEl.setText("노트를 휴지통으로");

		const total = items.length;
		const linked = items.filter((it) => it.linkedFrom > 0).length;
		const head = contentEl.createDiv({ cls: "a4p-hub-bulk-head" });
		head.createEl("strong", { text: `노트 ${total.toLocaleString()}개를 휴지통으로 옮깁니다` });
		head.createDiv({ text: `옮기는 곳: ${this.where}` });
		if (linked > 0) {
			head.createDiv({
				cls: "a4p-hub-trash-warn",
				text: `⚠ 이 가운데 ${linked.toLocaleString()}개는 다른 노트가 링크하고 있습니다 — 옮기면 그 링크는 끊어집니다.`,
			});
		}
		head.createDiv({
			cls: "a4p-hub-bulk-note",
			text: "노트 파일이 통째로 옮겨집니다(영구 삭제는 아닙니다). 허브의 「되돌리기」로는 돌릴 수 없고, 되살리려면 휴지통에서 꺼내야 합니다.",
		});

		const list = contentEl.createDiv({ cls: "a4p-hub-bulk-list" });
		for (const it of items.slice(0, SHOW_MAX)) {
			const row = list.createDiv({ cls: "a4p-hub-bulk-row a4p-hub-trash-row" });
			row.createDiv({ cls: "a4p-hub-bulk-name", text: it.file.basename }).title = it.file.path;
			const meta = row.createDiv({ cls: "a4p-hub-cl-msg" });
			meta.createSpan({ text: it.file.parent?.path && it.file.parent.path !== "/" ? it.file.parent.path : "볼트 맨 위" });
			if (it.linkedFrom > 0) meta.createSpan({ cls: "a4p-hub-trash-link", text: ` · 링크하는 노트 ${it.linkedFrom.toLocaleString()}개` });
		}
		if (total > SHOW_MAX) list.createDiv({ cls: "a4p-hub-bulk-more", text: `… 그 밖에 ${(total - SHOW_MAX).toLocaleString()}개` });

		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		const cancel = foot.createEl("button", { text: "닫기 (옮기지 않음)" });
		cancel.addEventListener("click", () => this.close());
		const go = foot.createEl("button", { cls: "mod-warning", text: `노트 ${total.toLocaleString()}개를 휴지통으로` });
		go.addEventListener("click", () => {
			if (this.done) return;
			this.done = true;
			this.close();
			void this.onConfirm();
		});
		// 실수로 Enter를 눌러 옮기지 않도록 「닫기」에 포커스를 둔다
		window.setTimeout(() => cancel.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
