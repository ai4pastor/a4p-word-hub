import { App, Modal, Platform } from "obsidian";
import { HubUI } from "./hub-ui";
import type WordHubPlugin from "./main";

/** WORD 허브 화면(HubUI)을 담는 큰 창. 닫아도 화면 상태는 플러그인이 들고 있어, 다시 열면 닫기 직전 그대로다. */

/** 예전 판의 탭 종류 — 남아 있는 탭을 걷어 낼 때만 쓴다 */
export const OLD_HUB_VIEW = "a4p-word-hub";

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
		// 옵시디언이 창을 연 직후 포커스를 창 자체로 옮기므로 다음 틱에 찾기 칸으로 가져온다.
		// 터치 화면에서는 가져오지 않는다 — 열 때마다 화면 자판이 올라와 목록의 절반을 가린다
		if (!Platform.isMobile) window.setTimeout(() => this.ui?.focusInput(), 0);
	}

	private forced = false;

	/**
	 * 닫기(✕ · 창 밖 누르기 · Esc의 마지막 단계) — 고치던 본문이 저장되지 않았으면 먼저 묻는다.
	 * 저장하거나 버리기를 고르면 그때 닫는다.
	 */
	close(): void {
		if (!this.forced && this.ui?.holdClose(() => this.forceClose())) return;
		super.close();
	}

	/** 묻지 않고 닫는다 — 플러그인이 꺼질 때 */
	forceClose(): void {
		this.forced = true;
		this.close();
	}

	onClose(): void {
		// 닫기 직전 모습(미리보기 · 스크롤 · 고른 줄)을 적어 둔다 — 잘못 닫아도 다시 열면 그대로
		this.ui?.remember();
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
