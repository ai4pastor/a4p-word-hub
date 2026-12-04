import { Notice, Plugin, TFile } from "obsidian";
import type { ClassifyModal } from "./classify-modal";
import { FrontTap } from "./front-tap";
import { HubModal, OLD_HUB_VIEW } from "./hub-host";
import { HubActions } from "./hub-actions";
import type { HubHost, HubSession, HubUI } from "./hub-ui";
import { ListPicker } from "./picker";
import { cloneFilter, emptyFilter, FilterState } from "./query";
import { HubSettingTab } from "./settings";
import { HubSettings, normalizeSettings } from "./settings-data";
import { HubStore } from "./store";
import { TemplateRunner } from "./template-runner";
import { HubWriter } from "./writer";

/**
 * A4P WORD 허브 — PKM 폴더의 WORD 값을 중심으로 볼트의 노트를 조합해 찾는다.
 *
 * 켤 때 비용 0: onload는 등록만 한다. 색인은 창을 처음 열 때 만들고, 리스너는 레이아웃 준비 뒤에 건다.
 */
export default class WordHubPlugin extends Plugin {
	settings!: HubSettings;
	store!: HubStore;
	/** 화면 상태(조건 · 정렬 · 보기 · 펼침 · 닫기 직전 모습) — 창을 닫아도 남는다 */
	session!: HubSession;
	writer!: HubWriter;
	actions!: HubActions;
	/** 분류 템플릿이 쓰려는 속성을 제안으로 받는 장치 */
	frontTap!: FrontTap;
	runner!: TemplateRunner;
	/** 떠 있는 「템플릿으로 분류」 창 — 한 번에 하나만 */
	classifying: ClassifyModal | null = null;
	/** 지금 떠 있는 화면 — 되돌리기 단추를 맞추고, 조건이 밖에서 바뀌면 다시 그린다 */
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
			openGroups: new Set(this.settings.ui.openGroups),
			expanded: new Set(this.settings.ui.expanded),
			healthOpen: this.settings.ui.healthOpen,
			view: this.settings.ui.view,
			cross: { ...this.settings.ui.cross },
			last: null,
		};
		this.store = new HubStore(this.app, () => this.settings);
		this.writer = new HubWriter(this);
		this.actions = new HubActions(this);
		this.frontTap = new FrontTap(this.app);
		this.runner = new TemplateRunner(this);

		this.addSettingTab(new HubSettingTab(this.app, this));
		this.addRibbonIcon("network", "WORD 허브 열기", () => this.openModal());

		this.addCommand({ id: "open-modal", name: "WORD 허브 열기", callback: () => this.openModal() });
		this.addCommand({ id: "undo-last", name: "WORD 허브 — 마지막으로 고친 것 되돌리기", callback: () => void this.actions.undo() });
		this.addCommand({ id: "open-from-note", name: "지금 노트의 WORD 값으로 허브 열기", callback: () => void this.openFromNote() });
		this.addCommand({ id: "open-saved-view", name: "저장한 보기 열기", callback: () => this.pickSavedView() });
		this.addCommand({ id: "classify-note", name: "지금 노트를 템플릿으로 분류", callback: () => void this.classifyActive() });

		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			this.store.register(this);
			// 예전 판(0.3까지)이 남긴 허브 탭은 걷어 낸다 — 이제 큰 창 하나로만 연다
			this.app.workspace.detachLeavesOfType(OLD_HUB_VIEW);
		});
	}

	onunload(): void {
		this.unloaded = true;
		for (const m of Array.from(this.modals)) m.close();
		this.modals.clear();
		this.classifying?.abort();
		this.frontTap?.dispose();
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

	openModal(): void {
		// 이미 떠 있으면 새로 띄우지 않는다
		if (this.modals.size > 0) return;
		const modal: HubModal = new HubModal(this.app, this, () => this.modals.delete(modal));
		this.modals.add(modal);
		modal.open();
	}

	/** 조건을 통째로 바꾸고 화면에 반영한다(저장한 보기 · 「지금 노트에서」) */
	applyFilter(filter: FilterState): void {
		this.session.filter = filter;
		this.session.view = "list";
		this.session.last = null;
		this.saveSessionSoon();
		for (const ui of this.uis) ui.reload();
	}

	/** 지금 연 노트와 같은 영역에서, 같은 주제를 하나라도 가진 노트를 모은다 */
	async openFromNote(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!(file instanceof TFile) || file.extension !== "md") {
			this.notice("노트를 연 상태에서 실행해 주세요.");
			return;
		}
		await this.store.ensureReady();
		const rec = this.store.index.get(file.path.normalize("NFC"));
		if (!rec || !rec.anyWord) {
			this.notice("이 노트에는 WORD 값이 없습니다(또는 빼고 보는 폴더의 노트입니다).");
			return;
		}
		const filter = emptyFilter();
		filter.axes.W.include = rec.values.W.slice();
		filter.axes.D.include = rec.values.D.slice();
		filter.axes.D.mode = "any";
		if (filter.axes.W.include.length === 0 && filter.axes.D.include.length === 0) filter.axes.O.include = rec.values.O.slice();
		this.applyFilter(filter);
		this.openModal();
	}

	/** 지금 연 노트 하나를 분류 템플릿으로 — 값이 없는 노트도 된다 */
	async classifyActive(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!(file instanceof TFile) || file.extension !== "md") {
			this.notice("노트를 연 상태에서 실행해 주세요.");
			return;
		}
		await this.store.ensureReady();
		this.actions.classify([file.path]);
	}

	pickSavedView(): void {
		const views = this.settings.savedViews;
		if (views.length === 0) {
			this.notice("저장한 보기가 없습니다 — 허브의 책갈피 단추에서 지금 조건을 저장할 수 있습니다.");
			return;
		}
		new ListPicker(this.app, "저장한 보기 열기", views.map((v, i) => ({ value: String(i), label: v.name })), (it) => {
			const view = views[Number(it.value)];
			if (!view) return;
			this.applyFilter(cloneFilter(view.filter));
			this.openModal();
		}).open();
	}

	/** 떠 있는 허브 창을 다시 그린다 */
	refreshViews(): void {
		for (const ui of this.uis) ui.reload();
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
		this.settings.ui = {
			view: this.session.view,
			healthOpen: this.session.healthOpen,
			cross: { ...this.session.cross },
			openGroups: Array.from(this.session.openGroups),
			expanded: Array.from(this.session.expanded),
		};
		await this.saveData(this.settings);
	}
}
