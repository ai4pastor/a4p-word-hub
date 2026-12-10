import { Component, Menu, Platform, setIcon, TFile } from "obsidian";
import { EditOp } from "./edit";
import { renderBoard, renderCross, renderMap, VIEW_LABEL, ViewContext, ViewKind } from "./hub-views";
import type WordHubPlugin from "./main";
import { offCanon } from "./dashboard";
import { NameModal } from "./name-modal";
import { shortDate } from "./note-meta";
import { ListPicker, PickItem } from "./picker";
import { PreviewPane, PreviewSnapshot } from "./preview-pane";
import {
	activeCount,
	cloneFilter,
	compileFilter,
	describeFilter,
	EMPTY,
	emptyFilter,
	FilterState,
	healthSummary,
	HealthSummary,
	isEmptyFilter,
	issueDetail,
	IssueKind,
	parseQuery,
	QueryResult,
	runQuery,
	sortHits,
	SortKey,
	toggleExclude,
	toggleFolder,
	toggleInclude,
	toggleTag,
	toggleYear,
} from "./query";
import { describeTaxonomy, findEntry } from "./taxonomy";
import { compareFolders, compareKo, displayTitle, displayValue, isNumberedFolder, nfc } from "./text";
import { pickNext } from "./trash-log";
import { AXES, AXIS_ICON, AXIS_KOR, AXIS_WORD, AxisId } from "./types";
import { Frontmatter } from "./values";
import { buildRecord, NoteRecord } from "./word-index";

/** 단축키 글자 — 맥은 기호, 윈도우 · 리눅스는 자판에 적힌 이름 */
const KEY = Platform.isMacOS ? { alt: "⌥", shift: "⇧", mod: "⌘" } : { alt: "Alt", shift: "Shift", mod: "Ctrl" };


/**
 * WORD 허브 화면 — 왼쪽 필터 · 가운데 목록 · 오른쪽 미리보기.
 * 큰 창(HubModal)에 담긴다. 화면 상태는 플러그인이 들고 있어, 창을 닫았다 열어도 이어진다.
 */

export interface HubHost {
	kind: "modal";
	close(): void;
}

/** 탭과 큰 창이 함께 쓰는 화면 상태 */
export interface HubSession {
	filter: FilterState;
	sort: SortKey;
	/** 펼쳐 둔 World 대분류 */
	openGroups: Set<string>;
	/** 「더 보기」로 펼친 칸(D · tags · folder · year · co) */
	expanded: Set<string>;
	/** 점검 카드를 펼쳐 두었는가 */
	healthOpen: boolean;
	/** 목록 줄에 폴더 · 값 · 태그 칸을 보일지 */
	detail: boolean;
	/** 미리보기 본문 글자 크기 배율(1 = 옵시디언의 본문 크기) */
	previewZoom: number;
	/** 지금 보기 — 목록 · 지도 · 교차표 · 흐름 */
	view: ViewKind;
	/** 교차표의 줄 · 칸 축 */
	cross: { row: AxisId; col: AxisId };
	/** 창을 닫기 직전 모습 — 다시 열 때 되살린다(조건이 통째로 바뀌면 비운다) */
	last: HubLast | null;
}

export interface HubLast {
	listScroll: number;
	railScroll: number;
	viewScroll: number;
	/** 그려 둔 줄 수 — 스크롤 자리를 되살리려면 그만큼은 그려야 한다 */
	rendered: number;
	cursor: string | null;
	selected: string[];
	preview: PreviewSnapshot | null;
}

const ISSUE_LABEL: Record<IssueKind, string> = {
	plain: "링크가 아닌 글",
	unknown: "PKM 폴더에 없는 값",
	offList: "대시보드에 없는 값",
	over: "개수 넘침",
	emptyKey: "칸만 있고 비어 있음",
	noWord: "값 없는 노트",
};

const ROW_CHUNK = 150;
const TOP_VALUES = 12;
const TOP_TAGS = 10;
const TOP_FOLDERS = 8;
const TOP_YEARS = 6;
const CO_VISIBLE = 7;
const NARROW_PX = 980;
const COMPACT_PX = 680;

const SORT_LABEL: Record<SortKey, string> = { date: "날짜순", name: "이름순", mtime: "고친 순" };

export class HubUI extends Component {
	private rootEl!: HTMLElement;
	private inputEl!: HTMLInputElement;
	private railEl!: HTMLElement;
	private activeEl!: HTMLElement;
	private coEl!: HTMLElement;
	private healthEl!: HTMLElement;
	private listEl!: HTMLElement;
	private viewEl!: HTMLElement;
	private segEl!: HTMLElement;
	private selEl!: HTMLElement;
	private undoBtn!: HTMLButtonElement;
	private restoreBtn!: HTMLButtonElement;
	private healthBtn!: HTMLButtonElement;
	private previewEl!: HTMLElement;
	private preview!: PreviewPane;

	private result: QueryResult | null = null;
	private sorted: NoteRecord[] = [];
	private rendered = 0;
	/** 화살표 키로 가리키는 줄 */
	private cursor: string | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private textTimer: number | null = null;
	private starting = false;
	/** 체크한 노트(경로) */
	private selected = new Set<string>();
	/** 마지막으로 체크한 줄 — ⇧+클릭으로 그 사이를 한 번에 고른다 */
	private lastChecked: string | null = null;
	private headEl!: HTMLElement;
	/** 네모 칸을 끌어 고르는 중 — on: 켜는 중인지 끄는 중인지, start: 시작 줄, base: 끌기 전에 골라 둔 것 */
	private drag: { on: boolean; start: number; base: Set<string>; x: number; y: number; timer: number } | null = null;
	/** 네모 칸의 mousedown이 이미 처리한 클릭 — 같은 클릭으로 두 번 바뀌지 않게 */
	private cbHandled = false;
	/** 되살린 노트 — 색인에 다시 잡히면 그 줄을 가리킨다(잠깐만 기다린다) */
	private pendingCursor: { path: string; until: number } | null = null;

	constructor(
		private plugin: WordHubPlugin,
		private host: HubHost,
		private parentEl: HTMLElement,
	) {
		super();
	}

	private get app() {
		return this.plugin.app;
	}

	private get session(): HubSession {
		return this.plugin.session;
	}

	private get store() {
		return this.plugin.store;
	}

	onload(): void {
		this.build();
		this.registerEvent(this.store.onChange(() => this.onStoreChange()));
		this.plugin.uis.add(this);
		void this.syncUndo();
		void this.start();
	}

	onunload(): void {
		if (this.textTimer !== null) window.clearTimeout(this.textTimer);
		this.resizeObserver?.disconnect();
		this.endDrag();
		this.plugin.uis.delete(this);
		this.rootEl?.remove();
	}

	focusInput(): void {
		this.inputEl?.focus();
	}

	/** 창을 닫기 직전에 부른다 — 지금 모습을 적어 둔다 */
	remember(): void {
		if (!this.listEl || this.store.state !== "ready") return;
		// 창이 닫히는 순간에는 화면이 이미 떼어져 스크롤 값이 0으로 읽힌다 — 움직일 때마다 적어 둔 값을 쓴다
		this.session.last = {
			listScroll: this.seen.list,
			railScroll: this.seen.rail,
			viewScroll: this.seen.view,
			rendered: this.rendered,
			cursor: this.cursor,
			selected: Array.from(this.selected),
			preview: this.preview.snapshot(),
		};
		this.plugin.saveSessionSoon();
	}

	/** 창을 다시 열었을 때 한 번 — 닫기 직전 모습으로 */
	private restoreLast(): void {
		if (this.restored) return;
		this.restored = true;
		const last = this.session.last;
		if (!last) return;
		const shown = new Set(this.sorted.map((r) => r.path));
		this.selected = new Set(last.selected.filter((p) => shown.has(p)));
		this.cursor = last.cursor && shown.has(last.cursor) ? last.cursor : null;
		if (last.rendered > this.rendered) this.appendRows(last.rendered - this.rendered);
		this.syncChecks();
		this.syncCursor();
		this.renderSel();
		this.railEl.scrollTop = last.railScroll;
		this.listEl.scrollTop = last.listScroll;
		this.viewEl.scrollTop = last.viewScroll;
		this.seen = { list: last.listScroll, rail: last.railScroll, view: last.viewScroll };
		if (last.preview) this.preview.restore(last.preview);
	}

	private restored = false;
	/** 마지막으로 본 스크롤 자리 */
	private seen = { list: 0, rail: 0, view: 0 };

	/** 방금 처리한 Esc 키 입력 — 같은 입력이 두 길(창의 단축키 · 화면의 키 처리)로 와도 한 번만 물러난다 */
	private lastEsc: KeyboardEvent | null = null;

	/**
	 * Esc — 한 번에 한 단계씩: 미리보기에서 따라간 링크 → 그 전 노트 → 미리보기 닫기 → 고른 것 풀기 → 찾는 글자 지우기.
	 * 더 물러날 곳이 없으면 false(큰 창은 그때 닫는다).
	 */
	handleEscape(evt?: KeyboardEvent): boolean {
		if (evt) {
			if (evt === this.lastEsc) return true;
			this.lastEsc = evt;
		}
		if (this.preview.isOpen) {
			this.preview.back();
			return true;
		}
		if (this.selected.size > 0) {
			this.clearChecks();
			return true;
		}
		if (this.inputEl.value) {
			this.inputEl.value = "";
			this.applyText("");
			return true;
		}
		return false;
	}

	/** 조건이 밖에서 바뀌었을 때(명령 · 저장한 보기) */
	reload(): void {
		this.inputEl.value = this.session.filter.text;
		this.listEl.scrollTop = 0;
		// 폴더를 방금 정했거나 색인을 다시 만드는 중이면 읽기부터
		if (this.store.state !== "ready") void this.start();
		else this.refresh();
	}

	// ── 틀 ────────────────────────────────────────────────

