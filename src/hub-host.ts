import { App, ItemView, Modal, WorkspaceLeaf } from "obsidian";
import { HubUI } from "./hub-ui";
import type WordHubPlugin from "./main";

/** 같은 화면(HubUI)을 담는 두 틀 — 작업 공간 탭과 큰 창. */

export const HUB_VIEW = "a4p-word-hub";

export class HubView extends ItemView {
	private ui: HubUI | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: WordHubPlugin,
	) {
		super(leaf);
		this.navigation = false;
	}

	getViewType(): string {
		return HUB_VIEW;
	}

	getDisplayText(): string {
		return "WORD 허브";
	}

	getIcon(): string {
		return "network";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("a4p-hub-view");
		this.ui = this.addChild(new HubUI(this.plugin, { kind: "tab", close: () => this.leaf.detach() }, this.contentEl));
	}

	async onClose(): Promise<void> {
		if (this.ui) this.removeChild(this.ui);
		this.ui = null;
	}

	reload(): void {
		this.ui?.reload();
	}

	focusInput(): void {
		this.ui?.focusInput();
	}
}

export class HubModal extends Modal {
	private ui: HubUI | null = null;

	constructor(
		app: App,
		private plugin: WordHubPlugin,
		private onClosed: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("a4p-hub-modal");
		this.titleEl.setText("WORD 허브");
		this.contentEl.empty();
		this.ui = new HubUI(this.plugin, { kind: "modal", close: () => this.close() }, this.contentEl);
		this.ui.load();
		// 옵시디언이 창을 연 직후 포커스를 창 자체로 옮기므로 다음 틱에 찾기 칸으로 가져온다
		window.setTimeout(() => this.ui?.focusInput(), 0);
	}

	onClose(): void {
		this.ui?.unload();
		this.ui = null;
		this.contentEl.empty();
		this.onClosed();
	}

	/**
	 * Esc — 미리보기 한 단계 뒤로 → 찾는 글자 지우기 → 창 닫기.
	 * 옵시디언 모달은 생성자에서 Esc를 이 메서드에 먼저 묶어 두므로, scope에 Esc를 더 등록하는 대신 이것을 바꾼다.
	 */
	onEscapeKey(evt?: KeyboardEvent): void {
		// 화면의 키 처리가 먼저 물러났으면(같은 키 입력) 창은 닫지 않는다
		if (this.ui?.handleEscape(evt)) {
			evt?.preventDefault();
			return;
		}
		if (evt?.defaultPrevented) return;
		evt?.preventDefault();
		this.close();
	}

	/** 마우스 뒤로가기 단추 — Esc와 같다 */
	onHistoryBack(): void {
		if (this.ui?.handleEscape()) return;
		this.close();
	}
}
