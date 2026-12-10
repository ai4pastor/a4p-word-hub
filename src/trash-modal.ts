import { App, Modal, TFile } from "obsidian";

/**
 * 고른 노트를 휴지통으로 — 무엇이 옮겨지는지 먼저 보여 주고, 단추를 눌러야 옮긴다.
 * 창 안에서 줄의 네모를 풀면 그 노트는 남긴다(다시 고르러 나가지 않아도 되게).
 * 영구 삭제는 하지 않는다(시스템 휴지통 또는 볼트의 .trash 폴더).
 */

const SHOW_MAX = 300;

export interface TrashItem {
	file: TFile;
	/** 이 노트를 링크하는 다른 노트 수(함께 옮기는 노트는 뺀 수) */
	linkedFrom: number;
}

export class TrashModal extends Modal {
	private done = false;
	/** 남기기로 한 노트(경로) */
	private kept = new Set<string>();

	constructor(
		app: App,
		private items: TrashItem[],
		/** 옮겨질 곳을 사람 말로(예: 「시스템 휴지통」) */
		private where: string,
		private onConfirm: (files: TFile[]) => void | Promise<void>,
	) {
		super(app);
	}

	private chosen(): TFile[] {
		return this.items.filter((it) => !this.kept.has(it.file.path)).map((it) => it.file);
	}

	onOpen(): void {
		const { contentEl, items } = this;
		this.modalEl.addClass("a4p-hub-bulk", "a4p-hub-trash");
		this.titleEl.setText("노트를 휴지통으로");

		const total = items.length;
		const linked = items.filter((it) => it.linkedFrom > 0);
		const head = contentEl.createDiv({ cls: "a4p-hub-bulk-head" });
		const count = head.createEl("strong");
		head.createDiv({ text: `옮기는 곳: ${this.where}` });
		if (linked.length > 0) {
			head.createDiv({
				cls: "a4p-hub-trash-warn",
				text: `⚠ 이 가운데 ${linked.length.toLocaleString()}개는 다른 노트가 링크하고 있습니다 — 옮기면 그 링크는 끊어집니다.`,
			});
		}
		head.createDiv({
			cls: "a4p-hub-bulk-note",
			text: "노트 파일이 통째로 옮겨집니다(영구 삭제는 아닙니다). 옮긴 뒤 허브 위쪽의 「되살리기」로 제자리에 되돌릴 수 있고, 옵시디언을 껐다 켠 뒤에는 휴지통에서 꺼내야 합니다.",
		});

		const tools = contentEl.createDiv({ cls: "a4p-hub-trash-tools" });
		const list = contentEl.createDiv({ cls: "a4p-hub-bulk-list" });
		const rows = new Map<string, HTMLElement>();
		for (const it of items.slice(0, SHOW_MAX)) {
			const row = list.createDiv({ cls: "a4p-hub-bulk-row a4p-hub-trash-row is-checked" });
			row.dataset.path = it.file.path;
			row.title = "누르면 이 노트는 남깁니다";
			row.createSpan({ cls: "a4p-hub-cb" });
			const text = row.createDiv({ cls: "a4p-hub-trash-text" });
			text.createDiv({ cls: "a4p-hub-bulk-name", text: it.file.basename }).title = it.file.path;
			const meta = text.createDiv({ cls: "a4p-hub-cl-msg" });
			meta.createSpan({ text: it.file.parent?.path && it.file.parent.path !== "/" ? it.file.parent.path : "볼트 맨 위" });
			if (it.linkedFrom > 0) meta.createSpan({ cls: "a4p-hub-trash-link", text: ` · 링크하는 노트 ${it.linkedFrom.toLocaleString()}개` });
			rows.set(it.file.path, row);
			row.addEventListener("click", () => {
				if (this.kept.has(it.file.path)) this.kept.delete(it.file.path);
				else this.kept.add(it.file.path);
				sync();
			});
		}
		if (total > SHOW_MAX) list.createDiv({ cls: "a4p-hub-bulk-more", text: `… 그 밖에 ${(total - SHOW_MAX).toLocaleString()}개도 함께 옮깁니다` });

		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		const cancel = foot.createEl("button", { text: "닫기 (옮기지 않음)" });
		cancel.addEventListener("click", () => this.close());
		const go = foot.createEl("button", { cls: "mod-warning" });
		go.addEventListener("click", () => {
			const files = this.chosen();
			if (this.done || files.length === 0) return;
			this.done = true;
			this.close();
			void this.onConfirm(files);
		});

		// 여러 노트일 때만 — 한꺼번에 남기기 · 다시 고르기
		const tool = (text: string, title: string, onClick: () => void): HTMLElement => {
			const el = tools.createSpan({ cls: "a4p-hub-clear", text });
			el.title = title;
			el.addEventListener("click", onClick);
			return el;
		};
		let keepLinked: HTMLElement | null = null;
		let all: HTMLElement | null = null;
		if (total > 1) {
			if (linked.length > 0 && linked.length < total) {
				keepLinked = tool(`링크된 ${linked.length.toLocaleString()}개는 남기기`, "다른 노트가 링크하는 노트는 옮기지 않고 남깁니다", () => {
					for (const it of linked) this.kept.add(it.file.path);
					sync();
				});
			}
			all = tool("모두 다시 고르기", "남기기로 한 노트를 다시 모두 옮길 노트로", () => {
				this.kept.clear();
				sync();
			});
			tools.createSpan({ cls: "a4p-hub-trash-hint", text: "줄을 누르면 그 노트는 남깁니다" });
		} else tools.hide();

		const sync = (): void => {
			const n = total - this.kept.size;
			count.setText(
				this.kept.size > 0
					? `노트 ${n.toLocaleString()}개를 휴지통으로 옮깁니다 — ${this.kept.size.toLocaleString()}개는 남깁니다`
					: `노트 ${n.toLocaleString()}개를 휴지통으로 옮깁니다`,
			);
			go.setText(`노트 ${n.toLocaleString()}개를 휴지통으로`);
			go.disabled = n === 0;
			for (const [path, row] of rows) row.toggleClass("is-checked", !this.kept.has(path));
			all?.toggleClass("is-off", this.kept.size === 0);
			keepLinked?.toggleClass("is-off", linked.every((it) => this.kept.has(it.file.path)));
		};
		sync();
		// 실수로 Enter를 눌러 옮기지 않도록 「닫기」에 포커스를 둔다
		window.setTimeout(() => cancel.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
