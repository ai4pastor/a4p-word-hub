import { App, Modal, setIcon } from "obsidian";
import type { SavedView } from "./settings-data";

/**
 * 즐겨찾기 정리 — 이름 바꾸기 · 차례 · 빼기를 단추로.
 * 즐겨찾기 칩의 우클릭 차림표 · 끌어서 차례 바꾸기와 같은 일을, 우클릭과 끌기가 없는 터치 화면에서도 할 수 있게 한다.
 */

export interface FavModalHost {
	views(): SavedView[];
	describe(view: SavedView): string;
	rename(index: number): void;
	move(index: number, delta: number): Promise<void>;
	remove(index: number): Promise<void>;
	apply(index: number): void;
}

export class FavModal extends Modal {
	constructor(
		app: App,
		private host: FavModalHost,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("a4p-hub-favmodal");
		this.titleEl.setText("즐겨찾기 정리");
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	/** 밖에서 즐겨찾기가 바뀐 뒤(이름 바꾸기 창을 닫은 뒤 등) 다시 그린다 */
	render(): void {
		const { contentEl, host } = this;
		contentEl.empty();
		const views = host.views();
		if (views.length === 0) {
			contentEl.createEl("p", { cls: "a4p-hub-name-line", text: "담아 둔 즐겨찾기가 없습니다 — 조건을 건 뒤 위쪽 줄의 「지금 조합 담기」를 누르면 담깁니다." });
		}
		const list = contentEl.createDiv({ cls: "a4p-hub-favlist" });
		views.forEach((v, i) => {
			const row = list.createDiv({ cls: "a4p-hub-favrow" });
			const main = row.createDiv({ cls: "a4p-hub-favrow-main" });
			main.createDiv({ cls: "a4p-hub-favrow-name", text: v.name });
			main.createDiv({ cls: "a4p-hub-favrow-what", text: host.describe(v) || "(조건 없음)" });
			main.title = "누르면 이 조합으로";
			main.addEventListener("click", () => {
				this.close();
				host.apply(i);
			});
			const btn = (icon: string, label: string, disabled: boolean, run: () => void | Promise<void>, warn = false) => {
				const b = row.createEl("button", { cls: `a4p-hub-favrow-btn${warn ? " is-warn" : ""}` });
				setIcon(b, icon);
				b.title = label;
				b.setAttribute("aria-label", label);
				b.disabled = disabled;
				b.addEventListener("click", () => {
					void Promise.resolve(run()).then(() => this.render());
				});
			};
			btn("arrow-up", "위로", i === 0, () => host.move(i, -1));
			btn("arrow-down", "아래로", i === views.length - 1, () => host.move(i, 1));
			btn("text-cursor-input", "이름 바꾸기", false, () => {
				this.close();
				host.rename(i);
			});
			btn("star-off", "즐겨찾기에서 빼기(노트는 그대로)", false, () => host.remove(i), true);
		});
		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		foot.createEl("button", { cls: "mod-cta", text: "닫기" }).addEventListener("click", () => this.close());
	}
}