	private build(): void {
		this.rootEl = this.parentEl.createDiv({ cls: `a4p-hub is-${this.host.kind}` });
		this.rootEl.dataset.view = "list";

		const top = this.rootEl.createDiv({ cls: "a4p-hub-top" });
		const railBtn = top.createEl("button", { cls: "a4p-hub-icon a4p-hub-railbtn" });
		setIcon(railBtn, "sliders-horizontal");
		railBtn.title = "필터 칸 여닫기";
		railBtn.addEventListener("click", () => this.rootEl.toggleClass("is-rail-open", !this.rootEl.hasClass("is-rail-open")));

		this.inputEl = top.createEl("input", { cls: "a4p-hub-q", type: "text" });
		this.inputEl.placeholder = "이름으로 찾기 · w:201 d:십자가 #태그 처럼 값으로 좁히기";
		this.inputEl.spellcheck = false;
		this.inputEl.value = this.session.filter.text;
		this.inputEl.addEventListener("input", () => this.onInput());

		const sortEl = top.createEl("select", { cls: "dropdown a4p-hub-sort" });
		for (const key of Object.keys(SORT_LABEL) as SortKey[]) sortEl.createEl("option", { value: key, text: SORT_LABEL[key] });
		sortEl.value = this.session.sort;
		sortEl.addEventListener("change", () => {
			this.session.sort = sortEl.value as SortKey;
			this.plugin.saveSessionSoon();
			this.listEl.scrollTop = 0;
			this.refresh();
		});

		this.segEl = top.createDiv({ cls: "a4p-hub-seg" });
		for (const kind of Object.keys(VIEW_LABEL) as ViewKind[]) {
			const b = this.segEl.createEl("button", { cls: "a4p-hub-segbtn", text: VIEW_LABEL[kind] });
			b.dataset.view = kind;
			b.addEventListener("click", () => this.setView(kind));
		}

		const viewsBtn = top.createEl("button", { cls: "a4p-hub-icon" });
		setIcon(viewsBtn, "bookmark");
		viewsBtn.title = "저장한 보기 — 자주 쓰는 조건에 이름 붙여 두기";
		viewsBtn.addEventListener("click", (e) => this.viewsMenu(e));

		this.healthBtn = top.createEl("button", { cls: "a4p-hub-textbtn", text: "점검" });
		this.healthBtn.title = "흐트러진 값을 모아 보기 — 링크가 아닌 글 · 없는 값 · 개수 넘침 · 빈 칸";
		this.healthBtn.addEventListener("click", () => {
			this.session.healthOpen = !this.session.healthOpen;
			this.renderHealth();
		});

		// 방금 휴지통으로 옮긴 노트가 있을 때만 보인다
		this.restoreBtn = top.createEl("button", { cls: "a4p-hub-textbtn a4p-hub-restore" });
		this.restoreBtn.addEventListener("click", () => void this.plugin.actions.restoreTrashed());
		this.syncRestore();

		this.undoBtn = top.createEl("button", { cls: "a4p-hub-icon" });
		setIcon(this.undoBtn, "undo-2");
		this.undoBtn.addEventListener("click", () => void this.plugin.actions.undo());

		const reloadBtn = top.createEl("button", { cls: "a4p-hub-icon" });
		setIcon(reloadBtn, "refresh-cw");
		reloadBtn.title = "볼트를 다시 읽기";
		reloadBtn.addEventListener("click", () => void this.start(true));

		const settingsBtn = top.createEl("button", { cls: "a4p-hub-icon" });
		setIcon(settingsBtn, "settings");
		settingsBtn.title = "WORD 허브 설정";
		settingsBtn.addEventListener("click", () => this.plugin.openSettings(this.host));

		const body = this.rootEl.createDiv({ cls: "a4p-hub-body" });
		this.railEl = body.createDiv({ cls: "a4p-hub-rail" });
		const mid = body.createDiv({ cls: "a4p-hub-mid" });
		this.activeEl = mid.createDiv({ cls: "a4p-hub-active" });
		this.coEl = mid.createDiv({ cls: "a4p-hub-co" });
		this.healthEl = mid.createDiv({ cls: "a4p-hub-health" });
		this.headEl = mid.createDiv({ cls: "a4p-hub-listhead" });
		this.listEl = mid.createDiv({ cls: "a4p-hub-list" });
		this.listEl.tabIndex = 0;
		this.viewEl = mid.createDiv({ cls: "a4p-hub-viewbox" });
		this.selEl = mid.createDiv({ cls: "a4p-hub-selbar" });
		this.previewEl = body.createDiv({ cls: "a4p-hub-preview" });

		this.preview = this.addChild(
			new PreviewPane({
				app: this.app,
				rootEl: this.rootEl,
				listEl: this.listEl,
				previewEl: this.previewEl,
				rowSelector: ".a4p-hub-row",
				openNote: (file) => this.openNote(file),
				renderProps: (el, file) => this.renderProps(el, file),
				canManage: (file) => this.store.inScope(nfc(file.path)),
				renameNote: (file) => this.plugin.actions.renameNote(file.path),
				trashNote: (file) => this.trashPaths([file.path]),
				editBlocked: () => this.plugin.actions.editBlocked(),
				getZoom: () => this.session.previewZoom,
				setZoom: (zoom) => {
					this.session.previewZoom = zoom;
					this.plugin.saveSessionSoon();
				},
			}),
		);

		this.listEl.addEventListener("mousedown", (e) => this.onCheckDown(e));
		this.listEl.addEventListener("click", (e) => this.onRowClick(e));
		this.listEl.addEventListener("dblclick", (e) => {
			if ((e.target as HTMLElement).closest(".a4p-hub-rowdel")) return;
			const rec = this.rowRecord(e);
			if (rec) this.openPath(rec.path);
		});
		this.listEl.addEventListener("contextmenu", (e) => this.rowMenu(e));
		this.listEl.addEventListener("auxclick", (e) => {
			if (e.button !== 1) return;
			const rec = this.rowRecord(e);
			if (rec) this.openPath(rec.path);
		});
		this.railEl.addEventListener("scroll", () => (this.seen.rail = this.railEl.scrollTop));
		this.viewEl.addEventListener("scroll", () => (this.seen.view = this.viewEl.scrollTop));
		this.listEl.addEventListener("scroll", () => {
			this.seen.list = this.listEl.scrollTop;
			if (this.rendered >= this.sorted.length) return;
			if (this.listEl.scrollTop + this.listEl.clientHeight > this.listEl.scrollHeight - 600) this.appendRows(ROW_CHUNK);
		});
		this.rootEl.addEventListener("keydown", (e) => this.onKey(e));

		// 좁은 창(작은 화면 · 옆으로 나눈 탭)에서는 미리보기가 목록을 가리고, 더 좁으면 필터 칸을 접는다
		this.resizeObserver = new ResizeObserver(() => {
			const w = this.rootEl.clientWidth;
			if (w === 0) return;
			this.rootEl.toggleClass("is-narrow", w < NARROW_PX);
			this.rootEl.toggleClass("is-compact", w < COMPACT_PX);
		});
		this.resizeObserver.observe(this.rootEl);
	}

	// ── 시작 · 다시 읽기 ───────────────────────────────────

	private async start(force = false): Promise<void> {
		if (this.starting) return;
		if (!this.plugin.settings.pkmFolder) {
			this.renderSetup();
			return;
		}
		if (this.store.state === "ready" && !force) {
			this.refresh();
			this.restoreLast();
			return;
		}
		this.starting = true;
		this.message("노트를 읽는 중…");
		const progress = (done: number, total: number) => this.message(`노트를 읽는 중… ${done.toLocaleString()} / ${total.toLocaleString()}`);
		try {
			if (force) await this.store.rebuild(progress);
			else await this.store.ensureReady(progress);
		} catch (e) {
			console.error("A4P WORD 허브: 볼트를 읽지 못했습니다", e);
			this.message("볼트를 읽지 못했습니다. 위쪽의 「다시 읽기」(↻)를 눌러 보고, 계속 안 되면 옵시디언을 다시 켜 주세요.");
			return;
		} finally {
			this.starting = false;
		}
		this.refresh();
		this.restoreLast();
	}

	private onStoreChange(): void {
		if (this.store.state !== "ready" || this.starting) return;
		this.refresh(true);
		if (this.preview.isOpen) this.preview.refreshProps();
		void this.syncUndo();
	}

	private message(text: string): void {
		this.railEl.empty();
		this.activeEl.empty();
		this.coEl.empty();
		this.healthEl.empty();
		this.headEl.empty();
		this.selEl.empty();
		this.viewEl.empty();
		this.rootEl.dataset.view = "list";
		this.listEl.empty();
		this.listEl.createDiv({ cls: "a4p-hub-empty", text });
	}

	private renderSetup(): void {
		this.message("");
		const box = this.listEl.querySelector<HTMLElement>(".a4p-hub-empty");
		if (!box) return;
		box.empty();
		box.createEl("strong", { text: "PKM 폴더를 먼저 골라 주세요" });
		box.createEl("p", { text: "WORD 값 노트(📩 · 🏷️ · 📝 · 🔖로 시작하는 노트)가 모여 있는 폴더를 설정에서 고르면, 그 값을 중심으로 볼트의 노트를 조합해 찾을 수 있습니다." });
		const btn = box.createEl("button", { cls: "mod-cta", text: "설정 열기" });
		btn.addEventListener("click", () => this.plugin.openSettings(this.host));
	}

	// ── 다시 그리기 ────────────────────────────────────────

	private refresh(keepScroll = false): void {
		if (!this.plugin.settings.pkmFolder) {
			this.renderSetup();
			return;
		}
		if (this.store.state !== "ready") return;
		const railTop = this.railEl.scrollTop;
		const listTop = this.listEl.scrollTop;
		const before = this.rendered;

		const compiled = compileFilter(this.session.filter, this.store.taxonomy, this.plugin.settings.rules);
		this.result = runQuery(this.baseRecords(), compiled);
		this.sorted = sortHits(this.result.hits, this.session.sort);
		if (this.cursor && !this.sorted.some((r) => r.path === this.cursor)) this.cursor = null;
		const pending = this.pendingCursor;
		let reveal = false;
		if (pending) {
			if (Date.now() > pending.until) this.pendingCursor = null;
			else if (this.sorted.some((r) => r.path === pending.path)) {
				this.cursor = pending.path;
				this.pendingCursor = null;
				reveal = true;
			}
		}
		if (this.selected.size > 0) {
			// 조건이 바뀌어 목록에서 빠진 노트는 고른 것에서도 뺀다 — 안 보이는 노트를 고치지 않게
			const shown = new Set(this.sorted.map((r) => r.path));
			for (const p of Array.from(this.selected)) if (!shown.has(p)) this.selected.delete(p);
		}

		this.renderRail();
		this.renderActive();
		this.renderCo();
		this.renderHealth();
		this.renderList(keepScroll ? before : 0);
		this.renderHead();
		this.renderSel();
		this.renderView();
		this.railEl.scrollTop = railTop;
		if (keepScroll) this.listEl.scrollTop = listTop;
		if (reveal) this.cursorRow()?.scrollIntoView({ block: "nearest" });
	}

	/**
	 * 평소에는 WORD 값이 하나라도 있는 노트만 본다 — 값이 전혀 없는 노트가 목록과 숫자를 덮지 않게.
	 * 「값이 없는 노트」를 찾는 점검 때만 볼트 전체를 본다.
	 */
	private baseRecords(): NoteRecord[] {
		const { issue, scope } = this.session.filter;
		// 탐색기에서 고른 묶음을 볼 때도 값 없는 노트까지 본다 — 분류하러 들어온 노트가 바로 그것이기 때문
		return scope || issue === "noWord" || issue === "emptyKey" ? this.store.index.list() : this.store.index.listWord();
	}

	private mutate(edit: (f: FilterState) => void): void {
		edit(this.session.filter);
		this.plugin.saveSessionSoon();
		this.listEl.scrollTop = 0;
		this.refresh();
	}

	private axisName(axis: AxisId): string {
		return axis === "D" ? this.plugin.settings.dName || AXIS_WORD.D : AXIS_WORD[axis];
	}

	// ── 왼쪽: 필터 ─────────────────────────────────────────

	private renderRail(): void {
		const el = this.railEl;
		el.empty();
		const res = this.result;
		if (!res) return;
		if (!this.store.hasValues()) {
			const warn = el.createDiv({ cls: "a4p-hub-warn" });
			warn.createEl("strong", { text: "값 노트를 찾지 못했습니다" });
			warn.createEl("p", { text: `「${this.plugin.settings.pkmFolder}」 폴더에 📩 · 🏷️ · 📝 · 🔖로 시작하는 노트가 없습니다. 설정에서 폴더를 확인해 주세요.` });
		}
		for (const axis of AXES) this.renderAxis(el, axis, res);
		this.renderMore(el, res);
		const withWord = this.store.index.listWord().length;
		const without = this.store.index.size - withWord;
		el.createDiv({
			cls: "a4p-hub-foot",
			text: `${describeTaxonomy(this.store.taxonomy)} · WORD 노트 ${withWord.toLocaleString()}개${without > 0 ? ` · 값 없는 노트 ${without.toLocaleString()}개` : ""}`,
		});
	}

