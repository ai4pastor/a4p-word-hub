import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { HUB_VIEW, HubModal, HubView } from "./hub-host";
import { HubActions } from "./hub-actions";
import type { HubHost, HubSession, HubUI } from "./hub-ui";
import { cloneFilter, emptyFilter } from "./query";
import { HubSettingTab } from "./settings";
import { HubSettings, normalizeSettings } from "./settings-data";
import { HubStore } from "./store";
import { HubWriter } from "./writer";

/**
 * A4P WORD 허브 — PKM 폴더의 WORD 값을 중심으로 볼트의 노트를 조합해 찾는다.
 *
 * 켤 때 비용 0: onload는 등록만 한다. 색인은 창을 처음 열 때 만들고, 리스너는 레이아웃 준비 뒤에 건다.
 */
export default class WordHubPlugin extends Plugin {
	settings!: HubSettings;
	store!: HubStore;
	/** 탭과 큰 창이 함께 쓰는 화면 상태(조건 · 정렬 · 펼침) */
	session!: HubSession;
	writer!: HubWriter;
	actions!: HubActions;
	/** 지금 떠 있는 화면들(탭 · 큰 창) — 되돌리기 단추를 함께 맞춘다 */
	uis = new Set<HubUI>();

	private saveTimer: number | null = null;
	private unloaded = false;
	/** 열려 있는 큰 창 — 플러그인이 꺼질 때 함께 닫는다(안 닫으면 죽은 화면이 남는다) */
	private modals = new Set<HubModal>();

	async onload(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
		this.session = {
			filter: this.settings.lastFilter ? cloneFilter(this.settings.lastFilter) : emptyFilter(),
			sort: this.settings.sort,
			openGroups: new Set(),
			expanded: new Set(),
			healthOpen: false,
		};
		this.store = new HubStore(this.app, () => this.settings);
		this.writer = new HubWriter(this);
		this.actions = new HubActions(this);

		this.registerView(HUB_VIEW, (leaf) => new HubView(leaf, this));
		this.addSettingTab(new HubSettingTab(this.app, this));
		this.addRibbonIcon("network", "WORD 허브 열기", () => void this.openTab());

		this.addCommand({ id: "open-tab", name: "WORD 허브 열기 (탭)", callback: () => void this.openTab() });
		this.addCommand({ id: "open-modal", name: "WORD 허브 큰 창으로 열기", callback: () => this.openModal() });
		this.addCommand({ id: "undo-last", name: "WORD 허브 — 마지막으로 고친 것 되돌리기", callback: () => void this.actions.undo() });

		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			this.store.register(this);
		});
	}

	onunload(): void {
		this.unloaded = true;
		for (const m of Array.from(this.modals)) m.close();
		this.modals.clear();
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
			void this.writeSettings();
		}
		this.store?.dispose();
	}

	notice(text: string): void {
		new Notice(text, 5000);
	}

	/** 쓰기 · 되돌리기 뒤 — 떠 있는 화면의 되돌리기 단추를 맞춘다 */
	touchUndo(): void {
		for (const ui of this.uis) void ui.syncUndo();
	}

	async openTab(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(HUB_VIEW)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({ type: HUB_VIEW, active: true });
		}
		await workspace.revealLeaf(leaf);
		if (leaf.view instanceof HubView) leaf.view.focusInput();
	}

	openModal(): void {
		// 이미 떠 있으면 새로 띄우지 않는다
		if (this.modals.size > 0) return;
		const modal: HubModal = new HubModal(this.app, this, () => this.modals.delete(modal));
		this.modals.add(modal);
		modal.open();
	}

	/** 열려 있는 허브 탭을 다시 그린다 */
	refreshViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(HUB_VIEW)) {
			if (leaf.view instanceof HubView) leaf.view.reload();
		}
	}

	/** 화면의 톱니 단추 — 큰 창이면 창을 닫고 설정을 연다 */
	openSettings(host?: HubHost): void {
		if (host?.kind === "modal") host.close();
		// 설정 창을 여는 공개 API가 없어 내부 객체를 쓴다 — 없으면 안내만 한다
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		if (setting?.open && setting.openTabById) {
			setting.open();
			setting.openTabById(this.manifest.id);
		} else {
			this.notice("설정 → 커뮤니티 플러그인 → A4P WORD 허브에서 바꿀 수 있습니다.");
		}
	}

	/** reindex: 폴더 · 속성 이름처럼 색인을 다시 만들어야 하는 설정이 바뀌었을 때 */
	async saveSettings(reindex: boolean): Promise<void> {
		await this.writeSettings();
		if (reindex) {
			this.store.invalidate();
			this.refreshViews();
		}
	}

	/** 조건 · 정렬이 바뀔 때마다 부른다 — 잠시 모았다가 한 번만 쓴다 */
	saveSessionSoon(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.writeSettings();
		}, 1500);
	}

	private async writeSettings(): Promise<void> {
		this.settings.lastFilter = cloneFilter(this.session.filter);
		this.settings.sort = this.session.sort;
		await this.saveData(this.settings);
	}
}
