import { BodyFinder } from "./body-finder";
import { Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import type { ClassifyModal } from "./classify-modal";
import { FrontTap } from "./front-tap";
import { HubModal, OLD_HUB_VIEW } from "./hub-host";
import { HubActions } from "./hub-actions";
import type { HubHost, HubSession, HubUI } from "./hub-ui";
import { ListPicker } from "./picker";
import { pushRecent } from "./favorites";
import { cloneFilter, emptyFilter, filterKey, FilterState, SCOPE_FILES_MAX } from "./query";
import { isUnder, nfc } from "./text";
import { AxisId } from "./types";
import { HubSettingTab } from "./settings";
import { HubSettings, normalizeSettings, renameInSettings } from "./settings-data";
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
	body!: BodyFinder;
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
			sortReverse: this.settings.ui.sortReverse,
			openGroups: new Set(this.settings.ui.openGroups),
			expanded: new Set(this.settings.ui.expanded),
			healthOpen: this.settings.ui.healthOpen,
			detail: this.settings.ui.detail,
			previewZoom: this.settings.ui.previewZoom,
			view: this.settings.ui.view,
			cross: { ...this.settings.ui.cross },
			last: null,
		};
		this.store = new HubStore(this.app, () => this.settings);
		this.writer = new HubWriter(this);
		this.actions = new HubActions(this);
		this.frontTap = new FrontTap(this.app);
		// 본문에서 찾기 — 만들기만 한다(처음 쓸 때 읽기 시작하고 듣개를 건다)
		this.body = new BodyFinder(this.app, this);
		this.runner = new TemplateRunner(this);

		this.addSettingTab(new HubSettingTab(this.app, this));
		this.addRibbonIcon("network", "WORD 허브 열기", () => this.openModal());

		this.addCommand({ id: "open-modal", name: "WORD 허브 열기", callback: () => this.openModal() });
		this.addCommand({ id: "undo-last", name: "WORD 허브 — 마지막으로 고친 것 되돌리기", callback: () => void this.actions.undo() });
		this.addCommand({ id: "open-from-note", name: "지금 노트의 WORD 값으로 허브 열기", callback: () => void this.openFromNote() });
		this.addCommand({ id: "open-saved-view", name: "즐겨찾기 열기", callback: () => this.pickSavedView() });
		this.addCommand({ id: "classify-note", name: "지금 노트를 템플릿으로 분류", callback: () => void this.classifyActive() });

		// 탐색기에서 폴더 · 고른 노트를 우클릭 → 허브로(등록만 한다 — 차림표가 열릴 때 일한다)
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => this.explorerMenu(menu, [file])));
		this.registerEvent(this.app.workspace.on("files-menu", (menu, files) => this.explorerMenu(menu, files)));

		this.app.workspace.onLayoutReady(() => {
			if (this.unloaded) return;
			// 색인(store)보다 먼저 건다 — 색인이 새 경로를 읽을 때 설정이 이미 따라와 있어야 값 노트를 값 노트로 본다
			this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.onVaultRename(file, oldPath)));
			this.store.register(this);
			// 예전 판(0.3까지)이 남긴 허브 탭은 걷어 낸다 — 이제 큰 창 하나로만 연다
			this.app.workspace.detachLeavesOfType(OLD_HUB_VIEW);
		});
	}

	onunload(): void {
		this.unloaded = true;
		for (const m of Array.from(this.modals)) m.forceClose();
		this.modals.clear();
		this.classifying?.abort();
		this.frontTap?.dispose();
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
			void this.writeSettings();
		}
		this.store?.dispose();
		this.body?.dispose();
	}

	/** 폴더 · 노트의 이름이 바뀌거나 옮겨지면 설정에 적힌 경로와 되돌리기 기록의 경로도 따라 바꾼다 */
	private onVaultRename(file: TAbstractFile, oldPath: string): void {
		const changed = renameInSettings(this.settings, oldPath, file.path, file instanceof TFolder);
		this.writer.onRename(nfc(oldPath), nfc(file.path));
		// 화면이 들고 있는 경로(가리키는 줄 · 고른 줄 · 미리보기)도 따라간다 — 색인이 바뀌기 전에
		if (file instanceof TFile) for (const ui of this.uis) ui.onRenamed(nfc(oldPath), nfc(file.path));
		if (changed) void this.writeSettings();
	}

	/**
	 * 다른 기기 · 동기화가 data.json을 바꿨을 때 — 폴더 · 속성 이름 같은 설정을 새로 읽는다.
	 * 안 읽으면 이 기기가 조건을 저장하는 김에 옛 설정으로 덮어쓴다. 보던 화면(조건 · 정렬 · 펼침)은 이 기기 것을 지킨다.
	 *
	 * 옵시디언은 허브 자신이 저장한 것도 이 신호로 알려 올 때가 있다 — 설정 내용이 같으면 아무것도 하지 않는다
	 * (안 그러면 조건을 바꿀 때마다 화면을 한 번 더 그린다).
	 */
	async onExternalSettingsChange(): Promise<void> {
		const next = normalizeSettings(await this.loadData());
		const config = (s: HubSettings) => JSON.stringify([s.pkmFolder, s.excludeFolders, s.props, s.dName, s.rules, s.lockValues, s.quickTrash, s.classifyTemplate, s.dashboardNote, s.savedViews]);
		const index = (s: HubSettings) => JSON.stringify([s.pkmFolder, s.excludeFolders, s.props, s.dashboardNote]);
		const before = this.settings;
		if (config(before) === config(next)) return;
		const reindex = index(before) !== index(next);
		// 보던 화면은 이 기기 것 그대로 — 다음 저장 때 session에서 다시 적힌다
		next.lastFilter = before.lastFilter;
		next.sort = before.sort;
		next.ui = before.ui;
		this.settings = next;
		if (reindex) this.store.invalidate();
		this.refreshViews();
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

	/** 조건을 통째로 바꾸고 화면에 반영한다(즐겨찾기 · 「지금 노트에서」) */
	applyFilter(filter: FilterState): void {
		this.pushHistory(this.session.filter);
		this.session.filter = filter;
		this.session.view = "list";
		this.session.last = null;
		this.saveSessionSoon();
		for (const ui of this.uis) ui.reload();
	}

	/** 조건을 바꾸기 전의 모습들 — 뒤로 / 앞으로. 창을 닫았다 열어도 이어지고, 옵시디언을 끄면 잊는다 */
	history: { back: FilterState[]; fwd: FilterState[] } = { back: [], fwd: [] };

	/** 조건을 바꾸기 직전에 부른다 — 그 모습을 「뒤로」에 쌓는다(앞으로 갈 곳은 비운다) */
	pushHistory(prev: FilterState): void {
		const h = this.history;
		const key = filterKey(prev);
		if (h.back.length > 0 && filterKey(h.back[h.back.length - 1]) === key) return;
		h.back.push(cloneFilter(prev));
		if (h.back.length > 60) h.back.shift();
		h.fwd = [];
	}

	/** 지금 조합으로 노트를 들여다봤다 — 「최근」에 남긴다. 바뀌었으면 true */
	noteRecent(): boolean {
		const next = pushRecent(this.settings.recentFilters, this.settings.savedViews, this.session.filter);
		if (next === this.settings.recentFilters) return false;
		this.settings.recentFilters = next;
		this.saveSessionSoon();
		return true;
	}

	/** 값 이름이 바뀌었을 때 — 지금 조건 · 마지막 조건 · 즐겨찾기에 든 옛 이름을 새 이름으로 */
	renameInFilters(axis: AxisId, from: string, to: string): void {
		const swap = (list: string[]): string[] => Array.from(new Set(list.map((v) => (v === from ? to : v))));
		const fix = (f: FilterState | null): boolean => {
			if (!f) return false;
			const a = f.axes[axis];
			if (!a.include.includes(from) && !a.exclude.includes(from)) return false;
			a.include = swap(a.include);
			a.exclude = swap(a.exclude);
			return true;
		};
		let changed = fix(this.session.filter);
		if (fix(this.settings.lastFilter)) changed = true;
		for (const view of this.settings.savedViews) if (fix(view.filter)) changed = true;
		for (const f of [...this.settings.recentFilters, ...this.history.back, ...this.history.fwd]) if (fix(f)) changed = true;
		if (!changed) return;
		this.saveSessionSoon();
		this.refreshViews();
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

	// ── 탐색기 차림표 ─────────────────────────────────────

	/** 탐색기에서 우클릭한 것(폴더 · 노트 · 여러 개)에 허브로 가는 길을 더한다 */
	private explorerMenu(menu: Menu, nodes: TAbstractFile[]): void {
		const folders = nodes.filter((n): n is TFolder => n instanceof TFolder);
		const files = nodes.filter((n): n is TFile => n instanceof TFile && n.extension === "md");
		if (folders.length + files.length === 0) return;
		// 노트 하나는 그 노트를 여는 것으로 충분하다 — 「허브에서 보기」는 폴더나 여러 개일 때만
		if (folders.length > 0 || files.length > 1) {
			menu.addItem((item) =>
				item
					.setTitle("WORD 허브에서 보기")
					.setIcon("network")
					.onClick(() => this.openScope(folders, files)),
			);
		}
		if (this.actions.canClassify) {
			menu.addItem((item) =>
				item
					.setTitle(folders.length > 0 || files.length > 1 ? "WORD 허브 — 템플릿으로 분류" : "WORD 허브 — 이 노트를 템플릿으로 분류")
					.setIcon("wand")
					.onClick(() => void this.classifyScope(folders, files)),
			);
		}
	}

	private scopeLabel(folders: TFolder[], files: TFile[]): string {
		if (folders.length === 1 && files.length === 0) return folders[0].isRoot() ? "볼트 전체" : folders[0].name;
		if (folders.length === 0) return files.length === 1 ? files[0].basename : `고른 노트 ${files.length.toLocaleString()}개`;
		return `고른 항목 ${(folders.length + files.length).toLocaleString()}개`;
	}

	/** 그 폴더 · 노트들만 허브에 띄운다 — 값 없는 노트도 함께 보인다 */
	openScope(folders: TFolder[], files: TFile[]): void {
		const filter = emptyFilter();
		filter.scope = {
			label: this.scopeLabel(folders, files),
			folders: folders.map((f) => (f.isRoot() ? "" : nfc(f.path))),
			files: files.slice(0, SCOPE_FILES_MAX).map((f) => nfc(f.path)),
		};
		if (files.length > SCOPE_FILES_MAX) this.notice(`고른 노트가 많아 앞의 ${SCOPE_FILES_MAX.toLocaleString()}개만 봅니다.`);
		this.applyFilter(filter);
		this.openModal();
	}

	/** 그 폴더(하위 폴더 포함) · 노트들을 분류 템플릿으로 — 최근에 고친 노트부터 */
	async classifyScope(folders: TFolder[], files: TFile[]): Promise<void> {
		await this.store.ensureReady();
		const picked = new Map<string, TFile>();
		for (const f of files) picked.set(f.path, f);
		if (folders.length > 0) {
			const dirs = folders.map((f) => (f.isRoot() ? "" : nfc(f.path)));
			for (const f of this.app.vault.getMarkdownFiles()) {
				const path = nfc(f.path);
				if (dirs.some((d) => d === "" || isUnder(path, d))) picked.set(f.path, f);
			}
		}
		const sorted = Array.from(picked.values()).sort((a, b) => b.stat.mtime - a.stat.mtime);
		this.actions.classify(sorted.map((f) => f.path));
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
			this.notice("담아 둔 즐겨찾기가 없습니다 — 허브에서 조건을 건 뒤 위쪽 「지금 조합 담기」를 눌러 담을 수 있습니다.");
			return;
		}
		new ListPicker(this.app, "즐겨찾기 열기", views.map((v, i) => ({ value: String(i), label: v.name })), (it) => {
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
			detail: this.session.detail,
			previewZoom: this.session.previewZoom,
			cross: { ...this.session.cross },
			openGroups: Array.from(this.session.openGroups),
			expanded: Array.from(this.session.expanded),
			sortReverse: this.session.sortReverse,
		};
		await this.saveData(this.settings);
	}
}