	private renderAxis(parent: HTMLElement, axis: AxisId, res: QueryResult): void {
		const tax = this.store.taxonomy;
		const filter = this.session.filter.axes[axis];
		const counts = res.facets.axes[axis];
		const sec = parent.createDiv({ cls: `a4p-hub-ax is-${axis}` });
		const head = sec.createDiv({ cls: "a4p-hub-ax-head" });
		head.createSpan({ cls: "a4p-hub-ax-name", text: `${AXIS_ICON[axis]} ${this.axisName(axis)}` });
		head.createSpan({ cls: "a4p-hub-ax-kor", text: AXIS_KOR[axis] });
		if (!this.plugin.actions.locked) {
			const add = head.createEl("button", { cls: "a4p-hub-mode a4p-hub-newval", text: "+" });
			add.title = `새 ${this.axisName(axis)} 값 만들기 — PKM 폴더에 값 노트를 만듭니다`;
			add.addEventListener("click", () => this.plugin.actions.createValue(axis));
		}
		if (axis === "D" || filter.include.length > 1) {
			const mode = head.createEl("button", { cls: "a4p-hub-mode", text: filter.mode === "all" ? "모두" : "또는" });
			mode.title = filter.mode === "all" ? "고른 값을 모두 가진 노트 — 누르면 「또는」으로" : "고른 값 중 하나라도 가진 노트 — 누르면 「모두」로";
			mode.addEventListener("click", () => this.mutate((f) => (f.axes[axis].mode = f.axes[axis].mode === "all" ? "any" : "all")));
		}

		const selected = (v: string) => filter.include.includes(v) || filter.exclude.includes(v);
		const row = (into: HTMLElement, value: string, label: string, extra = "") => {
			const n = counts.get(value) ?? 0;
			if (n === 0 && !selected(value)) return false;
			this.valueRow(into, axis, value, label, n, extra);
			return true;
		};

		let shown = 0;
		if (axis === "W") {
			for (const group of tax.groups.W) {
				const members = tax.entries.W.filter((e) => e.group === group);
				const n = res.facets.groups.get(group) ?? 0;
				const groupOn = selected(group);
				const anyOn = groupOn || members.some((e) => selected(e.value));
				if (n === 0 && !anyOn) continue;
				const open = anyOn || this.session.openGroups.has(group);
				const g = sec.createDiv({ cls: "a4p-hub-fv is-group" });
				g.toggleClass("is-on", filter.include.includes(group));
				g.toggleClass("is-off", filter.exclude.includes(group));
				const caret = g.createSpan({ cls: "a4p-hub-caret", text: open ? "▾" : "▸" });
				caret.title = open ? "접기" : "펼치기";
				caret.addEventListener("click", (e) => {
					e.stopPropagation();
					if (this.session.openGroups.has(group)) this.session.openGroups.delete(group);
					else this.session.openGroups.add(group);
					this.refresh(true);
				});
				g.createSpan({ cls: "a4p-hub-fv-label", text: group });
				this.moreBtn(g, axis, group);
				g.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
				g.title = `누르면 이 영역 전체 · ▸를 누르면 펼치기 · ${KEY.alt}+누르면 빼고 보기 · 우클릭하면 할 일`;
				this.bindValue(g, axis, group);
				shown++;
				if (open) {
					const inner = sec.createDiv({ cls: "a4p-hub-sub" });
					for (const e of members) row(inner, e.value, e.value);
				}
			}
			for (const e of tax.entries.W) if (!e.group && row(sec, e.value, e.value)) shown++;
		} else if (axis === "D") {
			const entries = tax.entries.D.map((e) => ({ e, n: counts.get(e.value) ?? 0 })).filter((x) => x.n > 0 || selected(x.e.value));
			entries.sort((a, b) => Number(selected(b.e.value)) - Number(selected(a.e.value)) || b.n - a.n || compareKo(a.e.bare, b.e.bare));
			const expanded = this.session.expanded.has("D");
			const visible = expanded ? entries : entries.slice(0, Math.max(TOP_VALUES, filter.include.length + filter.exclude.length));
			const box = sec.createDiv({ cls: expanded ? "a4p-hub-scroll" : "" });
			for (const x of visible) this.valueRow(box, axis, x.e.value, x.e.value, x.n);
			shown = entries.length;
			this.moreRow(sec, "D", entries.length, visible.length);
			if (tax.entries.D.length > TOP_VALUES) {
				const find = sec.createDiv({ cls: "a4p-hub-more", text: "값 찾기…" });
				find.addEventListener("click", () => this.pickValue(axis, counts));
			}
		} else {
			for (const e of tax.entries[axis]) if (row(sec, e.value, e.value)) shown++;
		}

		// PKM 폴더에 없는데 속성에 쓰인 값
		const unknown = Array.from(counts.keys()).filter((v) => v !== EMPTY && tax.axisOf.get(v) !== axis);
		unknown.sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || compareKo(a, b));
		// 정식 값 사이에 섞여 길어지지 않게 한 줄로 접어 둔다 — 고른 값은 접혀 있어도 보인다
		const unkKey = `unk-${axis}`;
		const unkOpen = this.session.expanded.has(unkKey);
		for (const v of unknown) {
			if ((unkOpen || selected(v)) && row(sec, v, v, "is-unknown")) shown++;
		}
		for (const v of [...filter.include, ...filter.exclude]) {
			if (v === EMPTY || tax.axisOf.has(v) || counts.has(v)) continue;
			this.valueRow(sec, axis, v, v, 0, "is-unknown");
			shown++;
		}
		if (unknown.length > 0) {
			const fold = sec.createDiv({ cls: "a4p-hub-fold", text: `${unkOpen ? "▾" : "▸"} ⚠ 목록 밖 값 ${unknown.length}개` });
			fold.title = "PKM 폴더에 값 노트가 없는데 노트에 쓰인 값 — 누르면 펼치기";
			fold.addEventListener("click", () => {
				if (unkOpen) this.session.expanded.delete(unkKey);
				else this.session.expanded.add(unkKey);
				this.refresh(true);
			});
			shown++;
		}

		const none = counts.get(EMPTY) ?? 0;
		if (none > 0 || selected(EMPTY)) {
			this.valueRow(sec, axis, EMPTY, "(값 없음)", none, "is-none");
			shown++;
		}
		if (shown === 0) sec.createDiv({ cls: "a4p-hub-none", text: "해당하는 값이 없습니다" });
	}

	private valueRow(parent: HTMLElement, axis: AxisId, value: string, label: string, n: number, extra = ""): void {
		const filter = this.session.filter.axes[axis];
		const el = parent.createDiv({ cls: `a4p-hub-fv ${extra}`.trim() });
		el.toggleClass("is-on", filter.include.includes(value));
		el.toggleClass("is-off", filter.exclude.includes(value));
		// 값 노트는 있지만 속성값 대시보드(정본 목록)에는 없는 값 — 누가 지어낸 값일 수 있다
		const off = value !== EMPTY && extra !== "is-unknown" && offCanon(this.store.taxonomy.canon, axis, value);
		el.toggleClass("is-offlist", off);
		el.createSpan({ cls: "a4p-hub-fv-label", text: displayValue(label) });
		if (value !== EMPTY) this.moreBtn(el, axis, value);
		el.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
		el.title =
			extra === "is-unknown"
				? "PKM 폴더에 값 노트가 없는 값입니다 · 누르면 고르기 · 우클릭하면 할 일"
				: off
					? "속성값 대시보드에 없는 값입니다(값 노트는 있음) · 누르면 고르기 · 우클릭하면 할 일"
					: `누르면 고르기 · ${KEY.alt}+누르면 빼고 보기 · 우클릭하면 할 일`;
		this.bindValue(el, axis, value);
	}

	/** 값 줄의 「⋯」 — 값 노트 보기 · 이름 바꾸기 · 합치기 */
	private moreBtn(row: HTMLElement, axis: AxisId, value: string): void {
		const btn = row.createSpan({ cls: "a4p-hub-fv-more", text: "⋯" });
		btn.title = "이 값으로 할 일";
		btn.addEventListener("click", (e) => {
			e.stopPropagation();
			this.valueMenu(e, axis, value);
		});
	}

	private valueMenu(e: MouseEvent, axis: AxisId, value: string): void {
		const actions = this.plugin.actions;
		const entry = findEntry(this.store.taxonomy, value);
		const known = !!entry && entry.axis === axis;
		const note = entry?.path ? this.app.vault.getAbstractFileByPath(entry.path) : null;
		const users = entry?.isGroup ? 0 : actions.usersOf(axis, value).length;
		const menu = new Menu().setUseNativeMenu(false);
		if (note instanceof TFile) {
			menu.addItem((it) => it.setTitle("값 노트 보기").setIcon("file-text").onClick(() => this.preview.open(note)));
		}
		menu.addItem((it) => it.setTitle("이 값만 보기").setIcon("filter").onClick(() => this.mutate((f) => {
			f.axes[axis].include = [value];
			f.axes[axis].exclude = [];
		})));
		menu.addItem((it) => it.setTitle("빼고 보기").setIcon("filter-x").onClick(() => this.mutate((f) => toggleExclude(f, axis, value))));
		menu.addSeparator();
		if (actions.locked) {
			menu.addItem((it) => it.setTitle("값 관리가 잠겨 있습니다 (설정에서 풀기)").setIcon("lock").setDisabled(true));
		} else if (known && entry) {
			menu.addItem((it) => it.setTitle("이름 바꾸기…").setIcon("pencil").onClick(() => actions.renameValue(entry)));
			if (!entry.isGroup) {
				menu.addItem((it) =>
					it
						.setTitle(users > 0 ? `다른 값에 합치기… (노트 ${users.toLocaleString()}개)` : "다른 값에 합치기… (쓰는 노트 없음)")
						.setIcon("merge")
						.setDisabled(users === 0)
						.onClick(() => actions.mergeValue(axis, value)),
				);
			}
		} else {
			menu.addItem((it) => it.setTitle(`다른 값으로 한 번에 바꾸기… (노트 ${users.toLocaleString()}개)`).setIcon("merge").onClick(() => actions.mergeValue(axis, value)));
			menu.addItem((it) => it.setTitle("이 이름으로 값 노트 만들기…").setIcon("plus").onClick(() => actions.createValue(axis, value)));
		}
		menu.showAtMouseEvent(e);
	}

	private bindValue(el: HTMLElement, axis: AxisId, value: string): void {
		el.addEventListener("click", (e) => {
			if (e.altKey) this.mutate((f) => toggleExclude(f, axis, value));
			else this.mutate((f) => toggleInclude(f, axis, value));
		});
		// 우클릭 · 길게 누르기는 차림표를 연다(빼고 보기도 그 안에 있다) — 옵시디언의 다른 곳과 같은 약속
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.valueMenu(e, axis, value);
		});
	}

	private moreRow(parent: HTMLElement, key: string, total: number, visible: number): void {
		const expanded = this.session.expanded.has(key);
		if (!expanded && total <= visible) return;
		const el = parent.createDiv({ cls: "a4p-hub-more", text: expanded ? "접기" : `더 보기 (+${(total - visible).toLocaleString()})` });
		el.addEventListener("click", () => {
			if (expanded) this.session.expanded.delete(key);
			else this.session.expanded.add(key);
			this.refresh(true);
		});
	}

	private renderMore(parent: HTMLElement, res: QueryResult): void {
		const f = this.session.filter;
		const sec = parent.createDiv({ cls: "a4p-hub-ax is-more" });
		sec.createDiv({ cls: "a4p-hub-ax-head" }).createSpan({ cls: "a4p-hub-ax-name", text: "더 좁히기" });

		const simple = <K extends string | number>(
			key: string,
			title: string,
			entries: [K, number][],
			top: number,
			isOn: (k: K) => boolean,
			label: (k: K) => string,
			onClick: (k: K) => void,
			/** 고른 것을 맨 위로 올리지 않고 받은 순서를 지킨다(폴더처럼 자리가 정해진 목록) */
			keepOrder = false,
		) => {
			if (entries.length === 0) return;
			sec.createDiv({ cls: "a4p-hub-subhead", text: title });
			const expanded = this.session.expanded.has(key);
			const on = entries.filter(([k]) => isOn(k));
			const rest = entries.filter(([k]) => !isOn(k));
			const visible = keepOrder
				? expanded
					? entries
					: entries.filter(([k], i) => i < top || isOn(k))
				: expanded
					? [...on, ...rest]
					: [...on, ...rest.slice(0, Math.max(0, top - on.length))];
			const box = sec.createDiv({ cls: expanded ? "a4p-hub-scroll" : "" });
			for (const [k, n] of visible) {
				const el = box.createDiv({ cls: "a4p-hub-fv" });
				el.toggleClass("is-on", isOn(k));
				el.createSpan({ cls: "a4p-hub-fv-label", text: label(k) });
				el.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
				el.addEventListener("click", () => onClick(k));
			}
			this.moreRow(sec, key, entries.length, visible.length);
		};

		// 폴더는 탐색기처럼 번호순(000 → 900) → 나머지 이름순. 번호 붙은 폴더는 접어도 모두 보인다(12개까지)
		const folders = Array.from(res.facets.folders.entries());
		for (const d of f.folders) if (!res.facets.folders.has(d)) folders.push([d, 0]);
		folders.sort((a, b) => compareFolders(a[0], b[0]));
		const numbered = folders.filter(([k]) => isNumberedFolder(k)).length;
		simple(
			"folder",
			"폴더",
			folders,
			Math.max(TOP_FOLDERS, Math.min(12, numbered)),
			(k) => f.folders.includes(k),
			(k) => `📁 ${k || "볼트 맨 위"}`,
			(k) => this.mutate((x) => toggleFolder(x, k)),
			true,
		);

		const years = Array.from(res.facets.years.entries()).sort((a, b) => b[0] - a[0]);
		for (const y of f.years) if (!res.facets.years.has(y)) years.push([y, 0]);
		simple("year", "연도", years, TOP_YEARS, (k) => f.years.includes(k), (k) => `🗓 ${k}`, (k) => this.mutate((x) => toggleYear(x, k)));

		const tags = Array.from(res.facets.tags.entries()).sort((a, b) => b[1] - a[1] || compareKo(a[0], b[0]));
		for (const t of f.tags) if (!res.facets.tags.has(t)) tags.push([t, 0]);
		simple("tags", "태그", tags.slice(0, 300), TOP_TAGS, (k) => f.tags.includes(k), (k) => `#${k}`, (k) => this.mutate((x) => toggleTag(x, k)));
		if (tags.length > TOP_TAGS) {
			const find = sec.createDiv({ cls: "a4p-hub-more", text: "태그 찾기…" });
			find.addEventListener("click", () => {
				const items: PickItem[] = tags.map(([t, n]) => ({ value: t, label: `#${t}`, hint: n.toLocaleString() }));
				new ListPicker(this.app, "태그 찾기 — 지금 결과에 있는 태그", items, (it) => this.mutate((x) => toggleTag(x, it.value))).open();
			});
		}
	}

	private pickValue(axis: AxisId, counts: Map<string, number>): void {
		const items: PickItem[] = this.store.taxonomy.entries[axis].map((e) => ({
			value: e.value,
			label: e.value,
			hint: [e.group, (counts.get(e.value) ?? 0).toLocaleString()].filter(Boolean).join(" · "),
		}));
		new ListPicker(this.app, `${this.axisName(axis)} 값 찾기 — PKM 폴더의 값 안에서`, items, (it) => {
			if (!this.session.filter.axes[axis].include.includes(it.value)) this.mutate((f) => toggleInclude(f, axis, it.value));
		}).open();
	}

	// ── 가운데: 걸린 조건 · 함께 쓰인 값 · 목록 ─────────────

	private chip(parent: HTMLElement, cls: string, label: string, onRemove: (() => void) | null, onLabel?: (e: MouseEvent) => void, title?: string): HTMLElement {
		const el = parent.createSpan({ cls: `a4p-hub-chip ${cls}`.trim() });
		const text = el.createSpan({ cls: "a4p-hub-chip-label", text: displayValue(label) });
		if (title) text.title = title;
		if (onLabel) {
			text.addClass("is-link");
			text.addEventListener("click", (e) => onLabel(e));
		}
		if (onRemove) {
			const x = el.createSpan({ cls: "a4p-hub-chip-x", text: "×" });
			x.title = "조건에서 빼기";
			x.addEventListener("click", (e) => {
				e.stopPropagation();
				onRemove();
			});
		}
		return el;
	}

	private renderActive(): void {
		const el = this.activeEl;
		el.empty();
		const f = this.session.filter;
		const res = this.result;
		if (!res) return;
		// 조건이 걸려 있으면 이 줄이 「지금 조건」 — 아래 「함께 쓰인 값」(더 좁힐 후보)과 한눈에 갈리게 크고 진하게 그린다
		const filtered = !isEmptyFilter(f);
		el.toggleClass("has-filter", filtered);
		if (filtered) el.createSpan({ cls: "a4p-hub-rowlabel", text: "지금 조건" });
		const chips = el.createDiv({ cls: "a4p-hub-chips" });
		if (f.scope) {
			const scope = f.scope;
			const chip = this.chip(chips, "is-folder is-scope", `📂 ${scope.label}`, () => this.mutate((x) => (x.scope = null)));
			chip.title = [...scope.folders.map((d) => `폴더: ${d || "볼트 전체"}`), scope.files.length > 0 ? `노트 ${scope.files.length.toLocaleString()}개` : ""].filter(Boolean).join("\n");
		}
		for (const axis of AXES) {
			for (const v of f.axes[axis].include) {
				const entry = findEntry(this.store.taxonomy, v);
				const note = entry?.path ? this.app.vault.getAbstractFileByPath(entry.path) : null;
				this.chip(
					chips,
					`is-${axis}`,
					v === EMPTY ? `${this.axisName(axis)} 없음` : v,
					() => this.mutate((x) => toggleInclude(x, axis, v)),
					note instanceof TFile ? () => this.preview.open(note) : undefined,
					note instanceof TFile ? "값 노트 보기" : undefined,
				);
			}
			for (const v of f.axes[axis].exclude) {
				this.chip(chips, `is-${axis} is-off`, v === EMPTY ? `${this.axisName(axis)} 없음` : v, () => this.mutate((x) => toggleExclude(x, axis, v)), undefined, "빼고 보는 값");
			}
		}
		for (const t of f.tags) this.chip(chips, "is-tag", `#${t}`, () => this.mutate((x) => toggleTag(x, t)));
		for (const d of f.folders) this.chip(chips, "is-folder", `📁 ${d || "볼트 맨 위"}`, () => this.mutate((x) => toggleFolder(x, d)));
		for (const y of f.years) this.chip(chips, "is-folder", `🗓 ${y}`, () => this.mutate((x) => toggleYear(x, y)));
		if (f.text.trim()) {
			this.chip(chips, "is-text", `「${f.text.trim()}」`, () => {
				this.inputEl.value = "";
				this.applyText("");
			});
		}
		if (f.issue) this.chip(chips, "is-issue", `점검: ${ISSUE_LABEL[f.issue]}`, () => this.mutate((x) => (x.issue = null)));
		if (activeCount(f) > 1) {
			const clear = chips.createSpan({ cls: "a4p-hub-clear", text: "모두 지우기" });
			clear.addEventListener("click", () => {
				this.inputEl.value = "";
				this.mutate((x) => Object.assign(x, emptyFilter()));
			});
		}
		if (isEmptyFilter(f)) chips.createSpan({ cls: "a4p-hub-hint", text: "왼쪽에서 값을 고르면 조합으로 좁혀집니다" });
		const total = res.scanned;
		el.createSpan({
			cls: "a4p-hub-count",
			text: res.hits.length === total ? `노트 ${total.toLocaleString()}` : `노트 ${res.hits.length.toLocaleString()} / ${total.toLocaleString()}`,
		});
	}

	private renderCo(): void {
		const el = this.coEl;
		el.empty();
		const res = this.result;
		if (!res || res.co.length === 0 || isEmptyFilter(this.session.filter) || res.hits.length < 2) return;
		const label = el.createSpan({ cls: "a4p-hub-rowlabel a4p-hub-co-label", text: "함께 쓰인 값" });
		label.title = "지금 결과의 노트들이 함께 가진 값 — 누르면 조건에 더해 더 좁힙니다";
		const chips = el.createDiv({ cls: "a4p-hub-chips" });
		// 좁은 칸에서 목록을 밀어내지 않게 처음에는 몇 개만 — 나머지는 「+N」으로 펼친다
		const expanded = this.session.expanded.has("co");
		const visible = expanded ? res.co : res.co.slice(0, CO_VISIBLE);
		for (const c of visible) {
			const chip = this.chip(chips, `is-${c.axis} is-co`, c.value, null, () => this.mutate((f) => toggleInclude(f, c.axis, c.value)), "누르면 조건에 더하기");
			chip.createSpan({ cls: "a4p-hub-chip-n", text: String(c.count) });
		}
		if (res.co.length > CO_VISIBLE) {
			const more = chips.createSpan({ cls: "a4p-hub-clear", text: expanded ? "접기" : `+${res.co.length - CO_VISIBLE}` });
			more.title = expanded ? "함께 쓰인 값 접기" : "함께 쓰인 값 더 보기";
			more.addEventListener("click", () => {
				if (expanded) this.session.expanded.delete("co");
				else this.session.expanded.add("co");
				this.renderCo();
			});
		}
	}

	private renderList(atLeast: number): void {
		const el = this.listEl;
		el.empty();
		this.rendered = 0;
		el.toggleClass("is-detail", this.session.detail);
		el.toggleClass("has-why", this.session.detail && !!this.session.filter.issue);
		if (this.sorted.length === 0) {
			const box = el.createDiv({ cls: "a4p-hub-empty" });
			if (this.store.index.size === 0) {
				box.setText("볼트에서 읽은 노트가 없습니다. 설정의 「빼고 볼 폴더」를 확인해 주세요.");
				return;
			}
			if (this.store.index.listWord().length === 0) {
				box.createEl("strong", { text: "WORD 값이 붙은 노트가 아직 없습니다" });
				box.createEl("p", { text: `노트 머리말(속성)의 ${Object.values(this.plugin.settings.props).slice(0, 4).join(" · ")} 칸에 값 노트 링크를 적으면 여기에 나타납니다.` });
				return;
			}
			box.createEl("strong", { text: "조건에 맞는 노트가 없습니다" });
			if (!isEmptyFilter(this.session.filter)) {
				const btn = box.createEl("button", { text: "조건 지우기" });
				btn.addEventListener("click", () => {
					this.inputEl.value = "";
					this.mutate((x) => Object.assign(x, emptyFilter()));
				});
			}
			return;
		}
		if (this.session.detail) this.colHead();
		this.appendRows(Math.max(ROW_CHUNK, atLeast));
	}

	private appendRows(n: number): void {
		const el = this.listEl;
		el.querySelector(".a4p-hub-rest")?.remove();
		const end = Math.min(this.sorted.length, this.rendered + n);
		const frag = document.createDocumentFragment();
		for (let i = this.rendered; i < end; i++) frag.appendChild(this.rowEl(this.sorted[i]));
		el.appendChild(frag);
		this.rendered = end;
		if (end < this.sorted.length) {
			el.createDiv({ cls: "a4p-hub-rest", text: `아래로 내리면 ${(this.sorted.length - end).toLocaleString()}개가 이어서 보입니다` });
		}
		this.preview.syncActive();
		this.syncCursor();
	}

	private rowEl(rec: NoteRecord): HTMLElement {
		const tax = this.store.taxonomy;
		const row = createDiv({ cls: "a4p-hub-row" });
		row.dataset.path = rec.path;
		const on = this.selected.has(rec.path);
		row.toggleClass("is-checked", on);
		const cb = row.createSpan({ cls: "a4p-hub-cb" });
		cb.title = `고르기 — 여러 노트를 한 번에 고칠 때 (${KEY.shift}+클릭: 사이를 모두 · 스페이스: 지금 줄)`;
		row.createSpan({ cls: rec.dateGuessed ? "a4p-hub-date is-guess" : "a4p-hub-date", text: shortDate(rec.date) }).title = rec.dateGuessed
			? "파일 이름과 속성에 날짜가 없어 마지막으로 고친 날을 보여 줍니다"
			: rec.date;

		const w = rec.values.W;
		const wEl = row.createSpan({ cls: "a4p-hub-wpill" });
		if (w.length > 0) {
			const e = tax.byValue.W.get(w[0]) ?? tax.groupEntries.get(w[0]);
			const short = e?.code ?? Array.from(e?.bare ?? w[0]).slice(0, 6).join("");
			wEl.setText(w.length > 1 ? `${short} +${w.length - 1}` : short);
			wEl.title = w.join(" · ");
		} else {
			wEl.addClass("is-none");
			wEl.setText("–");
		}

		const title = row.createSpan({ cls: "a4p-hub-title", text: displayTitle(rec.title) });
		title.title = rec.path;
		if (this.session.detail) this.rowCells(row, rec);

		const r = rec.values.R[0];
		const rEl = row.createSpan({ cls: "a4p-hub-rpill" });
		if (r) {
			const e = tax.byValue.R.get(r);
			rEl.setText(e?.bare ?? r);
			rEl.dataset.order = String(e ? tax.entries.R.indexOf(e) : 9);
		} else {
			rEl.addClass("is-none");
		}
		// 마우스를 올리면 줄 끝에 나타난다 — 그 줄 하나를 휴지통으로
		const del = row.createSpan({ cls: "a4p-hub-rowdel" });
		setIcon(del, "trash-2");
		del.title = "이 노트를 휴지통으로 (영구 삭제 아님 · 옮긴 뒤 되살릴 수 있습니다)";
		return row;
	}

	/**
	 * 줄의 속성 칸들 — 폴더 · Outcome · D · 태그를 저마다 제 칸에(줄마다 같은 자리에 와야 세로로 훑어 읽힌다).
	 * 점검으로 모은 목록이면 제목 바로 뒤에 「걸린 까닭」 칸이 하나 더 선다.
	 * 값이 없는 칸도 빈 칸으로 만든다 — 빼면 뒤 칸들이 앞으로 당겨져 줄이 어긋난다.
	 */
	private rowCells(row: HTMLElement, rec: NoteRecord): void {
		const tax = this.store.taxonomy;
		// 칸은 줄 높이를 꽉 채우고(바탕 띠가 위아래로 이어지게) 글자는 안쪽 span에 둔다(넘치면 말줄임)
		const cell = (kind: string, text: string, title: string): HTMLElement => {
			const el = row.createSpan({ cls: `a4p-hub-c a4p-hub-c-${kind}` });
			if (title) el.title = title;
			return el.createSpan({ cls: "a4p-hub-c-t", text });
		};
		const issue = this.session.filter.issue;
		if (issue) {
			const parts = issueDetail(rec, issue, tax, this.plugin.settings.rules).map((d) => [d.axis ? this.axisName(d.axis) : "", d.text].filter(Boolean).join(" "));
			const text = issue === "noWord" ? (parts.length > 0 || !rec.anyWord ? "값 없음" : "") : parts.length > 2 ? `${parts.slice(0, 2).join(" · ")} +${parts.length - 2}` : parts.join(" · ");
			cell("why", text, text ? `${ISSUE_LABEL[issue]} — ${parts.join(" · ") || text}` : "");
		}
		// 폴더: 길면 앞을 줄이고 끝(노트가 든 폴더)이 보이게 — 전체 경로는 마우스를 올리면
		const path = cell("path", "", rec.path);
		path.addClass("a4p-hub-c-tail");
		path.createEl("bdi", { text: rec.folder || "볼트 맨 위" });
		const bare = (axis: AxisId, v: string) => tax.byValue[axis].get(v)?.bare ?? v;
		const some = (list: string[], max: number) => (list.length > max ? `${list.slice(0, max).join(" · ")} +${list.length - max}` : list.join(" · "));
		const o = [...rec.values.O.map((v) => bare("O", v)), ...rec.plain.O];
		cell("o", some(o, 2), o.length > 0 ? `${this.axisName("O")}: ${o.join(" · ")}` : "");
		const d = [...rec.values.D.map((v) => bare("D", v)), ...rec.plain.D];
		cell("d", some(d, 3), d.length > 0 ? `${this.axisName("D")}: ${d.join(" · ")}` : "");
		const tags = rec.tags.map((t) => `#${t}`);
		cell("tags", some(tags, 3), tags.join(" "));
	}

	/** 목록 맨 위의 칸 이름 줄 — 줄과 같은 칸 나눔을 쓴다(목록 안에 두어 스크롤 막대 폭만큼 어긋나지 않게) */
	private colHead(): void {
		const head = this.listEl.createDiv({ cls: "a4p-hub-colhead" });
		const col = (cls: string, text: string) => head.createSpan({ cls, text });
		col("", "");
		col("", "날짜");
		col("a4p-hub-wcol", "영역");
		col("", "제목");
		if (this.session.filter.issue) col("a4p-hub-c a4p-hub-c-why", "걸린 까닭");
		col("a4p-hub-c a4p-hub-c-path", "폴더");
		col("a4p-hub-c a4p-hub-c-o", this.axisName("O"));
		col("a4p-hub-c a4p-hub-c-d", this.axisName("D"));
		col("a4p-hub-c a4p-hub-c-tags", "태그");
		col("", "단계");
	}

	private rowRecord(e: Event): NoteRecord | null {
		const row = (e.target as HTMLElement).closest<HTMLElement>(".a4p-hub-row");
		const path = row?.dataset.path;
		return path ? (this.sorted.find((r) => r.path === path) ?? null) : null;
	}

	private onRowClick(e: MouseEvent): void {
		const row = (e.target as HTMLElement).closest<HTMLElement>(".a4p-hub-row");
		const rec = this.rowRecord(e);
		if (!row || !rec) return;
		if (this.cbHandled) {
			// 네모 칸은 누르는 순간(mousedown) 이미 처리했다
			this.cbHandled = false;
			return;
		}
		if ((e.target as HTMLElement).closest(".a4p-hub-cb")) {
			this.toggleCheck(rec.path, e.shiftKey);
			return;
		}
		if ((e.target as HTMLElement).closest(".a4p-hub-rowdel")) {
			// 두 번 누르기의 둘째 클릭은 넘긴다 — 줄이 당겨 올라와 다음 노트까지 옮기지 않게
			if (e.detail <= 1) this.trashPaths([rec.path]);
			return;
		}
		if (e.metaKey || e.ctrlKey) {
			this.openPath(rec.path);
			return;
		}
		this.cursor = rec.path;
		this.syncCursor();
		const file = this.app.vault.getAbstractFileByPath(rec.path);
		if (file instanceof TFile) this.preview.open(file, row);
	}

	private syncCursor(): void {
		this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-row").forEach((row) => row.toggleClass("is-cursor", row.dataset.path === this.cursor));
	}

	private cursorRow(): HTMLElement | null {
		if (!this.cursor) return null;
		return Array.from(this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-row")).find((row) => row.dataset.path === this.cursor) ?? null;
	}

	/** 줄 우클릭 — 열기 · 이름 바꾸기 · 고르기 · 휴지통으로 */
	private rowMenu(e: MouseEvent): void {
		const rec = this.rowRecord(e);
		if (!rec) return;
		e.preventDefault();
		this.cursor = rec.path;
		this.syncCursor();
		const picked = this.selected.has(rec.path);
		const many = picked && this.selected.size > 1;
		const menu = new Menu().setUseNativeMenu(false);
		menu.addItem((it) => it.setTitle("새 탭으로 열기").setIcon("file-text").onClick(() => this.openPath(rec.path)));
		menu.addItem((it) => it.setTitle("이름 바꾸기… (F2)").setIcon("pencil").onClick(() => this.plugin.actions.renameNote(rec.path)));
		menu.addItem((it) =>
			it
				.setTitle(picked ? "고르기 풀기" : "고르기")
				.setIcon("check-square")
				.onClick(() => this.toggleCheck(rec.path, false)),
		);
		menu.addSeparator();
		menu.addItem((it) =>
			it
				.setTitle(many ? `고른 ${this.selected.size.toLocaleString()}개를 휴지통으로…` : "휴지통으로 (영구 삭제 아님)")
				.setIcon("trash-2")
				.setWarning(true)
				.onClick(() => this.trashPaths(many ? this.selectedRecords().map((r) => r.path) : [rec.path])),
		);
		menu.showAtMouseEvent(e);
	}

	// ── 오른쪽: 미리보기의 속성 칸 ─────────────────────────

	private recordOf(file: TFile): NoteRecord {
		return (
			this.store.index.get(file.path.normalize("NFC")) ??
			buildRecord(
				{
					path: file.path,
					basename: file.basename,
					mtime: file.stat.mtime,
					ctime: file.stat.ctime,
					frontmatter: this.app.metadataCache.getFileCache(file)?.frontmatter as Frontmatter | undefined,
				},
				this.plugin.settings.props,
			)
		);
	}

	/** 미리보기 위 속성 칸 — 칩이 곧 머리말이다. × 빼기 · + 더하기 · 눌러서 좁히기 */
	private renderProps(el: HTMLElement, file: TFile): void {
		const rec = this.recordOf(file);
		const filter = this.session.filter;
		const actions = this.plugin.actions;
		const path = file.path;
		const edit = (ops: EditOp[], label: string) => void actions.now(path, ops, label);
		// 값 노트 자신(PKM 폴더)과 빼고 보는 폴더의 노트는 여기서 고치지 않는다 — 보기만
		const editable = this.store.inScope(path.normalize("NFC"));

		for (const axis of AXES) {
			if (!editable && rec.values[axis].length === 0 && rec.plain[axis].length === 0) continue;
			const line = el.createDiv({ cls: "a4p-hub-pr" });
			line.createSpan({ cls: "a4p-hub-pr-key", text: this.axisName(axis) });
			const chips = line.createDiv({ cls: "a4p-hub-chips" });
			for (const v of rec.values[axis]) {
				const known = actions.isKnown(axis, v);
				const on = filter.axes[axis].include.includes(v);
				const chip = this.chip(
					chips,
					`is-${axis}${known ? (offCanon(this.store.taxonomy.canon, axis, v) ? " is-offlist" : "") : " is-unknown"}`,
					v,
					editable ? () => edit([{ kind: "remove", axis, value: v }], `${v} 빼기`) : null,
					known || !editable ? () => this.mutate((f) => toggleInclude(f, axis, v)) : (e) => this.fixMenu(e, path, axis, v, false),
					known ? (offCanon(this.store.taxonomy.canon, axis, v) ? "속성값 대시보드에 없는 값 — 누르면 이 값으로 좁히기" : on ? "조건에서 빼기" : "이 값으로 좁히기") : editable ? "PKM 폴더에 값 노트가 없는 값 — 누르면 고칠 방법" : "PKM 폴더에 값 노트가 없는 값",
				);
				chip.toggleClass("is-on", on);
				const x = chip.querySelector<HTMLElement>(".a4p-hub-chip-x");
				if (x) x.title = "이 노트에서 빼기";
			}
			for (const p of rec.plain[axis]) {
				const chip = this.chip(
					chips,
					"is-plain",
					p,
					editable ? () => edit([{ kind: "remove", axis, value: p }], `${p} 빼기`) : null,
					editable ? (e) => this.fixMenu(e, path, axis, p, true) : undefined,
					editable ? "링크가 아닌 글로 적힌 값 — 누르면 고칠 방법" : "링크가 아닌 글로 적힌 값",
				);
				const x = chip.querySelector<HTMLElement>(".a4p-hub-chip-x");
				if (x) x.title = "이 노트에서 빼기";
			}
			if (!editable) continue;
			const single = axis === "R";
			const has = rec.values[axis].length + rec.plain[axis].length > 0;
			const add = chips.createSpan({ cls: "a4p-hub-add", text: single && has ? "바꾸기" : "+" });
			add.title = single ? "단계 고르기" : `${this.axisName(axis)} 값 더하기 — PKM 폴더의 값 안에서`;
			add.addEventListener("click", () => actions.pickAdd(path, axis, rec.values[axis], () => undefined));
		}
		if (rec.tags.length > 0 || editable) {
			const line = el.createDiv({ cls: "a4p-hub-pr" });
			line.createSpan({ cls: "a4p-hub-pr-key", text: "태그" });
			const chips = line.createDiv({ cls: "a4p-hub-chips" });
			for (const t of rec.tags) {
				const on = filter.tags.includes(t);
				const chip = this.chip(
					chips,
					`is-tag${on ? " is-on" : ""}`,
					`#${t}`,
					editable ? () => edit([{ kind: "tagRemove", value: t }], `#${t} 빼기`) : null,
					() => this.mutate((f) => toggleTag(f, t)),
					on ? "조건에서 빼기" : "이 태그로 좁히기",
				);
				const x = chip.querySelector<HTMLElement>(".a4p-hub-chip-x");
				if (x) x.title = "이 노트에서 빼기";
			}
			if (editable) {
				const add = chips.createSpan({ cls: "a4p-hub-add", text: "+" });
				add.title = "태그 더하기 — 볼트에서 쓰는 태그 가운데 고르거나 새로 적습니다";
				add.addEventListener("click", () => actions.pickTag(path, rec.tags));
			}
		}
		if (editable && actions.canClassify) {
			const run = el.createEl("button", { cls: "a4p-hub-mode a4p-hub-pr-classify", text: "템플릿으로 분류" });
			run.title = "이 노트에 분류 템플릿을 돌려 제안을 받습니다(제안을 보고 적용)";
			run.tabIndex = -1;
			run.addEventListener("click", () => actions.classify([path]));
		}
	}

	/** 목록 밖 값 · 글자 값 칩을 눌렀을 때 — 가까운 값으로 바꾸기 · 링크로 바꾸기 · 빼기 */
	private fixMenu(e: MouseEvent, path: string, axis: AxisId, value: string, plain: boolean): void {
		const actions = this.plugin.actions;
		// 운영체제 차림표 대신 옵시디언 차림표로 — 긴 값 이름이 잘리지 않고 어느 기기에서나 같게 보인다
		const menu = new Menu().setUseNativeMenu(false);
		const exact = plain ? this.plugin.writer.context().resolvePlain?.(axis, value) : null;
		if (exact) {
			menu.addItem((it) =>
				it
					.setTitle(`링크로 바꾸기 → ${exact}`)
					.setIcon("link")
					.onClick(() => void actions.now(path, [{ kind: "replace", axis, from: value, to: exact }], `${value} → ${exact}`)),
			);
		}
		for (const s of actions.suggestions(axis, value)) {
			if (s.value === exact) continue;
			menu.addItem((it) =>
				it
					.setTitle(`가까운 값으로 → ${s.value}`)
					.setIcon("arrow-right")
					.onClick(() => void actions.now(path, [{ kind: "replace", axis, from: value, to: s.value }], `${value} → ${s.value}`)),
			);
		}
		menu.addItem((it) => it.setTitle("다른 값 고르기…").setIcon("list").onClick(() => actions.pickTarget(axis, value, [path])));
		menu.addSeparator();
		menu.addItem((it) =>
			it
				.setTitle("이 노트에서 빼기")
				.setIcon("x")
				.onClick(() => void actions.now(path, [{ kind: "remove", axis, value }], `${value} 빼기`)),
		);
		if (!plain) {
			menu.addItem((it) => it.setTitle("이 값으로 좁히기").setIcon("filter").onClick(() => this.mutate((f) => toggleInclude(f, axis, value))));
		}
		menu.showAtMouseEvent(e);
	}

	// ── 고르기 · 여러 노트 고치기 ───────────────────────────

	private toggleCheck(path: string, range: boolean): void {
		const turnOn = !this.selected.has(path);
		if (range && this.lastChecked && this.lastChecked !== path) {
			const a = this.sorted.findIndex((r) => r.path === this.lastChecked);
			const b = this.sorted.findIndex((r) => r.path === path);
			if (a >= 0 && b >= 0) {
				for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
					if (turnOn) this.selected.add(this.sorted[i].path);
					else this.selected.delete(this.sorted[i].path);
				}
			}
		} else if (turnOn) this.selected.add(path);
		else this.selected.delete(path);
		this.lastChecked = path;
		this.syncChecks();
		this.renderSel();
	}

	private syncChecks(): void {
		this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-row").forEach((row) => row.toggleClass("is-checked", this.selected.has(row.dataset.path ?? "")));
		this.rootEl.toggleClass("is-selecting", this.selected.size > 0);
		this.renderHead();
	}

	/** 목록 위 한 줄 — 모두 고르기 · 풀기 */
	private renderHead(): void {
		const el = this.headEl;
		el.empty();
		const total = this.sorted.length;
		if (total === 0 || this.session.view !== "list") return;
		const n = this.selected.size;
		const all = n >= total;
		const cb = el.createSpan({ cls: "a4p-hub-cb is-master" });
		cb.toggleClass("is-checked", all);
		cb.toggleClass("is-partial", n > 0 && !all);
		const label = el.createSpan({
			cls: "a4p-hub-listhead-label",
			text: n === 0 ? `모두 고르기 (${total.toLocaleString()}개)` : all ? `모두 골랐습니다 (${total.toLocaleString()}개) — 누르면 풀기` : `${n.toLocaleString()}개 고름 — 누르면 모두 고르기`,
		});
		const toggle = () => {
			if (all) this.clearChecks();
			else this.checkAll();
		};
		cb.title = all ? "고르기 풀기 (Esc)" : `결과를 모두 고르기 (${KEY.mod}+A)`;
		cb.addEventListener("click", toggle);
		label.addEventListener("click", toggle);
		if (n > 0 && !all) {
			const none = el.createSpan({ cls: "a4p-hub-clear", text: "풀기" });
			none.title = "고르기 풀기 (Esc)";
			none.addEventListener("click", () => this.clearChecks());
		}
		el.createSpan({ cls: "a4p-hub-listhead-hint", text: `네모 칸을 끌면 여러 줄 · ${KEY.shift}+클릭은 사이를 모두 · Delete는 휴지통으로 · F2는 이름 바꾸기` });
		const detail = el.createSpan({ cls: "a4p-hub-clear a4p-hub-listhead-detail", text: this.session.detail ? "제목만 보기" : "폴더 · 값도 보기" });
		detail.title = this.session.detail ? "폴더 · 값 · 태그 칸을 접고 제목을 넓게 봅니다" : "줄마다 폴더 · Outcome · D · 태그를 칸을 맞춰 함께 보입니다";
		detail.addEventListener("click", () => {
			this.session.detail = !this.session.detail;
			this.plugin.saveSessionSoon();
			this.reload();
		});
	}

	private checkAll(): void {
		for (const r of this.sorted) this.selected.add(r.path);
		this.syncChecks();
		this.renderSel();
	}

	private clearChecks(): void {
		this.selected.clear();
		this.lastChecked = null;
		this.syncChecks();
		this.renderSel();
	}

	// ── 네모 칸 끌어서 고르기 ───────────────────────────────

	/** 줄 맨 앞의 네모 칸 자리(네모보다 조금 넓게)를 눌렀는가 */
	private checkZoneRow(e: MouseEvent): HTMLElement | null {
		const row = (e.target as HTMLElement).closest<HTMLElement>(".a4p-hub-row");
		if (!row) return null;
		if ((e.target as HTMLElement).closest(".a4p-hub-cb")) return row;
		return e.clientX - row.getBoundingClientRect().left < 32 ? row : null;
	}

	private onCheckDown(e: MouseEvent): void {
		if (e.button !== 0) return;
		const row = this.checkZoneRow(e);
		const path = row?.dataset.path;
		if (!row || !path) return;
		const index = this.sorted.findIndex((r) => r.path === path);
		if (index < 0) return;
		e.preventDefault();
		this.cbHandled = true;
		// 끌다가 다른 곳에서 놓으면 클릭이 오지 않는다 — 놓은 직후에 풀어, 다음 클릭을 삼키지 않게 한다
		window.addEventListener("mouseup", () => window.setTimeout(() => (this.cbHandled = false), 0), { capture: true, once: true });
		if (e.shiftKey && this.lastChecked && this.lastChecked !== path) {
			this.toggleCheck(path, true);
			return;
		}
		this.endDrag();
		const onMove = (ev: MouseEvent) => {
			if (!this.drag) return;
			this.drag.x = ev.clientX;
			this.drag.y = ev.clientY;
			this.dragTo();
		};
		const onUp = () => this.endDrag();
		this.dragOff = () => {
			window.removeEventListener("mousemove", onMove, true);
			window.removeEventListener("mouseup", onUp, true);
		};
		window.addEventListener("mousemove", onMove, true);
		window.addEventListener("mouseup", onUp, true);
		this.drag = {
			on: !this.selected.has(path),
			start: index,
			base: new Set(this.selected),
			x: e.clientX,
			y: e.clientY,
			// 목록 위아래 끝에 대고 있으면 저절로 넘어간다
			timer: window.setInterval(() => this.dragScroll(), 40),
		};
		this.rootEl.addClass("is-dragsel");
		this.applyDrag(index);
	}

	private dragOff: (() => void) | null = null;

	/** 끌기 시작한 줄부터 지금 줄까지를 한 번에 켜거나 끈다 — 빨리 끌어도 사이 줄이 빠지지 않는다 */
	private applyDrag(index: number): void {
		const d = this.drag;
		if (!d) return;
		const next = new Set(d.base);
		for (let i = Math.min(d.start, index); i <= Math.max(d.start, index); i++) {
			const p = this.sorted[i]?.path;
			if (!p) continue;
			if (d.on) next.add(p);
			else next.delete(p);
		}
		this.selected = next;
		this.lastChecked = this.sorted[index]?.path ?? this.lastChecked;
		this.syncChecks();
	}

	private dragTo(): void {
		const d = this.drag;
		if (!d) return;
		const box = this.listEl.getBoundingClientRect();
		const y = Math.min(box.bottom - 2, Math.max(box.top + 2, d.y));
		const hit = document.elementFromPoint(box.left + 24, y) as HTMLElement | null;
		const row = hit?.closest<HTMLElement>(".a4p-hub-row");
		const path = row?.dataset.path;
		if (!path) return;
		const index = this.sorted.findIndex((r) => r.path === path);
		if (index >= 0) this.applyDrag(index);
	}

	private dragScroll(): void {
		const d = this.drag;
		if (!d) return;
		const box = this.listEl.getBoundingClientRect();
		const edge = 28;
		if (d.y < box.top + edge) this.listEl.scrollTop -= 22;
		else if (d.y > box.bottom - edge) this.listEl.scrollTop += 22;
		else return;
		this.dragTo();
	}

	private endDrag(): void {
		this.dragOff?.();
		this.dragOff = null;
		if (!this.drag) return;
		window.clearInterval(this.drag.timer);
		this.drag = null;
		this.rootEl?.removeClass("is-dragsel");
		this.renderSel();
	}

	private selectedRecords(): NoteRecord[] {
		return this.sorted.filter((r) => this.selected.has(r.path));
	}

	/** 목록 아래 줄 — 고른 노트에 한 번에 할 일 */
	private renderSel(): void {
		const el = this.selEl;
		el.empty();
		this.rootEl.toggleClass("is-selecting", this.selected.size > 0);
		if (this.selected.size === 0 || this.session.view !== "list") return;
		const actions = this.plugin.actions;
		const recs = () => this.selectedRecords();
		el.createEl("strong", { text: `${this.selected.size.toLocaleString()}개 고름` });
		const none = el.createSpan({ cls: "a4p-hub-clear", text: "풀기" });
		none.title = "고르기 풀기 (Esc)";
		none.addEventListener("click", () => this.clearChecks());
		const btn = (text: string, title: string, onClick: () => void) => {
			const b = el.createEl("button", { cls: "a4p-hub-selbtn", text });
			b.title = title;
			b.addEventListener("click", onClick);
		};
		// 막대에는 늘 쓰는 넷과 「더 보기」 — 휴지통은 오른쪽 끝에 따로 떼어서(값 고치는 단추와 붙어 있지 않게)
		btn("값 더하기", "고른 노트에 값 · 태그를 더합니다(여러 개를 한 번에)", () => actions.bulkAdd(recs()));
		btn("값 빼기", "고른 노트에서 값 · 태그를 뺍니다(여러 개를 한 번에)", () => actions.bulkRemove(recs()));
		btn("값 바꾸기", "고른 노트의 값 하나를 다른 값으로 바꿉니다", () => actions.bulkReplace(recs()));
		btn("단계 옮기기", "고른 노트의 Route를 정합니다", () => actions.bulkRoute(recs()));
		const more = el.createEl("button", { cls: "a4p-hub-selbtn a4p-hub-selmore", text: "더 보기 ▾" });
		more.title = "템플릿으로 분류 · 값 입히기 · 속성 고치기";
		more.addEventListener("click", (e) => this.selMenu(e, more));
		el.createSpan({ cls: "a4p-hub-selnote", text: "먼저 바뀔 내용을 보여 줍니다" });
		const n = this.selected.size;
		const trash = el.createEl("button", { cls: "a4p-hub-selbtn a4p-hub-seltrash" });
		setIcon(trash.createSpan({ cls: "a4p-hub-seltrash-icon" }), "trash-2");
		trash.createSpan({ text: "휴지통으로" });
		trash.title =
			n > 1
				? `고른 노트 ${n.toLocaleString()}개를 휴지통으로 (Delete) — 옮기기 전에 목록을 보여 줍니다 · 영구 삭제 아님`
				: "고른 노트를 휴지통으로 (Delete) — 영구 삭제 아님 · 옮긴 뒤 되살릴 수 있습니다";
		trash.addEventListener("click", () => this.trashPaths(recs().map((r) => r.path)));
	}

	/** 고른 줄 막대의 「더 보기」 — 가끔 쓰는 일 */
	private selMenu(e: MouseEvent, anchor: HTMLElement): void {
		const actions = this.plugin.actions;
		const recs = () => this.selectedRecords();
		const menu = new Menu().setUseNativeMenu(false);
		if (actions.canClassify) {
			menu.addItem((it) =>
				it
					.setTitle("템플릿으로 분류…")
					.setIcon("wand")
					.onClick(() => actions.classify(recs().map((r) => r.path))),
			);
		}
		menu.addItem((it) => it.setTitle("값 입히기… (기준 노트의 값을 고른 노트에)").setIcon("stamp").onClick(() => actions.imprint(recs())));
		menu.addItem((it) => it.setTitle("속성 고치기… (author · source 같은 다른 속성)").setIcon("list-plus").onClick(() => actions.editProps(recs())));
		// 키보드로 눌렀을 때(좌표 없음)는 단추 아래에 연다
		if (e.detail === 0) {
			const box = anchor.getBoundingClientRect();
			menu.showAtPosition({ x: box.left, y: box.bottom + 4 });
		} else menu.showAtMouseEvent(e);
	}

	/**
	 * 노트들을 휴지통으로 — 치운 뒤에는 바로 아래의 남는 줄로 옮겨 간다
	 * (미리보기로 읽으며 하나씩 치울 때 손이 끊기지 않게).
	 */
	private trashPaths(paths: string[]): void {
		if (paths.length === 0) return;
		const editing = this.preview.isEditing ? this.preview.file?.path : null;
		if (editing && paths.some((p) => nfc(p) === nfc(editing))) {
			this.plugin.notice("이 노트의 본문을 고치는 중입니다 — 저장하거나 취소한 뒤 옮겨 주세요.");
			return;
		}
		// 옮기는 동안 색인이 먼저 바뀌어 가리키던 줄을 잃는다 — 차례와 가리키던 줄을 미리 적어 둔다
		const order = this.sorted.map((r) => r.path);
		const cursor = this.cursor;
		this.plugin.actions.trashNotes(paths, (gone) => this.afterTrash(gone, order, cursor));
	}

	/** Delete — 고른 줄이 있으면 그 줄들, 없으면 미리보기에 보이는 노트, 그것도 없으면 가리키는 줄 */
	private trashCurrent(): void {
		if (this.session.view === "list" && this.selected.size > 0) {
			this.trashPaths(this.selectedRecords().map((r) => r.path));
			return;
		}
		const path = this.preview.file?.path ?? (this.session.view === "list" ? this.cursor : null);
		if (path) this.trashPaths([path]);
	}

	/** F2 — 미리보기에 보이는 노트, 없으면 가리키는 줄의 이름 바꾸기 */
	private renameCurrent(): void {
		const path = this.preview.file?.path ?? (this.session.view === "list" ? this.cursor : null);
		if (path) this.plugin.actions.renameNote(path);
	}

	/**
	 * 휴지통으로 옮긴 뒤 — 없어진 노트를 고른 줄에서 걷고, 가리키던 줄 · 미리보기는 바로 아래 남는 줄로 넘긴다
	 * (목록은 색인이 바뀌며 다시 그려진다).
	 */
	private afterTrash(gone: string[], order: string[] = [], cursorBefore: string | null = null): void {
		if (gone.length === 0) return;
		const set = new Set(gone.map(nfc));
		for (const path of set) this.selected.delete(path);
		if (this.lastChecked && set.has(this.lastChecked)) this.lastChecked = null;
		const rowKey = this.preview.rowKey ? nfc(this.preview.rowKey) : null;
		const from = cursorBefore && set.has(cursorBefore) ? cursorBefore : rowKey && set.has(rowKey) ? rowKey : null;
		const next = from ? pickNext(order, set, from) : null;
		// 옮기는 동안 다른 줄로 옮겨 갔으면 그대로 둔다
		if (from && (!this.cursor || set.has(this.cursor))) this.cursor = next;
		if (this.preview.isOpen) {
			if (rowKey && set.has(rowKey)) {
				const file = next ? this.app.vault.getAbstractFileByPath(next) : null;
				if (file instanceof TFile) this.preview.open(file, null);
				else this.preview.close();
			} else this.preview.forget(new Set([...gone, ...set]));
		}
		this.syncChecks();
		this.syncCursor();
		this.renderSel();
		// 단추를 눌러 옮겼으면 그 단추가 사라지며 키 입력이 길을 잃는다 — 목록으로 돌려 화살표 · Delete가 이어지게
		const active = document.activeElement;
		if (!active || active === document.body || !this.rootEl.contains(active)) this.listEl.focus({ preventScroll: true });
	}

	/** 큰 창을 닫기 전에 — 저장하지 않은 본문이 있으면 묻고 true(닫기를 멈춘다). then은 저장 · 버리기 뒤에 부른다 */
	holdClose(then: () => void): boolean {
		return this.preview?.holdLeave(then) ?? false;
	}

	/** 되살린 뒤 — 색인에 다시 잡히면 그 줄을 가리킨다 */
	afterRestore(back: string[]): void {
		if (back.length === 0) return;
		this.pendingCursor = { path: nfc(back[0]), until: Date.now() + 6000 };
	}

	/** 노트의 이름이 바뀌었을 때 — 가리키는 줄 · 고른 줄 · 미리보기가 새 경로를 따라간다(경로는 NFC로 받는다) */
	onRenamed(oldPath: string, newPath: string): void {
		if (this.cursor === oldPath) this.cursor = newPath;
		if (this.lastChecked === oldPath) this.lastChecked = newPath;
		if (this.selected.delete(oldPath)) this.selected.add(newPath);
		this.preview?.renamed(oldPath, newPath);
	}

	/** 위쪽 「되살리기」 단추 — 방금 휴지통으로 옮긴 노트가 있을 때만 보인다 */
	syncRestore(): void {
		const btn = this.restoreBtn;
		if (!btn) return;
		const n = this.plugin.actions.restorable;
		btn.toggle(n > 0);
		if (n === 0) return;
		btn.empty();
		setIcon(btn.createSpan({ cls: "a4p-hub-restore-icon" }), "archive-restore");
		btn.createSpan({ text: `되살리기 ${n.toLocaleString()}` });
		btn.title = `방금 휴지통으로 옮긴 노트 ${n.toLocaleString()}개를 제자리에 되살립니다`;
	}

	/** 되돌리기 단추 — 되돌릴 작업이 있을 때만 켠다 */
	async syncUndo(): Promise<void> {
		this.syncRestore();
		const last = await this.plugin.writer.last();
		if (!this.undoBtn) return;
		this.undoBtn.disabled = !last;
		this.undoBtn.toggleClass("is-off", !last);
		this.undoBtn.title = last ? `되돌리기 — ${last.label} (노트 ${last.items.length.toLocaleString()}개)` : "되돌릴 작업이 없습니다";
	}

	// ── 보기 전환: 목록 · 지도 · 교차표 · 흐름 ───────────────

	private setView(kind: ViewKind): void {
		if (this.session.view === kind) return;
		this.session.view = kind;
		this.renderView();
		this.renderHead();
		this.renderSel();
		// 다른 보기에 가 있는 동안 숨겨진 목록은 스크롤 자리를 잃는다 — 돌아오면 되돌린다
		if (kind === "list") this.listEl.scrollTop = this.seen.list;
	}

	private renderView(): void {
		const kind = this.session.view;
		this.rootEl.dataset.view = kind;
		this.segEl.querySelectorAll<HTMLElement>(".a4p-hub-segbtn").forEach((b) => b.toggleClass("is-on", b.dataset.view === kind));
		const el = this.viewEl;
		const top = el.scrollTop;
		el.className = "a4p-hub-viewbox";
		if (kind === "list" || !this.result) {
			el.empty();
			return;
		}
		const ctx = this.viewContext(this.result);
		if (kind === "map") renderMap(el, ctx);
		else if (kind === "cross") renderCross(el, ctx);
		else renderBoard(el, ctx);
		el.scrollTop = top;
	}

	private viewContext(result: QueryResult): ViewContext {
		const session = this.session;
		return {
			tax: this.store.taxonomy,
			result,
			sorted: this.sorted,
			filter: session.filter,
			axisName: (axis) => this.axisName(axis),
			toggleValue: (axis, value) => this.mutate((f) => toggleInclude(f, axis, value)),
			pickPair: (rowAxis, row, colAxis, col) => {
				session.view = "list";
				this.mutate((f) => {
					f.axes[rowAxis].include = [row];
					f.axes[rowAxis].exclude = [];
					f.axes[colAxis].include = [col];
					f.axes[colAxis].exclude = [];
				});
			},
			showList: (axis, value) => {
				session.view = "list";
				this.mutate((f) => {
					f.axes[axis].include = [value];
					f.axes[axis].exclude = [];
				});
			},
			openPreview: (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile) this.preview.open(file);
			},
			setRoute: (path, value) => void this.plugin.actions.now(path, [{ kind: "set", axis: "R", value }], `단계 → ${value}`),
			isExpanded: (key) => session.expanded.has(key),
			toggleExpanded: (key) => {
				if (session.expanded.has(key)) session.expanded.delete(key);
				else session.expanded.add(key);
				this.renderView();
			},
			cross: session.cross,
			setCross: (row, col) => {
				session.cross = { row, col };
				this.renderView();
			},
		};
	}

	// ── 저장한 보기 ────────────────────────────────────────

	private viewsMenu(e: MouseEvent): void {
		const settings = this.plugin.settings;
		const menu = new Menu().setUseNativeMenu(false);
		for (const v of settings.savedViews) {
			menu.addItem((it) =>
				it
					.setTitle(v.name)
					.setIcon("bookmark")
					.onClick(() => this.plugin.applyFilter(cloneFilter(v.filter))),
			);
		}
		if (settings.savedViews.length === 0) menu.addItem((it) => it.setTitle("저장한 보기가 없습니다").setDisabled(true));
		menu.addSeparator();
		menu.addItem((it) =>
			it
				.setTitle("지금 조건을 저장…")
				.setIcon("plus")
				.setDisabled(isEmptyFilter(this.session.filter))
				.onClick(() => this.saveView()),
		);
		for (const v of settings.savedViews) {
			menu.addItem((it) =>
				it
					.setTitle(`빼기: ${v.name}`)
					.setIcon("x")
					.onClick(async () => {
						settings.savedViews = settings.savedViews.filter((x) => x !== v);
						await this.plugin.saveSettings(false);
						this.plugin.notice(`저장한 보기에서 뺐습니다: ${v.name}`);
					}),
			);
		}
		menu.showAtMouseEvent(e);
	}

	private saveView(): void {
		const settings = this.plugin.settings;
		const filter = cloneFilter(this.session.filter);
		new NameModal(this.app, {
			title: "지금 조건을 저장",
			lines: ["이름을 붙여 두면 책갈피 단추나 명령 「저장한 보기 열기」로 다시 부를 수 있습니다."],
			initial: describeFilter(filter, this.store.taxonomy).slice(0, 60),
			cta: "저장",
			validate: (name) => (!name ? "이름을 적어 주세요." : settings.savedViews.some((v) => v.name === name) ? "같은 이름의 보기가 이미 있습니다." : null),
			onSubmit: async (name) => {
				settings.savedViews = [...settings.savedViews, { name, filter }];
				await this.plugin.saveSettings(false);
				this.plugin.notice(`보기를 저장했습니다: ${name}`);
			},
		}).open();
	}

	// ── 점검 ──────────────────────────────────────────────

	private renderHealth(): void {
		const el = this.healthEl;
		el.empty();
		this.healthBtn.toggleClass("is-on", this.session.healthOpen);
		if (!this.session.healthOpen || this.store.state !== "ready") return;
		const h = healthSummary(this.store.index.list(), this.store.taxonomy, this.plugin.settings.rules);
		const f = this.session.filter;
		const axisLine = (m: Record<AxisId, number>) =>
			AXES.filter((a) => m[a] > 0)
				.map((a) => `${this.axisName(a)} ${m[a].toLocaleString()}`)
				.join(" · ");

		const cards = el.createDiv({ cls: "a4p-hub-cards" });
		const card = (kind: IssueKind, detail: string, action?: { text: string; title: string; run: () => void }) => {
			const n = h.notes[kind];
			const c = cards.createDiv({ cls: "a4p-hub-card" });
			c.toggleClass("is-on", f.issue === kind);
			c.toggleClass("is-zero", n === 0);
			c.createDiv({ cls: "a4p-hub-card-n", text: n.toLocaleString() });
			c.createDiv({ cls: "a4p-hub-card-name", text: ISSUE_LABEL[kind] });
			if (detail) c.createDiv({ cls: "a4p-hub-card-detail", text: detail });
			c.title = n > 0 ? "누르면 이 노트들만 목록에 모읍니다" : "해당하는 노트가 없습니다";
			c.addEventListener("click", () => {
				if (n === 0 && f.issue !== kind) return;
				this.selected.clear();
				this.mutate((x) => (x.issue = x.issue === kind ? null : kind));
			});
			if (action && n > 0) {
				const b = c.createEl("button", { cls: "a4p-hub-card-btn", text: action.text });
				b.title = action.title;
				b.addEventListener("click", (e) => {
					e.stopPropagation();
					action.run();
				});
			}
		};

		card("plain", axisLine(h.plain), {
			text: "링크로 바꾸기",
			title: "PKM 폴더에 같은 이름의 값이 있는 글자만 링크로 바꿉니다(미리보기 먼저)",
			run: () => this.plugin.actions.linkify(this.store.index.list().filter((r) => AXES.some((a) => r.plain[a].length > 0))),
		});
		card("unknown", axisLine(h.unknown));
		// 속성값 대시보드를 정해 두었을 때만 — 대시보드(원래 분류 체계)에 없는 값을 가진 노트
		if (h.hasCanon) card("offList", axisLine(h.offList) || "대시보드와 모두 맞습니다");
		card("over", axisLine(h.over));
		card("emptyKey", axisLine(h.emptyKey));
		card(
			"noWord",
			"네 축 어디에도 값이 없는 노트",
			this.plugin.actions.canClassify
				? {
						text: "템플릿으로 분류",
						title: "값 없는 노트에 분류 템플릿을 돌려 제안을 받습니다(최근 노트부터 · 몇 개를 돌릴지 먼저 묻고, 제안을 보고 적용)",
						run: () =>
							this.plugin.actions.classify(
								this.store.index
									.list()
									.filter((r) => !r.anyWord)
									.sort((a, b) => b.date.localeCompare(a.date))
									.map((r) => r.path),
							),
					}
				: undefined,
		);

		this.renderUnknown(el, h);
		this.renderOffList(el, h);
		const unused = AXES.reduce((n, a) => n + h.unused[a].length, 0);
		if (unused > 0) {
			const line = el.createDiv({ cls: "a4p-hub-health-line" });
			line.createSpan({ text: `한 번도 안 쓴 값 ${unused}개 — ` });
			const show = line.createSpan({ cls: "a4p-hub-clear", text: "보기" });
			show.addEventListener("click", () => {
				const items: PickItem[] = AXES.flatMap((a) => h.unused[a].map((v) => ({ value: v, label: v, hint: this.axisName(a) })));
				new ListPicker(this.app, "한 번도 안 쓴 값 — 고르면 값 노트를 엽니다", items, (it) => {
					const entry = findEntry(this.store.taxonomy, it.value);
					const note = entry?.path ? this.app.vault.getAbstractFileByPath(entry.path) : null;
					if (note instanceof TFile) this.preview.open(note);
				}).open();
			});
		}
	}

	/** PKM 폴더에 없는데 쓰인 값 — 값마다 한 번에 다른 값으로 바꾼다 */
	private renderUnknown(el: HTMLElement, h: HealthSummary): void {
		const rows: { axis: AxisId; value: string; n: number }[] = [];
		for (const axis of AXES) for (const [value, n] of h.unknownValues[axis]) rows.push({ axis, value, n });
		if (rows.length === 0) return;
		rows.sort((a, b) => b.n - a.n);
		const box = el.createDiv({ cls: "a4p-hub-unknown" });
		box.createDiv({ cls: "a4p-hub-health-line", text: `PKM 폴더에 값 노트가 없는 값 ${rows.length}종 — 눌러서 한 번에 바꾸기` });
		const chips = box.createDiv({ cls: "a4p-hub-chips" });
		const expanded = this.session.expanded.has("unknown");
		for (const r of expanded ? rows : rows.slice(0, 10)) {
			const chip = this.chip(chips, `is-${r.axis} is-unknown`, r.value, null, () => {
				const paths = this.store.index
					.list()
					.filter((rec) => rec.values[r.axis].includes(r.value))
					.map((rec) => rec.path);
				this.plugin.actions.pickTarget(r.axis, r.value, paths);
			}, `${this.axisName(r.axis)} · 노트 ${r.n}개 — 누르면 바꿀 값을 고릅니다`);
			chip.createSpan({ cls: "a4p-hub-chip-n", text: String(r.n) });
		}
		if (rows.length > 10) {
			const more = chips.createSpan({ cls: "a4p-hub-clear", text: expanded ? "접기" : `+${rows.length - 10}` });
			more.addEventListener("click", () => {
				if (expanded) this.session.expanded.delete("unknown");
				else this.session.expanded.add("unknown");
				this.renderHealth();
			});
		}
	}

	/**
	 * 속성값 대시보드에 없는 값 — 원래 분류 체계에 없는데 노트에 쓰인 값(값마다 한 번에 바꾼다),
	 * 그리고 대시보드와 PKM 폴더의 값 노트가 서로 어긋난 곳.
	 */
	private renderOffList(el: HTMLElement, h: HealthSummary): void {
		if (!h.hasCanon) return;
		const rows: { axis: AxisId; value: string; n: number; plain: boolean }[] = [];
		for (const axis of AXES) for (const v of h.offValues[axis]) rows.push({ axis, value: v.value, n: v.count, plain: v.plain });
		if (rows.length > 0) {
			rows.sort((a, b) => b.n - a.n);
			const box = el.createDiv({ cls: "a4p-hub-unknown a4p-hub-offlist" });
			box.createDiv({ cls: "a4p-hub-health-line", text: `속성값 대시보드에 없는 값 ${rows.length}종 — 눌러서 대시보드의 값으로 한 번에 바꾸기` });
			const chips = box.createDiv({ cls: "a4p-hub-chips" });
			const expanded = this.session.expanded.has("offlist");
			for (const r of expanded ? rows : rows.slice(0, 12)) {
				const chip = this.chip(
					chips,
					`is-${r.axis} is-offlist${r.plain ? " is-plain" : ""}`,
					r.value,
					null,
					() => {
						const paths = this.store.index
							.list()
							.filter((rec) => (r.plain ? rec.plain[r.axis] : rec.values[r.axis]).includes(r.value))
							.map((rec) => rec.path);
						this.plugin.actions.pickTarget(r.axis, r.value, paths);
					},
					`${this.axisName(r.axis)} · 노트 ${r.n}개${r.plain ? " · 글자로 적힘" : ""} — 누르면 바꿀 값을 고릅니다`,
				);
				chip.createSpan({ cls: "a4p-hub-chip-n", text: String(r.n) });
			}
			if (rows.length > 12) {
				const more = chips.createSpan({ cls: "a4p-hub-clear", text: expanded ? "접기" : `+${rows.length - 12}` });
				more.addEventListener("click", () => {
					if (expanded) this.session.expanded.delete("offlist");
					else this.session.expanded.add("offlist");
					this.renderHealth();
				});
			}
		}
		// 대시보드 ↔ 값 노트
		const drift = (title: string, lists: Record<AxisId, string[]>, hint: string, open: boolean) => {
			const total = AXES.reduce((n, a) => n + lists[a].length, 0);
			if (total === 0) return;
			const line = el.createDiv({ cls: "a4p-hub-health-line" });
			line.createSpan({ text: `${title} ${total}개 — ` });
			const show = line.createSpan({ cls: "a4p-hub-clear", text: "보기" });
			show.addEventListener("click", () => {
				const items: PickItem[] = AXES.flatMap((a) => lists[a].map((v) => ({ value: v, label: v, hint: this.axisName(a) })));
				new ListPicker(this.app, `${title} — ${hint}`, items, (it) => {
					if (!open) return;
					const entry = findEntry(this.store.taxonomy, it.value);
					const note = entry?.path ? this.app.vault.getAbstractFileByPath(entry.path) : null;
					if (note instanceof TFile) this.preview.open(note);
				}).open();
			});
		};
		drift("값 노트는 있는데 대시보드에 없는 값", h.canonExtra, "고르면 값 노트를 엽니다", true);
		drift("대시보드에는 있는데 값 노트가 없는 값", h.canonMissing, "PKM 폴더에 값 노트를 만들어야 고르기 목록에 나옵니다", false);
	}

	// ── 동작 ──────────────────────────────────────────────

	private openNote(file: TFile): void {
		if (this.host.kind === "modal") this.host.close();
		void this.app.workspace.getLeaf("tab").openFile(file);
	}

	private openPath(path: string): void {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) this.openNote(file);
	}

	private onInput(): void {
		if (this.textTimer !== null) window.clearTimeout(this.textTimer);
		this.textTimer = window.setTimeout(() => {
			this.textTimer = null;
			// 치는 동안에는 이름 찾기만 — 「w:201」 같은 조각은 Enter를 눌러야 조건이 된다
			this.applyText(parseQuery(this.inputEl.value, this.store.taxonomy).text);
		}, 140);
	}

	private applyText(text: string): void {
		if (this.session.filter.text === text) return;
		this.mutate((f) => (f.text = text));
	}

	/** 찾기 칸의 「w:201 d:십자가 #태그」 조각을 조건으로 옮긴다. 옮긴 것이 있으면 true */
	private commitTokens(): boolean {
		const q = parseQuery(this.inputEl.value, this.store.taxonomy);
		if (q.adds.length === 0 && q.tags.length === 0) {
			if (q.unresolved.length > 0) this.plugin.notice(`맞는 값을 찾지 못했습니다: ${q.unresolved.join(" ")}`);
			return false;
		}
		this.inputEl.value = [...q.unresolved, q.text].filter(Boolean).join(" ");
		this.mutate((f) => {
			for (const a of q.adds) {
				const list = a.exclude ? f.axes[a.axis].exclude : f.axes[a.axis].include;
				if (list.includes(a.value)) continue;
				if (a.exclude) toggleExclude(f, a.axis, a.value);
				else toggleInclude(f, a.axis, a.value);
			}
			for (const t of q.tags) if (!f.tags.includes(t)) f.tags.push(t);
			f.text = q.text;
		});
		if (q.unresolved.length > 0) this.plugin.notice(`맞는 값을 찾지 못했습니다: ${q.unresolved.join(" ")}`);
		return true;
	}

	private onKey(e: KeyboardEvent): void {
		if (e.isComposing) return;
		const target = e.target as HTMLElement;
		const inInput = target === this.inputEl;
		const otherField = !inInput && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement);
		if (otherField) return;

		if (e.key === "Escape") {
			if (this.handleEscape(e)) {
				e.preventDefault();
				e.stopPropagation();
			}
			return;
		}
		if ((e.metaKey || e.ctrlKey) && (e.key === "a" || e.key === "A") && !inInput && this.session.view === "list" && this.sorted.length > 0) {
			e.preventDefault();
			this.checkAll();
			return;
		}
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			if (this.session.view !== "list") return;
			e.preventDefault();
			this.move(e.key === "ArrowDown" ? 1 : -1);
			return;
		}
		// Delete(맥은 ⌘⌫도) — 휴지통으로. 찾기 칸에 글자가 있으면 글자 지우기가 먼저다
		const delKey = e.key === "Delete" || (e.key === "Backspace" && (e.metaKey || e.ctrlKey));
		if (delKey && !e.altKey && !(inInput && this.inputEl.value)) {
			e.preventDefault();
			// 누르고 있어도 한 번만 — 줄줄이 옮기지 않게
			if (!e.repeat) this.trashCurrent();
			return;
		}
		if (e.key === "F2") {
			e.preventDefault();
			if (!e.repeat) this.renameCurrent();
			return;
		}
		// E — 미리보기에 보이는 노트의 본문 고치기(찾기 칸에서는 글자 그대로)
		if (e.code === "KeyE" && !inInput && !e.metaKey && !e.ctrlKey && !e.altKey && !(target instanceof HTMLButtonElement) && this.preview.isOpen && !this.preview.isEditing) {
			e.preventDefault();
			void this.preview.startEdit();
			return;
		}
		if (e.key === " " && !inInput && !(target instanceof HTMLButtonElement) && this.session.view === "list" && this.cursor) {
			e.preventDefault();
			this.toggleCheck(this.cursor, e.shiftKey);
			return;
		}
		if (e.key === "Enter") {
			if (target instanceof HTMLButtonElement) return;
			e.preventDefault();
			if (inInput && this.commitTokens()) return;
			if (this.cursor) this.openPath(this.cursor);
		}
	}

	/** 화살표 키 — 줄을 옮기며 미리보기도 따라간다 */
	private move(delta: number): void {
		if (this.sorted.length === 0) return;
		let i = this.cursor ? this.sorted.findIndex((r) => r.path === this.cursor) : -1;
		// 고른 줄이 없을 때 ↑는 「지금 그려 둔 마지막 줄」로 — 맨 끝으로 가면 결과 전체를 한꺼번에 그리느라 멈춘다
		i = i === -1 ? (delta > 0 ? 0 : Math.max(0, Math.min(this.rendered, this.sorted.length) - 1)) : Math.min(this.sorted.length - 1, Math.max(0, i + delta));
		while (i >= this.rendered && this.rendered < this.sorted.length) this.appendRows(ROW_CHUNK);
		const rec = this.sorted[i];
		this.cursor = rec.path;
		this.syncCursor();
		const row = Array.from(this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-row")).find((r) => r.dataset.path === rec.path);
		if (row) {
			const top = row.offsetTop - this.listEl.offsetTop;
			const headH = this.listEl.querySelector<HTMLElement>(".a4p-hub-colhead")?.offsetHeight ?? 0;
			if (top - headH < this.listEl.scrollTop) this.listEl.scrollTop = top - headH;
			else if (top + row.offsetHeight > this.listEl.scrollTop + this.listEl.clientHeight) this.listEl.scrollTop = top + row.offsetHeight - this.listEl.clientHeight;
		}
		const file = this.app.vault.getAbstractFileByPath(rec.path);
		if (file instanceof TFile) this.preview.open(file, row ?? null);
	}
}
