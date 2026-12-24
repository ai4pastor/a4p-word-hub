import { Component, Menu, Platform, setIcon, TFile } from "obsidian";
import { EditOp } from "./edit";
import { renderBoard, renderCross, renderMap, VIEW_LABEL, ViewContext, ViewKind } from "./hub-views";
import type WordHubPlugin from "./main";
import { offCanon } from "./dashboard";
import { addFavorite, dropRecent, FAVORITES_MAX, favoriteFilter, FavoriteLook, favoriteNameProblem, findFavorite, moveFavorite, moveFavoriteTo, removeFavorite, renameFavorite, replaceFavorite } from "./favorites";
import { snippetOf } from "./body-search";
import { FavModal } from "./fav-modal";
import { HelpModal } from "./help-modal";
import { NameModal } from "./name-modal";
import { linkList, shortDate } from "./note-meta";
import { ListPicker, PickItem } from "./picker";
import { backlinksOf, similarNotes } from "./related";
import { groupOfValue, valueRanks } from "./pick-groups";
import { PreviewPane, PreviewSnapshot } from "./preview-pane";
import {
	activeCount,
	addBody,
	addTitles,
	bodyKey,
	cloneFilter,
	compileFilter,
	describeFilter,
	EMPTY,
	emptyFilter,
	filterKey,
	filterParts,
	FilterState,
	healthSummary,
	HealthSummary,
	isEmptyFilter,
	issueDetail,
	IssueKind,
	matches,
	parseQuery,
	pickExclude,
	pickInclude,
	QueryResult,
	runQuery,
	searchesTitle,
	sortHits,
	SortKey,
	tidyFilter,
	toggleExclude,
	toggleFolder,
	toggleInclude,
	toggleTag,
	toggleYear,
} from "./query";
import { lastWord, suggest, Suggestion, SuggestSource } from "./suggest";
import { describeTaxonomy, findEntry } from "./taxonomy";
import { compareFolders, compareKo, displayValue, isNumberedFolder, nfc } from "./text";
import { pickNext } from "./trash-log";
import type { SavedView } from "./settings-data";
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
	/** 거꾸로 줄 세웠는가 — 목록의 칸 이름을 한 번 더 누르면 */
	sortReverse: boolean;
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

/** 스크롤해 내려갈 때 한 번에 더 그리는 줄 수 */
const ROW_CHUNK = 150;
/** 조건이 바뀌어 목록을 처음부터 그릴 때의 줄 수 — 화면에 보이는 만큼이면 된다(나머지는 내리면 이어 그린다). 값을 누를 때마다 150줄을 새로 짓지 않게 */
const ROW_FIRST = 60;
const TOP_VALUES = 12;
const TOP_TAGS = 10;
const TOP_FOLDERS = 8;
const TOP_YEARS = 6;
/** 「함께 쓰인 값」 — 축마다 한 줄에 처음 보일 개수 */
const CO_VISIBLE = 8;
/** D에서 고른 값 바로 아래에 펼치는 「함께 쓰인 값」 — 처음 보일 개수 */
const SUB_VALUES = 8;
/** 묶음으로 보이는 주제(D) 칸 맨 위의 「많이 쓰인 값」 지름길 수 */
const TOP_SHORTCUTS = 6;
/** 미리보기의 「이어진 노트」 — 링크한 노트 · 값이 겹치는 노트를 몇 줄까지 */
const REL_BACKLINKS = 12;
const REL_SIMILAR = 8;
const NARROW_PX = 980;
const COMPACT_PX = 680;

/** 키 하나로 분류 — 글쇠 자리(e.code) → 축. 한글 자판에서도 같은 자리다 */
const QUICK_KEYS: Record<string, AxisId | "tags"> = { KeyW: "W", KeyO: "O", KeyR: "R", KeyD: "D", KeyT: "tags" };

const SORT_LABEL: Record<SortKey, string> = { date: "날짜순", name: "이름순", mtime: "고친 순", folder: "폴더순", world: "영역순", route: "단계순" };

export class HubUI extends Component {
	private rootEl!: HTMLElement;
	private inputEl!: HTMLInputElement;
	private railEl!: HTMLElement;
	private midTopEl!: HTMLElement;
	/** 한 줄 맞춤을 마지막으로 한 폭 — 폭이 바뀔 때만 다시 맞춘다 */
	private fitWidth = 0;
	private favEl!: HTMLElement;
	private sortEl!: HTMLSelectElement;
	private backBtn!: HTMLButtonElement;
	private fwdBtn!: HTMLButtonElement;
	/** 찾기 칸의 글자를 「뒤로」에 마지막으로 적은 때 — 치는 동안 글자마다 쌓이지 않게 */
	private lastTextPush = 0;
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
	/** 찾기 칸에서 마지막으로 한 일이 글자 치기인가(↑↓로 줄을 옮기면 꺼진다) — Enter가 낱말을 걸지 노트를 열지 가른다 */
	private typedLast = false;
	/** 찾기 칸 아래의 값 추천 — 뜬 목록 · 가리키는 줄(-1 = 찾기 칸에 있음) · 볼트 전체에서 값이 쓰인 수(색인이 바뀌면 버린다) */
	private sugEl: HTMLElement | null = null;
	private sugItems: Suggestion[] = [];
	private sugAt = -1;
	private totals: Pick<SuggestSource, "axes" | "tags"> | null = null;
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
	/** 왼쪽에서 방금 누른 줄과 그때의 화면 자리 — 다시 그린 뒤에도 같은 자리에 오게 붙든다 */
	private pin: { key: string; top: number } | null = null;
	/** 끌고 있는 즐겨찾기 칩의 자리 · 끌고 있는 노트들(목록의 줄을 왼쪽 값으로 끌어다 놓을 때) */
	private favDrag: number | null = null;
	private dragPaths: string[] | null = null;
	/** 주제(D)를 마지막으로 누른 자리 — 위쪽 「많이 쓰인 값」(t)인지 묶음 안(m)인지. 「함께 쓰인 값」을 누른 쪽에 편다 */
	private coAt: "t" | "m" = "m";
	/** 대분류 줄을 한 번 누르기 직전의 모습 — 두 번 누르기로 밝혀지면 이 모습으로 되돌리고 펼침만 뒤집는다 */
	private groupUndo: { group: string; filter: FilterState; open: boolean; listTop: number; rendered: number; selected: Set<string>; cursor: string | null; at: number } | null = null;
	/** 색인 · 분류 체계가 그대로인 동안 다시 세지 않는 것들 — 점검 요약 · 즐겨찾기마다의 노트 수(둘 다 색인을 통째로 훑는다) */
	private fillFrame: number | null = null;
	/**
	 * 그려 둔 줄 — 노트 기록(NoteRecord)이 같은 것이면 다시 짓지 않고 그대로 쓴다. 색인은 바뀐 노트만 새 기록을 만들므로,
	 * 조건을 바꾸거나 노트 하나를 고쳐 목록을 다시 그릴 때 대부분의 줄은 그대로다. look = 줄 모양을 정하는 것들(바뀌면 모두 새로 짓는다)
	 */
	private rowPool: { look: unknown[]; rows: Map<NoteRecord, HTMLElement> } = { look: [], rows: new Map() };
	/** 찾기 칸이 본문을 찾는 중인가 — 「제목 / 본문」 단추. 켜면 Enter가 친 것을 본문 낱말(구절)로 건다 */
	private bodyMode = false;
	private modeBtn!: HTMLButtonElement;
	/** 본문을 읽는 중임을 알리는 줄 · 돌고 있는 읽기 · 읽는 동안 화면을 마지막으로 다시 그린 때 */
	private bodyEl!: HTMLElement;
	private bodyRun: Promise<void> | null = null;
	private bodyTick = 0;
	/** 찾기 칸의 낱말을 마지막으로 건 때 */
	private committedAt = 0;
	/** ↑↓를 누르고 있는 동안 미뤄 둔 미리보기 */
	private moveTimer: number | null = null;
	private healthCache: { stamp: unknown[]; rules: string; h: HealthSummary } | null = null;
	private favCache: { stamp: unknown[]; key: string; counts: number[] } | null = null;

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
		if (this.fillFrame !== null) window.cancelAnimationFrame(this.fillFrame);
		if (this.moveTimer !== null) window.clearTimeout(this.moveTimer);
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
		if (this.sugEl) {
			this.hideSuggest();
			return true;
		}
		// 아주 좁은 창에서 겹쳐 뜬 값 칸
		if (this.rootEl.hasClass("is-compact") && this.rootEl.hasClass("is-rail-open")) {
			this.rootEl.removeClass("is-rail-open");
			return true;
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

	/** 조건이 밖에서 바뀌었을 때(명령 · 즐겨찾기) */
	reload(): void {
		this.inputEl.value = this.session.filter.text;
		this.revealPicked();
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
		railBtn.title = "왼쪽 값 칸 여닫기 — 접으면 목록과 미리보기가 넓어집니다";
		railBtn.setAttribute("aria-label", "왼쪽 값 칸 여닫기");
		// 아주 좁은 창에서는 값 칸이 목록 위에 겹쳐 뜨고(평소 닫힘), 그보다 넓으면 옆에 있던 칸을 접는다(접은 것을 기억한다)
		railBtn.addEventListener("click", () => {
			if (this.rootEl.hasClass("is-compact")) {
				this.rootEl.toggleClass("is-rail-open", !this.rootEl.hasClass("is-rail-open"));
				return;
			}
			const off = !this.session.expanded.has("rail-off");
			if (off) this.session.expanded.add("rail-off");
			else this.session.expanded.delete("rail-off");
			this.rootEl.toggleClass("is-rail-off", off);
			this.plugin.saveSessionSoon();
		});
		this.rootEl.toggleClass("is-rail-off", this.session.expanded.has("rail-off"));

		// 조건 뒤로 / 앞으로 — 값을 눌러 가며 좁히다 잘못 눌렀을 때 한 걸음씩 되짚는다
		this.backBtn = top.createEl("button", { cls: "a4p-hub-icon a4p-hub-nav" });
		setIcon(this.backBtn, "arrow-left");
		this.backBtn.addEventListener("click", () => this.goHistory(-1));
		this.fwdBtn = top.createEl("button", { cls: "a4p-hub-icon a4p-hub-nav" });
		setIcon(this.fwdBtn, "arrow-right");
		this.fwdBtn.addEventListener("click", () => this.goHistory(1));
		this.syncNav();

		// 찾기 칸과 「제목 / 본문」 단추는 한 덩어리 — 좁은 창에서 줄이 바뀌어도 붙어 다닌다
		const qwrap = top.createDiv({ cls: "a4p-hub-qwrap" });
		this.inputEl = qwrap.createEl("input", { cls: "a4p-hub-q", type: "text" });
		this.modeBtn = qwrap.createEl("button", { cls: "a4p-hub-modebtn" });
		this.modeBtn.addEventListener("click", () => {
			this.bodyMode = !this.bodyMode;
			this.syncMode();
			// 본문을 찾는 동안에는 치는 글자로 제목을 좁히지 않는다
			if (this.bodyMode && this.session.filter.text) this.applyText("");
			else if (!this.bodyMode) this.onInput();
			this.inputEl.focus();
		});
		this.syncMode();
		// Tab — 친 낱말을 제목 낱말로 건다. 한글을 조합하는 중에도 받아야 해서(그때 화면의 키 처리는 건너뛴다) 찾기 칸에 따로 건다
		this.inputEl.addEventListener("keydown", (e) => this.onInputKey(e));
		// 다른 곳을 누르면 추천을 걷는다(추천 줄을 누르는 것은 mousedown에서 먼저 처리한다)
		this.inputEl.addEventListener("blur", () => window.setTimeout(() => this.hideSuggest(), 120));
		this.inputEl.spellcheck = false;
		this.inputEl.value = this.session.filter.text;
		this.inputEl.addEventListener("input", () => this.onInput());

		const sortEl = (this.sortEl = top.createEl("select", { cls: "dropdown a4p-hub-sort" }));
		for (const key of Object.keys(SORT_LABEL) as SortKey[]) sortEl.createEl("option", { value: key, text: SORT_LABEL[key] });
		sortEl.value = this.session.sort;
		sortEl.addEventListener("change", () => {
			this.session.sort = sortEl.value as SortKey;
			this.session.sortReverse = false;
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
		viewsBtn.title = "즐겨찾기 — 자주 쓰는 조합에 이름 붙여 두기";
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

		const helpBtn = top.createEl("button", { cls: "a4p-hub-icon a4p-hub-helpbtn", text: "?" });
		helpBtn.title = "도움말 — 키 · 마우스 · 손가락으로 할 수 있는 일 (?)";
		helpBtn.addEventListener("click", () => this.openHelp());

		const settingsBtn = top.createEl("button", { cls: "a4p-hub-icon" });
		setIcon(settingsBtn, "settings");
		settingsBtn.title = "WORD 허브 설정";
		settingsBtn.addEventListener("click", () => this.plugin.openSettings(this.host));

		const body = this.rootEl.createDiv({ cls: "a4p-hub-body" });
		this.railEl = body.createDiv({ cls: "a4p-hub-rail" });
		const mid = body.createDiv({ cls: "a4p-hub-mid" });
		// 위쪽 묶음(즐겨찾기 · 지금 조건 · 함께 쓰인 값 · 점검) — 높이에 한도를 두고 넘치면 이 안에서만 스크롤한다.
		// 한도가 없으면 조건을 여럿 걸었을 때 위쪽이 칸을 다 차지해 목록이 한두 줄만 남는다
		this.midTopEl = mid.createDiv({ cls: "a4p-hub-midtop" });
		this.favEl = this.midTopEl.createDiv({ cls: "a4p-hub-favs" });
		this.activeEl = this.midTopEl.createDiv({ cls: "a4p-hub-active" });
		this.coEl = this.midTopEl.createDiv({ cls: "a4p-hub-co" });
		this.healthEl = this.midTopEl.createDiv({ cls: "a4p-hub-health" });
		this.bodyEl = mid.createDiv({ cls: "a4p-hub-bodybusy" });
		this.bodyEl.hide();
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
				marks: () => this.session.filter.body.map(bodyKey).filter(Boolean),
				step: (delta) => this.move(delta),
				canStep: () => this.session.view === "list" && this.sorted.length > 1,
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
		// 줄 끝 휴지통 아이콘은 마우스가 올라온 줄에만 그린다
		this.listEl.addEventListener("mouseover", (e) => {
			const del = (e.target as HTMLElement).closest<HTMLElement>(".a4p-hub-row")?.querySelector<HTMLElement>(".a4p-hub-rowdel");
			if (del && !del.firstChild) setIcon(del, "trash-2");
		});
		this.listEl.addEventListener("auxclick", (e) => {
			if (e.button !== 1) return;
			const rec = this.rowRecord(e);
			if (rec) this.openPath(rec.path);
		});
		this.railEl.addEventListener("scroll", () => (this.seen.rail = this.railEl.scrollTop));
		// 겹쳐 뜬 값 칸(아주 좁은 창)은 바깥을 누르면 닫힌다
		mid.addEventListener("mousedown", () => {
			if (this.rootEl.hasClass("is-compact")) this.rootEl.removeClass("is-rail-open");
		});
		this.bindDrop();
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
			// 가운데 칸의 폭이 바뀌면(창 크기 · 미리보기 열고 닫기) 한 줄에 들어가는 칩 수가 달라진다
			const tw = this.midTopEl.clientWidth;
			if (tw > 0 && tw !== this.fitWidth) this.fitTop();
			// 창이 높아졌으면 처음 그린 줄로는 모자랄 수 있다
			this.fillSoon();
		});
		this.resizeObserver.observe(this.rootEl);
		this.resizeObserver.observe(this.midTopEl);
	}

	/** 찾기 칸의 안내 글 · 단추 글자를 지금 방식(제목 / 본문)에 맞춘다 */
	private syncMode(): void {
		const body = this.bodyMode;
		this.modeBtn.setText(body ? "본문" : "제목");
		this.modeBtn.toggleClass("is-body", body);
		this.modeBtn.title = body
			? "지금: 본문에서 찾기 — 낱말이나 구절을 치고 Enter를 누르면 노트의 글 안에 그것이 든 노트만 남습니다 · 누르면 제목 찾기로"
			: `지금: 제목에서 찾기 · 누르면 본문에서 찾기로(바꾸지 않고 ${KEY.shift}+Enter를 눌러도 본문에서 찾습니다)`;
		this.modeBtn.setAttribute("aria-label", body ? "본문에서 찾는 중 — 누르면 제목 찾기로" : "제목에서 찾는 중 — 누르면 본문 찾기로");
		this.inputEl.placeholder = body
			? "본문에 든 낱말 · 구절을 치고 Enter — 노트의 글 안에서 찾습니다"
			: "제목 낱말을 치고 Enter(또는 Tab) — 낱말을 더해 가며 좁히기 · 값 · 태그는 아래에 뜨면 ↓ Enter";
		this.inputEl.title = body
			? "노트의 글(본문) 안에 든 낱말이나 구절을 치고 Enter를 누르면 조건으로 걸립니다 — 띄어쓰기가 든 구절도 한 덩어리로 찾습니다(WORD 값이 없는 노트도 찾습니다)\n처음 한 번은 볼트의 노트를 모두 읽느라 조금 걸리고, 그 뒤로는 바로 나옵니다\n값이나 태그 이름의 일부를 치면 아래에 떠서 ↓ Enter로 조건에 겁니다"
			: `제목에 든 낱말을 치고 Enter나 Tab을 누르면 그 낱말이 조건으로 걸립니다 — 또 치고 누르면 두 낱말이 모두 제목에 든 노트로 좁혀집니다(WORD 값이 없는 노트도 찾습니다)\n낱말을 친 뒤 ↑↓로 줄을 고르고 Enter를 누르면 그 노트가 열립니다\n${KEY.shift}+Enter는 친 것을 본문에서 찾습니다(b:낱말 로 적어도 됩니다)\n값이나 태그 이름의 일부를 치면 아래에 떠서 ↓ Enter로 조건에 겁니다 · w:201 d:십자가 #태그 처럼 적고 Enter를 눌러도 됩니다\n빈 칸에서 ⌫ 는 마지막으로 건 낱말을 뺍니다`;
	}

	private openHelp(): void {
		new HelpModal(this.app, {
			dName: this.axisName("D"),
			routes: this.store.taxonomy.entries.R.map((e) => e.bare),
			locked: this.plugin.actions.locked,
		}).open();
	}

	// ── 시작 · 다시 읽기 ───────────────────────────────────

	private async start(force = false): Promise<void> {
		if (this.starting) return;
		if (!this.plugin.settings.pkmFolder) {
			this.renderSetup();
			return;
		}
		if (this.store.state === "ready" && !force) {
			this.revealPicked();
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
		this.revealPicked();
		this.refresh();
		this.restoreLast();
	}

	private onStoreChange(): void {
		this.totals = null;
		if (this.store.state !== "ready" || this.starting) return;
		this.refresh(true);
		if (this.preview.isOpen) this.preview.refreshProps();
		void this.syncUndo();
	}

	private message(text: string): void {
		this.railEl.empty();
		this.favEl.empty();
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
		// 왼쪽의 안쪽 스크롤 칸(「더 보기」로 펼친 목록)도 다시 그리면 맨 위로 돌아간다 — 자리를 적어 둔다
		const boxTops = new Map<string, number>();
		for (const b of Array.from(this.railEl.querySelectorAll<HTMLElement>(".a4p-hub-scroll[data-box]"))) boxTops.set(b.dataset.box ?? "", b.scrollTop);
		// 예전 판이 남긴 조건 · 밖에서 들어온 조건을 대분류 ↔ 하위 값 약속에 맞춘다(결과는 같다)
		if (tidyFilter(this.session.filter, this.store.taxonomy)) this.plugin.saveSessionSoon();

		const base = this.baseRecords();
		this.readBodies(base);
		const compiled = compileFilter(this.session.filter, this.store.taxonomy, this.plugin.settings.rules, (w) => this.plugin.body.get(w));
		this.result = runQuery(base, compiled);
		this.sorted = sortHits(this.result.hits, this.session.sort, { reverse: this.session.sortReverse, routeOrder: this.store.taxonomy.entries.R.map((e) => e.value) });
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
		this.renderFav();
		this.renderActive();
		this.renderCo();
		this.renderHealth();
		this.renderList(keepScroll ? before : 0);
		this.renderHead();
		this.renderSel();
		this.renderView();
		this.settleRail(railTop, boxTops);
		this.syncNav();
		if (keepScroll) this.listEl.scrollTop = listTop;
		if (reveal) this.cursorRow()?.scrollIntoView({ block: "nearest" });
	}

	/**
	 * 본문 낱말이 걸려 있으면 — 아직 읽지 않은 노트의 글을 읽게 한다. 읽는 대로 결과가 채워지고(그동안 드문드문 다시 그린다),
	 * 다 읽으면 한 번 더 그린다. 한 번 읽은 낱말은 기억해 두므로 조건을 더 걸거나 풀 때는 다시 읽지 않는다.
	 */
	private readBodies(records: NoteRecord[]): void {
		const words = this.session.filter.body.map(bodyKey).filter(Boolean);
		if (words.length === 0) {
			if (!this.bodyRun) this.showBodyBusy(null);
			return;
		}
		if (this.bodyRun) return;
		const finder = this.plugin.body;
		const paths = records.map((r) => r.path);
		if (finder.ready(words, paths)) {
			this.showBodyBusy(null);
			return;
		}
		this.showBodyBusy({ done: 0, total: 0 });
		this.bodyTick = Date.now();
		const run = finder.ensure(words, paths, (done, total) => {
			if (this.bodyRun !== run || !this.rootEl.isConnected) return;
			this.showBodyBusy({ done, total });
			// 읽는 동안에도 찾은 것부터 보인다
			if (Date.now() - this.bodyTick > 700) {
				this.bodyTick = Date.now();
				this.refresh(true);
			}
		});
		this.bodyRun = run;
		void run.then(() => {
			if (this.bodyRun !== run) return;
			this.bodyRun = null;
			this.showBodyBusy(null);
			if (this.rootEl.isConnected && this.store.state === "ready") this.refresh(true);
		});
	}

	private showBodyBusy(state: { done: number; total: number } | null): void {
		const el = this.bodyEl;
		if (!state) {
			el.hide();
			return;
		}
		el.show();
		el.setText(
			state.total > 0
				? `본문에서 찾는 중… ${state.done.toLocaleString()} / ${state.total.toLocaleString()} — 처음 한 번은 노트를 모두 읽느라 조금 걸립니다`
				: "본문에서 찾는 중…",
		);
	}

	/**
	 * 왼쪽 칸만 다시 그린다 — 접고 펴기 · 「더 보기」처럼 결과가 그대로인 일에 쓴다.
	 * 조회 · 정렬 · 목록은 건드리지 않는다(전체를 다시 그리면 노트가 많은 볼트에서 접을 때마다 굼뜨다).
	 */
	private rerail(): void {
		if (!this.result || this.store.state !== "ready") {
			this.refresh(true);
			return;
		}
		const railTop = this.railEl.scrollTop;
		const boxTops = new Map<string, number>();
		for (const b of Array.from(this.railEl.querySelectorAll<HTMLElement>(".a4p-hub-scroll[data-box]"))) boxTops.set(b.dataset.box ?? "", b.scrollTop);
		this.renderRail();
		this.settleRail(railTop, boxTops);
	}

	/**
	 * 왼쪽 칸을 다시 그린 뒤 — 스크롤 자리를 되돌리고, 방금 누른 줄이 누르기 전과 같은 화면 자리에 오게 맞춘다.
	 * 값을 누르면 위아래 줄의 숫자 · 펼침이 바뀌는데, 누른 줄이 손 밑에서 달아나면 다음 값을 다시 찾아야 한다.
	 */
	private settleRail(railTop: number, boxTops: Map<string, number>): void {
		const rail = this.railEl;
		for (const b of Array.from(rail.querySelectorAll<HTMLElement>(".a4p-hub-scroll[data-box]"))) {
			const top = boxTops.get(b.dataset.box ?? "");
			if (top) b.scrollTop = top;
		}
		rail.scrollTop = railTop;
		const pin = this.pin;
		this.pin = null;
		if (!pin) return;
		const rows = Array.from(rail.querySelectorAll<HTMLElement>("[data-key]"));
		// 같은 자리(본 목록 / 펼친 목록)의 줄을 먼저 찾고, 없으면 같은 값의 다른 줄
		const el = rows.find((r) => r.dataset.key === pin.key) ?? rows.find((r) => (r.dataset.key ?? "").slice(1) === pin.key.slice(1));
		if (!el) return;
		const drift = (): number => el.getBoundingClientRect().top - pin.top;
		const box = el.closest<HTMLElement>(".a4p-hub-scroll");
		if (box && Math.abs(drift()) >= 1) box.scrollTop += drift();
		if (Math.abs(drift()) >= 1) rail.scrollTop += drift();
		// 아래가 줄어들어 더 내릴 수 없으면 끝에 빈 자리를 잠시 둔다(다음에 다시 그릴 때 없어진다)
		const short = drift();
		if (short >= 1) {
			rail.createDiv({ cls: "a4p-hub-railpad" }).style.height = `${Math.ceil(short)}px`;
			rail.scrollTop += short;
		}
	}

	private pinTo(el: HTMLElement): void {
		const key = el.dataset.key;
		this.pin = key ? { key, top: el.getBoundingClientRect().top } : null;
	}

	/**
	 * 값을 고르거나(다시 누르면 풀기) 빼고 본다 — World는 대분류 ↔ 하위 값의 약속을 따른다(`pickInclude`).
	 * 고른 값이 보이게 그 대분류를 펼쳐 둔다. 그 뒤로 접고 펴는 것은 화살표가 정한다.
	 */
	private pick(axis: AxisId, value: string, exclude = false): void {
		const tax = this.store.taxonomy;
		this.mutate((f) => {
			if (exclude) pickExclude(f, axis, value, tax);
			else pickInclude(f, axis, value, tax);
			if (f.axes[axis].include.includes(value)) this.openGroupOf(axis, value);
		});
	}

	/** 펼쳐 둔 묶음을 기억하는 열쇠 — World는 이름 그대로(예전 판과 같게), 다른 축은 축 글자를 붙인다 */
	private openKey(axis: AxisId, group: string): string {
		return axis === "W" ? group : `${axis}|${group}`;
	}

	private openGroupOf(axis: AxisId, value: string): void {
		const tax = this.store.taxonomy;
		const group = tax.byValue[axis].get(value)?.group || (tax.groups[axis].includes(value) ? value : "");
		if (group) this.session.openGroups.add(this.openKey(axis, group));
	}

	/** 밖에서 들어온 조건(즐겨찾기 · 명령 · 다시 열기)에 든 값이 보이게 그 묶음(World 대분류 · 주제 묶음)을 펼친다 */
	private revealPicked(): void {
		if (this.store.state !== "ready") return;
		for (const axis of AXES) {
			const a = this.session.filter.axes[axis];
			for (const v of [...a.include, ...a.exclude]) this.openGroupOf(axis, v);
		}
	}

	/**
	 * 평소에는 WORD 값이 하나라도 있는 노트만 본다 — 값이 전혀 없는 노트가 목록과 숫자를 덮지 않게.
	 * 「값이 없는 노트」를 찾는 점검 때만 볼트 전체를 본다.
	 */
	private baseRecords(): NoteRecord[] {
		return this.recordsFor(this.session.filter);
	}

	/** 그 조건으로 볼 범위 — 즐겨찾기의 노트 수도 같은 범위에서 세어야 누른 뒤의 수와 맞는다 */
	private recordsFor(f: FilterState): NoteRecord[] {
		const { issue, scope } = f;
		// 탐색기에서 고른 묶음을 볼 때도 값 없는 노트까지 본다 — 분류하러 들어온 노트가 바로 그것이기 때문.
		// 제목으로 찾을 때도 마찬가지 — 제목 낱말로 찾아 들어가려는 노트가 WORD 값이 없는 일반 노트일 수 있다
		return scope || issue === "noWord" || issue === "emptyKey" || searchesTitle(f) ? this.store.index.list() : this.store.index.listWord();
	}

	private mutate(edit: (f: FilterState) => void): void {
		const before = cloneFilter(this.session.filter);
		edit(this.session.filter);
		this.trackHistory(before);
		this.plugin.saveSessionSoon();
		this.listEl.scrollTop = 0;
		this.refresh();
	}

	/** 조건이 바뀌었으면 바뀌기 전 모습을 「뒤로」에 쌓는다. 찾기 칸에 글자를 치는 동안은 처음 한 번만 */
	private trackHistory(before: FilterState): void {
		const now = this.session.filter;
		if (filterKey(before) === filterKey(now)) return;
		const noText = (f: FilterState): string => filterKey({ ...f, text: "" });
		if (noText(before) === noText(now)) {
			const typing = Date.now() - this.lastTextPush < 4000;
			this.lastTextPush = Date.now();
			if (typing) return;
		}
		this.plugin.pushHistory(before);
	}

	/** 조건 뒤로(-1) / 앞으로(1) 한 걸음 */
	private goHistory(dir: -1 | 1): void {
		const h = this.plugin.history;
		const from = dir < 0 ? h.back : h.fwd;
		const to = dir < 0 ? h.fwd : h.back;
		const next = from.pop();
		if (!next) return;
		to.push(cloneFilter(this.session.filter));
		this.session.filter = next;
		this.session.last = null;
		this.lastTextPush = 0;
		this.plugin.saveSessionSoon();
		this.reload();
	}

	private syncNav(): void {
		if (!this.backBtn) return;
		const h = this.plugin.history;
		this.backBtn.disabled = h.back.length === 0;
		this.fwdBtn.disabled = h.fwd.length === 0;
		const tax = this.store.taxonomy;
		const name = (f: FilterState | undefined): string => (f ? describeFilter(f, tax) || "조건 없음" : "");
		this.backBtn.title = h.back.length > 0 ? `조건 뒤로 (${KEY.mod}+[) — ${name(h.back[h.back.length - 1])}` : "조건 뒤로 — 되짚을 조건이 없습니다";
		this.fwdBtn.title = h.fwd.length > 0 ? `조건 앞으로 (${KEY.mod}+]) — ${name(h.fwd[h.fwd.length - 1])}` : "조건 앞으로";
	}

	/** 줄 세우는 칸을 고른다 — 같은 칸을 한 번 더 누르면 거꾸로 */
	private sortBy(key: SortKey): void {
		if (this.session.sort === key) this.session.sortReverse = !this.session.sortReverse;
		else {
			this.session.sort = key;
			this.session.sortReverse = false;
		}
		this.sortEl.value = key;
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
			// 까닭이 둘이다 — 폴더 자체가 없어졌거나(이름 바꿈 · 옮김), 폴더는 있는데 값 노트가 없거나
			const missing = this.store.pkmMissing();
			warn.createEl("strong", { text: missing ? "PKM 폴더를 찾지 못했습니다" : "값 노트를 찾지 못했습니다" });
			warn.createEl("p", {
				text: missing
					? `설정에 적힌 「${this.plugin.settings.pkmFolder}」 폴더가 볼트에 없습니다 — 폴더 이름을 바꿨거나 옮겼다면 설정에서 다시 골라 주세요. 그때까지 값 고치기 · 휴지통은 막아 둡니다.`
					: `「${this.plugin.settings.pkmFolder}」 폴더에 📩 · 🏷️ · 📝 · 🔖로 시작하는 노트가 없습니다. 설정에서 폴더를 확인해 주세요.`,
			});
			const btn = warn.createEl("button", { text: "설정 열기" });
			btn.addEventListener("click", () => this.plugin.openSettings(this.host));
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
		// counts = 누르면 나올 노트 수 · base = 이 축의 조건만 빼고 센 수(D 줄 세우기) · uni = 값 조건과 상관없이 센 수(줄이 있고 없고)
		const counts = res.facets.axes[axis];
		const base = res.base.axes[axis];
		const uni = res.uni.axes[axis];
		const sec = parent.createDiv({ cls: `a4p-hub-ax is-${axis}` });
		const head = sec.createDiv({ cls: "a4p-hub-ax-head" });
		const folded = this.axisFold(sec, head, `ax-off-${axis}`);
		head.createSpan({ cls: "a4p-hub-ax-name", text: `${AXIS_ICON[axis]} ${this.axisName(axis)}` });
		head.createSpan({ cls: "a4p-hub-ax-kor", text: AXIS_KOR[axis] });
		if (folded) {
			const picked = filter.include.length + filter.exclude.length;
			if (picked > 0) head.createSpan({ cls: "a4p-hub-fv-badge", text: `${picked}개 고름` });
			return;
		}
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
		// 줄은 값을 골라도 사라지지 않는다 — 노트가 0이 되면 흐려질 뿐.
		// 사라지면 그 아래가 통째로 당겨 올라와, 누르던 자리를 잃고 값을 다시 찾아야 한다.
		const row = (into: HTMLElement, value: string, label: string, extra = "") => {
			if ((uni.get(value) ?? 0) === 0 && !selected(value)) return false;
			this.valueRow(into, axis, value, label, counts.get(value) ?? 0, extra);
			return true;
		};

		// D에서 「모두」로 좁히는 중이면, 처음 고른 값(묶음이 아닌 값) 바로 아래에 「함께 쓰인 값」을 펼친다
		const grouped = tax.groups[axis].length > 0;
		const anchor = axis === "D" && filter.mode === "all" ? filter.include.find((v) => v !== EMPTY && !tax.groups.D.includes(v)) : undefined;
		// 묶음이 있는 D는 같은 값이 위쪽 지름길과 묶음 안 두 곳에 보인다 — 마지막으로 누른 쪽에 편다(그쪽에 줄이 없으면 다른 쪽)
		const topValues = axis === "D" && grouped ? this.topValues(res) : [];
		const anchorGroup = anchor ? (tax.byValue.D.get(anchor)?.group ?? "") : "";
		const inMain = !!anchor && (!grouped || !anchorGroup || this.session.openGroups.has(this.openKey("D", anchorGroup)));
		const inTop = !!anchor && topValues.includes(anchor);
		const coZone = !grouped ? "m" : this.coAt === "t" ? (inTop ? "t" : "m") : inMain ? "m" : "t";
		let anchored = false;
		const afterRow = (into: HTMLElement, value: string, zone = "m") => {
			if (anchored || value !== anchor || zone !== coZone) return;
			anchored = true;
			this.coSub(into, res, value);
		};

		let shown = 0;
		if (axis === "W") {
			shown += this.renderGroups(sec, axis, res, row, afterRow);
			for (const e of tax.entries.W) if (!e.group && row(sec, e.value, e.value)) shown++;
		} else if (axis === "D" && grouped) {
			// 대시보드의 소제목으로 묶인 주제 — 위에는 지금 조건에서 많이 쓰인 값 몇 개(지름길), 아래는 묶음
			if (topValues.length > 0) {
				const topOpen = !this.session.expanded.has("D-top-off");
				const fold = sec.createDiv({ cls: "a4p-hub-fold a4p-hub-topfold", text: `${topOpen ? "▾" : "▸"} 많이 쓰인 값` });
				fold.title = "지금 조건에서 많이 쓰인 값 — 묶음을 펼치지 않고 바로 고릅니다 · 누르면 접기 / 펴기";
				fold.addEventListener("click", () => {
					if (topOpen) this.session.expanded.add("D-top-off");
					else this.session.expanded.delete("D-top-off");
					this.plugin.saveSessionSoon();
					this.rerail();
				});
				if (topOpen) {
					const box = sec.createDiv({ cls: "a4p-hub-topbox" });
					for (const v of topValues) {
						this.valueRow(box, axis, v, v, counts.get(v) ?? 0, "", "t");
						afterRow(box, v, "t");
					}
				}
			}
			shown += this.renderGroups(sec, axis, res, row, afterRow);
			const rest = tax.entries.D.filter((e) => !e.group && ((uni.get(e.value) ?? 0) > 0 || selected(e.value)));
			if (rest.length > 0) {
				// 대시보드의 어느 묶음에도 없는 값
				const key = this.openKey("D", "\u0000rest");
				const open = this.session.openGroups.has(key) || rest.some((e) => selected(e.value));
				const wrap = sec.createDiv({ cls: "a4p-hub-grp" });
				wrap.toggleClass("is-open", open);
				const g = wrap.createDiv({ cls: "a4p-hub-fv is-group is-rest" });
				const caret = g.createSpan({ cls: "a4p-hub-caret" });
				setIcon(caret, "chevron-right");
				g.createSpan({ cls: "a4p-hub-fv-label", text: "그 밖" });
				g.createSpan({ cls: "a4p-hub-fv-n", text: rest.length.toLocaleString() });
				g.title = "속성값 대시보드의 어느 묶음에도 적히지 않은 값 — 누르면 펼치기 / 접기";
				g.addEventListener("click", () => {
					if (this.session.openGroups.has(key)) this.session.openGroups.delete(key);
					else this.session.openGroups.add(key);
					this.plugin.saveSessionSoon();
					this.rerail();
				});
				if (open) {
					const inner = wrap.createDiv({ cls: "a4p-hub-sub" });
					for (const e of rest) {
						this.valueRow(inner, axis, e.value, e.value, counts.get(e.value) ?? 0);
						afterRow(inner, e.value);
					}
				}
				shown++;
			}
			if (tax.entries.D.length > TOP_VALUES) {
				const find = sec.createDiv({ cls: "a4p-hub-more", text: "값 찾기…" });
				find.addEventListener("click", () => this.pickValue(axis, counts));
			}
		} else if (axis === "D") {
			// 줄 세우기 = 이 축의 조건을 빼고 센 수(많은 순). D 안에서 값을 골라도 차례가 바뀌지 않고, 고른 값을 맨 위로 올리지도 않는다
			const entries = tax.entries.D.map((e) => ({ e, b: base.get(e.value) ?? 0 })).filter((x) => x.b > 0 || selected(x.e.value));
			entries.sort((a, b) => b.b - a.b || compareKo(a.e.bare, b.e.bare));
			const expanded = this.session.expanded.has("D");
			// 접혀 있어도 보여야 하는 줄: 좁히는 중이면 처음 고른 값(나머지는 그 아래 펼친 목록에), 아니면 고른 값 모두
			const keep = (v: string) => (anchor ? v === anchor || filter.exclude.includes(v) : selected(v));
			const visible = expanded ? entries : entries.filter((x, i) => i < TOP_VALUES || keep(x.e.value));
			const box = sec.createDiv({ cls: expanded ? "a4p-hub-scroll" : "" });
			if (expanded) box.dataset.box = "D";
			for (const x of visible) {
				this.valueRow(box, axis, x.e.value, x.e.value, counts.get(x.e.value) ?? 0);
				afterRow(box, x.e.value);
			}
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
		const unknown = Array.from(uni.keys()).filter((v) => v !== EMPTY && tax.axisOf.get(v) !== axis);
		unknown.sort((a, b) => (uni.get(b) ?? 0) - (uni.get(a) ?? 0) || compareKo(a, b));
		// 정식 값 사이에 섞여 길어지지 않게 한 줄로 접어 둔다 — 고른 값은 접혀 있어도 보인다
		const unkKey = `unk-${axis}`;
		const unkOpen = this.session.expanded.has(unkKey);
		for (const v of unknown) {
			if (!(unkOpen || selected(v)) || !row(sec, v, v, "is-unknown")) continue;
			shown++;
			afterRow(sec, v);
		}
		for (const v of [...filter.include, ...filter.exclude]) {
			if (v === EMPTY || tax.axisOf.has(v) || uni.has(v) || tax.groups[axis].includes(v)) continue;
			this.valueRow(sec, axis, v, v, 0, "is-unknown");
			shown++;
			afterRow(sec, v);
		}
		if (unknown.length > 0) {
			const fold = sec.createDiv({ cls: "a4p-hub-fold", text: `${unkOpen ? "▾" : "▸"} ⚠ 목록 밖 값 ${unknown.length}개` });
			fold.title = "PKM 폴더에 값 노트가 없는데 노트에 쓰인 값 — 누르면 펼치기";
			fold.addEventListener("click", () => {
				if (unkOpen) this.session.expanded.delete(unkKey);
				else this.session.expanded.add(unkKey);
				this.rerail();
			});
			shown++;
		}

		if ((uni.get(EMPTY) ?? 0) > 0 || selected(EMPTY)) {
			this.valueRow(sec, axis, EMPTY, "(값 없음)", counts.get(EMPTY) ?? 0, "is-none");
			shown++;
		}
		if (shown === 0) sec.createDiv({ cls: "a4p-hub-none", text: "해당하는 값이 없습니다" });
	}

	/** 주제(D)의 지름길 — 지금 조건에서 많이 쓰인 값 몇 개. 차례는 이 축의 조건을 빼고 센 수라 주제 안에서 골라도 안 바뀐다 */
	private topValues(res: QueryResult): string[] {
		const base = res.base.axes.D;
		const tax = this.store.taxonomy;
		return tax.entries.D.map((e) => ({ v: e.value, b: base.get(e.value) ?? 0, bare: e.bare }))
			.filter((x) => x.b > 0)
			.sort((a, b) => b.b - a.b || compareKo(a.bare, b.bare))
			.slice(0, TOP_SHORTCUTS)
			.map((x) => x.v);
	}

	/**
	 * 묶음이 있는 축 — World의 대분류 · 대시보드 소제목으로 묶인 주제. 묶음 줄(굵게 + 화살표) 아래에 하위 값을 들여 그린다.
	 * 묶음 줄: 한 번 누르면 그 묶음 전체, 두 번 누르거나 화살표를 누르면 펼치기 / 접기. 그린 묶음 수를 돌려준다.
	 */
	private renderGroups(
		sec: HTMLElement,
		axis: AxisId,
		res: QueryResult,
		row: (into: HTMLElement, value: string, label: string, extra?: string) => boolean,
		afterRow: (into: HTMLElement, value: string, zone?: string) => void,
	): number {
		const tax = this.store.taxonomy;
		const filter = this.session.filter.axes[axis];
		const selected = (v: string) => filter.include.includes(v) || filter.exclude.includes(v);
		let shown = 0;
		for (const group of tax.groups[axis]) {
			const members = tax.entries[axis].filter((e) => e.group === group);
			const kidsOn = members.filter((e) => selected(e.value)).length;
			const groupOn = filter.include.includes(group);
			const groupOff = filter.exclude.includes(group);
			if ((res.uni.groupsBy[axis].get(group) ?? 0) === 0 && !groupOn && !groupOff && kidsOn === 0) continue;
			const n = res.facets.groupsBy[axis].get(group) ?? 0;
			// 펼침은 화살표 · 두 번 누르기(와 고르는 순간의 자동 펼침)만 정한다 — 조건이 걸려 있어도 접을 수 있고, 풀어도 저절로 접히지 않는다
			const okey = this.openKey(axis, group);
			const open = this.session.openGroups.has(okey);
			const wrap = sec.createDiv({ cls: "a4p-hub-grp" });
			wrap.toggleClass("is-open", open);
			const g = wrap.createDiv({ cls: "a4p-hub-fv is-group" });
			g.toggleClass("is-on", groupOn);
			g.toggleClass("is-off", groupOff);
			g.toggleClass("is-part", !groupOn && !groupOff && kidsOn > 0);
			g.toggleClass("is-zero", n === 0 && !groupOn && !groupOff && kidsOn === 0);
			const caret = g.createSpan({ cls: "a4p-hub-caret" });
			setIcon(caret, "chevron-right");
			caret.title = open ? "접기" : "펼치기";
			caret.addEventListener("click", (e) => {
				e.stopPropagation();
				if (this.session.openGroups.has(okey)) this.session.openGroups.delete(okey);
				else this.session.openGroups.add(okey);
				this.plugin.saveSessionSoon();
				this.rerail();
			});
			g.createSpan({ cls: "a4p-hub-fv-label", text: displayValue(group) });
			if (!open && kidsOn > 0) g.createSpan({ cls: "a4p-hub-fv-badge", text: `${kidsOn}개 고름` }).title = "이 묶음 안에서 고른 값 — 펼치면 보입니다";
			// 대시보드 소제목으로 만든 묶음은 값 노트가 없는 이름뿐이라 「⋯」(값 관리)가 없다
			if (axis === "W") this.moreBtn(g, axis, group);
			g.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
			const what = axis === "W" ? "영역" : "묶음";
			g.title = groupOn
				? `이 ${what} 전체를 보는 중 · 다시 누르면 풀기 · 아래 값을 누르면 그 값만 · 두 번 누르면 ${open ? "접기" : "펼치기"}`
				: `누르면 이 ${what} 전체 · 두 번 누르거나 화살표를 누르면 ${open ? "접기" : "펼치기"} · ${KEY.alt}+누르면 빼고 보기 · 우클릭하면 할 일`;
			this.bindGroup(g, axis, group);
			shown++;
			if (open) {
				const inner = wrap.createDiv({ cls: "a4p-hub-sub" });
				// 묶음을 고르면 그 아래 값이 모두 든 것 — 옅게 칠해 「전체에 들어 있음」을 보인다
				inner.toggleClass("is-covered", groupOn);
				let kids = 0;
				for (const e of members) {
					if (!row(inner, e.value, e.value)) continue;
					kids++;
					afterRow(inner, e.value);
				}
				if (kids === 0) inner.createDiv({ cls: "a4p-hub-none", text: `이 ${what}의 값을 쓴 노트가 없습니다` });
			}
		}
		return shown;
	}

	/**
	 * D에서 값을 고르면 그 줄 바로 아래에 펼치는 목록 — 더 고른 값(켜진 채)과, 지금 결과에서 함께 쓰인 값(많은 순).
	 * 목록 전체가 다시 줄 서지 않고 누른 자리에서 이어서 좁힐 수 있다. 숫자는 누르면 나올 노트 수.
	 */
	private coSub(into: HTMLElement, res: QueryResult, anchor: string): void {
		const axis: AxisId = "D";
		const tax = this.store.taxonomy;
		const filter = this.session.filter.axes[axis];
		const counts = res.facets.axes[axis];
		const sub = into.createDiv({ cls: "a4p-hub-sub is-co" });
		const total = res.hits.length;
		const cands = Array.from(counts.entries()).filter(([v, n]) => v !== EMPTY && n > 0 && n < total && !filter.include.includes(v) && !filter.exclude.includes(v));
		cands.sort((a, b) => b[1] - a[1] || compareKo(a[0], b[0]));
		const others = filter.include.filter((v) => v !== anchor && v !== EMPTY);
		sub.createDiv({
			cls: "a4p-hub-sub-head",
			text: cands.length > 0 ? "함께 쓰인 값 — 누르면 더 좁히기" : others.length > 0 ? "더 좁힐 값이 없습니다" : "함께 쓰인 다른 값이 없습니다",
		});
		const extra = (v: string) => (tax.axisOf.get(v) === axis ? "" : "is-unknown");
		for (const v of others) this.valueRow(sub, axis, v, v, counts.get(v) ?? 0, extra(v), "s");
		const open = this.session.expanded.has("D-co");
		const visible = open ? cands : cands.slice(0, SUB_VALUES);
		for (const [v, n] of visible) this.valueRow(sub, axis, v, v, n, extra(v), "s");
		this.moreRow(sub, "D-co", cands.length, visible.length);
	}

	/**
	 * 축 이름 줄 — 누르면 그 축을 통째로 접고 편다(왼쪽 칸이 길어 아래 축까지 매번 스크롤하지 않게).
	 * 접혀 있으면 true — 부른 쪽이 그 축에서 고른 값 수를 「N개 고름」으로 적고 그만 그린다.
	 */
	private axisFold(sec: HTMLElement, head: HTMLElement, key: string): boolean {
		const folded = this.session.expanded.has(key);
		sec.toggleClass("is-folded", folded);
		const caret = head.createSpan({ cls: "a4p-hub-caret a4p-hub-ax-caret" });
		setIcon(caret, "chevron-right");
		head.title = folded ? "누르면 펴기" : "누르면 이 칸을 접기";
		head.addEventListener("click", (e) => {
			// 「+」 · 「모두 / 또는」 단추는 제 일을 한다
			if ((e.target as HTMLElement).closest("button")) return;
			if (folded) this.session.expanded.delete(key);
			else this.session.expanded.add(key);
			this.plugin.saveSessionSoon();
			this.rerail();
		});
		return folded;
	}

	private valueRow(parent: HTMLElement, axis: AxisId, value: string, label: string, n: number, extra = "", zone = "m"): void {
		const filter = this.session.filter.axes[axis];
		const el = parent.createDiv({ cls: `a4p-hub-fv ${extra}`.trim() });
		const on = filter.include.includes(value);
		const offNow = filter.exclude.includes(value);
		el.toggleClass("is-on", on);
		el.toggleClass("is-off", offNow);
		el.toggleClass("is-zero", n === 0 && !on && !offNow);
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
					: n === 0 && !on && !offNow
						? "지금 조건에서는 이 값을 가진 노트가 없습니다"
						: `누르면 고르기 · ${KEY.alt}+누르면 빼고 보기 · 우클릭하면 할 일`;
		this.bindValue(el, axis, value, zone);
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
		menu.addItem((it) => it.setTitle("빼고 보기").setIcon("filter-x").onClick(() => this.pick(axis, value, true)));
		// 대시보드의 소제목으로 만든 묶음은 값 노트가 없는 이름뿐 — 이름 바꾸기 · 합치기가 없다(대시보드 노트에서 고친다)
		if (axis !== "W" && this.store.taxonomy.groups[axis].includes(value)) {
			menu.showAtMouseEvent(e);
			return;
		}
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

	/** zone: 본 목록의 줄(m)인지 펼친 목록의 줄(s)인지 — 같은 값이 두 곳에 보일 때 누른 쪽을 붙들려고 가른다 */
	private bindValue(el: HTMLElement, axis: AxisId, value: string, zone = "m"): void {
		el.dataset.key = `${zone}|${axis}|${value}`;
		el.addEventListener("click", (e) => {
			this.pinTo(el);
			if (axis === "D" && (zone === "t" || zone === "m")) this.coAt = zone;
			this.pick(axis, value, e.altKey);
		});
		// 우클릭 · 길게 누르기는 차림표를 연다(빼고 보기도 그 안에 있다) — 옵시디언의 다른 곳과 같은 약속
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.valueMenu(e, axis, value);
		});
	}

	/**
	 * 대분류 줄 — 한 번 누르면 그 영역 전체를 고르고(다시 누르면 풀기), 두 번 누르면 펼치기 / 접기만 한다.
	 * 두 번 누르기의 첫 클릭은 이미 「고르기」로 처리된 뒤라, 둘째 클릭에서 첫 클릭 전의 모습으로 되돌리고 펼침만 뒤집는다.
	 * (첫 클릭을 잠깐 기다렸다 처리하면 한 번 누르기가 굼떠진다.)
	 */
	private bindGroup(el: HTMLElement, axis: AxisId, group: string): void {
		const okey = this.openKey(axis, group);
		el.dataset.key = `m|${axis}|${group}`;
		el.addEventListener("click", (e) => {
			this.pinTo(el);
			if (e.detail >= 2) {
				if (e.detail === 2) this.toggleGroupOnly(okey);
				return;
			}
			this.groupUndo = {
				group: okey,
				filter: cloneFilter(this.session.filter),
				open: this.session.openGroups.has(okey),
				listTop: this.listEl.scrollTop,
				rendered: this.rendered,
				selected: new Set(this.selected),
				cursor: this.cursor,
				at: Date.now(),
			};
			this.pick(axis, group, e.altKey);
		});
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.valueMenu(e, axis, group);
		});
	}

	/** 두 번 누르기 — 조건은 첫 클릭 전 그대로 두고, 그 묶음의 펼침만 뒤집는다. group = 펼침 열쇠(`openKey`) */
	private toggleGroupOnly(group: string): void {
		const undo = this.groupUndo;
		this.groupUndo = null;
		const fresh = undo && undo.group === group && Date.now() - undo.at < 1500 ? undo : null;
		const wasOpen = fresh ? fresh.open : this.session.openGroups.has(group);
		if (fresh) {
			// 첫 클릭(고르기)이 「뒤로」에 쌓은 한 칸도 걷는다 — 두 번 누르기는 조건을 바꾼 것이 아니다
			if (filterKey(this.session.filter) !== filterKey(fresh.filter)) this.plugin.history.back.pop();
			this.session.filter = fresh.filter;
			this.selected = fresh.selected;
			this.cursor = fresh.cursor;
		}
		if (wasOpen) this.session.openGroups.delete(group);
		else this.session.openGroups.add(group);
		this.plugin.saveSessionSoon();
		this.refresh(true);
		if (!fresh) return;
		// 첫 클릭이 목록을 맨 위로 올렸다 — 보던 자리로
		if (fresh.rendered > this.rendered) this.appendRows(fresh.rendered - this.rendered);
		this.listEl.scrollTop = fresh.listTop;
	}

	private moreRow(parent: HTMLElement, key: string, total: number, visible: number): void {
		const expanded = this.session.expanded.has(key);
		if (!expanded && total <= visible) return;
		const el = parent.createDiv({ cls: "a4p-hub-more", text: expanded ? "접기" : `더 보기 (+${(total - visible).toLocaleString()})` });
		el.addEventListener("click", () => {
			if (expanded) this.session.expanded.delete(key);
			else this.session.expanded.add(key);
			this.rerail();
		});
	}

	private renderMore(parent: HTMLElement, res: QueryResult): void {
		const f = this.session.filter;
		const sec = parent.createDiv({ cls: "a4p-hub-ax is-more" });
		const head = sec.createDiv({ cls: "a4p-hub-ax-head" });
		const folded = this.axisFold(sec, head, "ax-off-more");
		head.createSpan({ cls: "a4p-hub-ax-name", text: "더 좁히기" });
		head.createSpan({ cls: "a4p-hub-ax-kor", text: "폴더 · 연도 · 태그" });
		if (folded) {
			const picked = f.folders.length + f.years.length + f.tags.length;
			if (picked > 0) head.createSpan({ cls: "a4p-hub-fv-badge", text: `${picked}개 고름` });
			return;
		}

		// 받은 차례를 그대로 지킨다 — 고른 것을 맨 위로 올리면 누른 줄이 자리를 옮겨 다음 것을 다시 찾아야 한다
		const simple = <K extends string | number>(
			key: string,
			title: string,
			entries: [K, number][],
			top: number,
			isOn: (k: K) => boolean,
			label: (k: K) => string,
			onClick: (k: K) => void,
		) => {
			if (entries.length === 0) return;
			sec.createDiv({ cls: "a4p-hub-subhead", text: title });
			const expanded = this.session.expanded.has(key);
			const visible = expanded ? entries : entries.filter(([k], i) => i < top || isOn(k));
			const box = sec.createDiv({ cls: expanded ? "a4p-hub-scroll" : "" });
			if (expanded) box.dataset.box = key;
			for (const [k, n] of visible) {
				const el = box.createDiv({ cls: "a4p-hub-fv" });
				el.toggleClass("is-on", isOn(k));
				el.toggleClass("is-zero", n === 0 && !isOn(k));
				el.dataset.key = `m|${key}|${k}`;
				el.createSpan({ cls: "a4p-hub-fv-label", text: label(k) });
				el.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
				el.addEventListener("click", () => {
					this.pinTo(el);
					onClick(k);
				});
			}
			this.moreRow(sec, key, entries.length, visible.length);
		};

		// 폴더는 탐색기처럼 번호순(000 → 900) → 나머지 이름순. 번호 붙은 폴더는 접어도 모두 보인다(12개까지).
		// 어떤 줄이 있는지는 값 조건과 상관없이 정한다(0이면 흐리게) — 값을 고를 때마다 줄이 들고 나지 않게
		const folderKeys = new Set<string>([...res.uni.folders.keys(), ...f.folders]);
		const folders: [string, number][] = Array.from(folderKeys, (k) => [k, res.facets.folders.get(k) ?? 0]);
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
		);

		const yearKeys = new Set<number>([...res.uni.years.keys(), ...f.years]);
		const years: [number, number][] = Array.from(yearKeys, (k) => [k, res.facets.years.get(k) ?? 0]);
		years.sort((a, b) => b[0] - a[0]);
		simple("year", "연도", years, TOP_YEARS, (k) => f.years.includes(k), (k) => `🗓 ${k}`, (k) => this.mutate((x) => toggleYear(x, k)));

		// 태그의 차례 = 태그 조건을 빼고 센 수(많은 순) — 태그를 골라도 차례가 바뀌지 않는다. 숫자는 누르면 나올 노트 수
		const tagBase = res.base.tags;
		const tagKeys = Array.from(tagBase.keys()).sort((a, b) => (tagBase.get(b) ?? 0) - (tagBase.get(a) ?? 0) || compareKo(a, b));
		for (const t of f.tags) if (!tagBase.has(t)) tagKeys.push(t);
		const tags: [string, number][] = tagKeys.map((t) => [t, res.facets.tags.get(t) ?? 0]);
		simple("tags", "태그", tags.slice(0, 300), TOP_TAGS, (k) => f.tags.includes(k), (k) => `#${k}`, (k) => this.mutate((x) => toggleTag(x, k)));
		if (tags.length > TOP_TAGS) {
			const find = sec.createDiv({ cls: "a4p-hub-more", text: "태그 찾기…" });
			find.addEventListener("click", () => {
				const items: PickItem[] = tags.filter(([, n]) => n > 0).map(([t, n]) => ({ value: t, label: `#${t}`, hint: n.toLocaleString() }));
				new ListPicker(this.app, "태그 찾기 — 지금 결과에 있는 태그", items, (it) => this.mutate((x) => toggleTag(x, it.value))).open();
			});
		}
	}

	private pickValue(axis: AxisId, counts: Map<string, number>): void {
		const items: PickItem[] = this.store.taxonomy.entries[axis].map((e) => ({
			value: e.value,
			label: e.value,
			hint: `노트 ${(counts.get(e.value) ?? 0).toLocaleString()}개`,
			...groupOfValue(this.store.taxonomy, axis, e.value, this.axisName(axis)),
		}));
		new ListPicker(this.app, `${this.axisName(axis)} 값 찾기 — PKM 폴더의 값 안에서`, items, (it) => {
			if (!this.session.filter.axes[axis].include.includes(it.value)) this.pick(axis, it.value);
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
		for (const w of f.titles) {
			this.chip(chips, "is-text is-title", `「${w}」`, () => this.mutate((x) => (x.titles = x.titles.filter((t) => t !== w))), undefined, "제목에 이 낱말이 든 노트");
		}
		for (const w of f.body) {
			this.chip(chips, "is-text is-body", `본문 「${w}」`, () => this.mutate((x) => (x.body = x.body.filter((t) => t !== w))), undefined, "노트의 글(본문) 안에 이 낱말이 든 노트");
		}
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
		// 축마다 한 줄(World · Outcome · Route · D 차례), 줄 안에서는 많은 순 — 섞여 있으면 찾는 값이 어느 축인지부터 가려야 한다
		const grid = el.createDiv({ cls: "a4p-hub-cogrid" });
		for (const axis of AXES) {
			const list = res.co.filter((c) => c.axis === axis);
			if (list.length === 0) continue;
			const line = grid.createDiv({ cls: `a4p-hub-coline is-${axis}` });
			line.createSpan({ cls: "a4p-hub-coaxis", text: `${AXIS_ICON[axis]} ${this.axisName(axis)}` }).title = AXIS_KOR[axis];
			const chips = line.createDiv({ cls: "a4p-hub-chips" });
			// 좁은 칸에서 목록을 밀어내지 않게 처음에는 몇 개만 — 나머지는 「+N」으로 그 축만 펼친다
			const key = `co-${axis}`;
			const expanded = this.session.expanded.has(key);
			const visible = expanded ? list : list.slice(0, CO_VISIBLE);
			for (const c of visible) {
				const chip = this.chip(chips, `is-${c.axis} is-co`, c.value, null, () => this.pick(c.axis, c.value), "누르면 조건에 더하기");
				chip.createSpan({ cls: "a4p-hub-chip-n", text: c.count.toLocaleString() });
			}
			// 「+N」은 늘 만들어 둔다 — 여덟 개가 안 되어도 좁은 칸에서는 한 줄에 다 들어가지 않는다(`fitLine`이 숨긴 만큼 센다)
			const more = chips.createSpan({ cls: "a4p-hub-clear a4p-hub-more", text: "접기" });
			more.title = expanded ? "접기" : `${this.axisName(axis)} 값 더 보기`;
			more.dataset.extra = String(list.length - visible.length);
			more.addEventListener("click", () => {
				if (expanded) this.session.expanded.delete(key);
				else this.session.expanded.add(key);
				this.renderCo();
			});
			if (expanded) more.toggleClass("is-over", list.length <= 1);
			else chips.addClass("is-oneline");
		}
		this.fitTop();
	}

	/**
	 * 위쪽 묶음의 칩 줄들을 한 줄에 맞춘다 — 함께 쓰인 값(축마다) · 즐겨찾기.
	 * 줄이 둘째 줄로 넘어가면 뒤에서부터 칩을 숨기고 「+N」에 센다. 「+N」을 누르면 그 줄만 펼친다.
	 */
	private fitTop(): void {
		const w = this.midTopEl.clientWidth;
		if (w === 0) return;
		this.fitWidth = w;
		for (const line of Array.from(this.midTopEl.querySelectorAll<HTMLElement>(".a4p-hub-chips.is-oneline"))) this.fitLine(line);
	}

	private fitLine(line: HTMLElement): void {
		const more = line.querySelector<HTMLElement>(":scope > .a4p-hub-more");
		if (!more) return;
		const kids = Array.from(line.children) as HTMLElement[];
		// 숨길 수 있는 것 — 「지금 조합 담기」는 늘 보인다
		const items = kids.filter((k) => k !== more && !k.hasClass("is-add"));
		for (const k of items) k.removeClass("is-over");
		const extra = Number(more.dataset.extra ?? 0);
		const counted = (k: HTMLElement): boolean => !k.hasClass("a4p-hub-fav-sep");
		let shown = items.length;
		const sync = (): void => {
			const n = extra + items.slice(shown).filter(counted).length;
			more.setText(`+${n.toLocaleString()}`);
			more.toggleClass("is-over", n === 0);
		};
		sync();
		const first = kids.find((k) => k.offsetParent !== null);
		if (!first) return;
		const limit = first.offsetTop + first.offsetHeight / 2;
		const wrapped = (): boolean => kids.some((k) => !k.hasClass("is-over") && k.offsetTop > limit);
		// 먼저 한 번 재어 둘째 줄로 넘어간 칩을 한꺼번에 숨긴다 — 하나 숨길 때마다 다시 재면 칩 수만큼 배치를 되풀이한다
		const firstOver = items.findIndex((k) => k.offsetTop > limit);
		if (firstOver >= 1) {
			for (let i = firstOver; i < items.length; i++) items[i].addClass("is-over");
			shown = firstOver;
			sync();
		}
		// 「+N」이 자리를 차지해 아직 넘치면 하나씩 더
		while (shown > 1 && wrapped()) {
			shown -= 1;
			items[shown].addClass("is-over");
			sync();
		}
		// 「최근」 머리글만 남고 그 뒤 칩이 모두 숨었으면 머리글도 숨긴다
		const last = items[shown - 1];
		if (last && !counted(last) && shown < items.length) last.addClass("is-over");
	}

	// ── 즐겨찾기 ──────────────────────────────────────────

	/**
	 * 맨 위 줄 — 이름 붙여 둔 조합을 한 번에 부른다. 지금 조건과 같은 조합이면 켜진 모양.
	 * 담아 둔 것이 없고 지금 조건도 비어 있으면 줄을 그리지 않는다.
	 */
	private renderFav(): void {
		const el = this.favEl;
		el.empty();
		const views = this.plugin.settings.savedViews;
		const f = this.session.filter;
		const at = findFavorite(views, f);
		const canAdd = at < 0 && !isEmptyFilter(favoriteFilter(f));
		const recent = this.plugin.settings.recentFilters;
		if (views.length === 0 && !canAdd && recent.length === 0) return;
		el.createSpan({ cls: "a4p-hub-rowlabel", text: "즐겨찾기" });
		const chips = el.createDiv({ cls: "a4p-hub-chips" });
		const counts = this.favoriteCounts(views);
		views.forEach((v, i) => {
			const chip = chips.createSpan({ cls: "a4p-hub-fav" });
			chip.toggleClass("is-on", i === at);
			chip.dataset.fav = String(i);
			setIcon(chip.createSpan({ cls: "a4p-hub-fav-star" }), "star");
			chip.createSpan({ cls: "a4p-hub-fav-name", text: v.name });
			const shownN = counts[i] < 0 ? "…" : counts[i].toLocaleString();
			chip.createSpan({ cls: "a4p-hub-fav-n", text: shownN });
			const hot = i < 9 ? ` · ${KEY.alt}+${i + 1}` : "";
			chip.title = `${describeFilter(v.filter, this.store.taxonomy) || v.name} — ${counts[i] < 0 ? "본문에서 찾는 조합(누르면 읽어서 셉니다)" : `노트 ${shownN}개`}\n${i === at ? "지금 이 조합입니다 · 다시 누르면 조건 지우기" : `누르면 이 조합으로${hot}`} · 끌어서 차례 바꾸기 · 우클릭하면 이름 바꾸기 · 빼기`;
			chip.addEventListener("click", () => {
				if (i === at) {
					this.inputEl.value = "";
					this.mutate((x) => Object.assign(x, emptyFilter()));
				} else this.applyFavorite(i);
			});
			chip.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				this.favMenu(e, i);
			});
			// 끌어서 차례 바꾸기 — 놓은 칩의 자리로 들어간다
			if (!Platform.isMobile) {
				chip.draggable = true;
				chip.addEventListener("dragstart", (e) => {
					this.favDrag = i;
					e.dataTransfer?.setData("text/plain", v.name);
					if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
				});
				chip.addEventListener("dragover", (e) => {
					if (this.favDrag === null || this.favDrag === i) return;
					e.preventDefault();
					chip.addClass("is-drop");
				});
				chip.addEventListener("dragleave", () => chip.removeClass("is-drop"));
				chip.addEventListener("dragend", () => (this.favDrag = null));
				chip.addEventListener("drop", (e) => {
					e.preventDefault();
					const from = this.favDrag;
					this.favDrag = null;
					if (from === null || from === i) return;
					void this.setFavorites(moveFavoriteTo(this.plugin.settings.savedViews, from, i), `「${views[from].name}」의 자리를 옮겼습니다`);
				});
			}
		});
		if (canAdd) {
			const add = chips.createSpan({ cls: "a4p-hub-fav is-add" });
			setIcon(add.createSpan({ cls: "a4p-hub-fav-star" }), "star");
			add.createSpan({ cls: "a4p-hub-fav-name", text: "지금 조합 담기" });
			add.title = "지금 걸어 둔 조건 조합에 이름을 붙여 즐겨찾기에 담습니다";
			add.addEventListener("click", () => this.saveFavorite());
		}
		// 최근 — 방금 들여다본 조합이 저절로 남는다(다섯 개까지). 자주 쓰게 되면 우클릭해 즐겨찾기로
		if (recent.length > 0) {
			chips.createSpan({ cls: "a4p-hub-fav-sep", text: "최근" });
			const nowKey = filterKey(favoriteFilter(f));
			recent.forEach((r) => {
				const full = describeFilter(r, this.store.taxonomy);
				const chip = chips.createSpan({ cls: "a4p-hub-fav is-recent" });
				chip.toggleClass("is-on", filterKey(r) === nowKey);
				setIcon(chip.createSpan({ cls: "a4p-hub-fav-star" }), "history");
				chip.createSpan({ cls: "a4p-hub-fav-name", text: full.length > 26 ? `${full.slice(0, 25)}…` : full });
				chip.title = `${full}\n누르면 이 조합으로 · 우클릭하면 즐겨찾기에 담기 · 최근에서 빼기`;
				chip.addEventListener("click", () => this.plugin.applyFilter(cloneFilter(r)));
				chip.addEventListener("contextmenu", (e) => {
					e.preventDefault();
					const menu = new Menu().setUseNativeMenu(false);
					menu.addItem((it) => it.setTitle("즐겨찾기에 담기…").setIcon("star").onClick(() => this.saveFavorite(r)));
					menu.addItem((it) =>
						it
							.setTitle("최근에서 빼기")
							.setIcon("x")
							.onClick(() => {
								this.plugin.settings.recentFilters = dropRecent(this.plugin.settings.recentFilters, r);
								this.plugin.saveSessionSoon();
								this.renderFav();
							}),
					);
					menu.showAtMouseEvent(e);
				});
			});
		}
		// 한 줄에 다 들어가지 않으면 뒤(최근)부터 숨기고 「+N」 — 누르면 모두 편다
		const all = this.session.expanded.has("fav-all");
		const more = chips.createSpan({ cls: "a4p-hub-clear a4p-hub-more", text: "접기" });
		more.title = all ? "한 줄로 접기" : "즐겨찾기 · 최근 모두 보기";
		more.dataset.extra = "0";
		more.addEventListener("click", () => {
			if (all) this.session.expanded.delete("fav-all");
			else this.session.expanded.add("fav-all");
			this.renderFav();
		});
		if (all) more.toggleClass("is-over", views.length + recent.length <= 1);
		else chips.addClass("is-oneline");
		this.fitTop();
	}

	/** 색인 · 분류 체계 · 대시보드 목록이 바뀌었는지 견줄 도장 — 넷이 모두 같으면 노트에서 읽은 것이 그대로다 */
	private dataStamp(): unknown[] {
		const { index, taxonomy } = this.store;
		return [index, index.version, taxonomy, taxonomy.canon];
	}

	private sameStamp(a: unknown[], b: unknown[]): boolean {
		return a.length === b.length && a.every((x, i) => x === b[i]);
	}

	/**
	 * 즐겨찾기마다 지금 그 조합에 맞는 노트 수 — 별 단추에 적는다(누르기 전에 얼마나 나올지 안다).
	 * 즐겨찾기마다 색인을 한 번씩 훑으므로, 노트와 즐겨찾기가 그대로인 동안은 센 것을 다시 쓴다(조건을 바꿀 때마다 세지 않는다).
	 */
	private favoriteCounts(views: SavedView[]): number[] {
		if (views.length === 0) return [];
		const stamp = this.dataStamp();
		const key = JSON.stringify([views.map((v) => filterKey(v.filter)), this.plugin.settings.rules]);
		const cached = this.favCache;
		// 본문 낱말이 든 즐겨찾기는 읽어 둔 것이 그때그때 달라 기억해 두지 않는다
		const bodied = views.some((v) => v.filter.body.length > 0);
		if (!bodied && cached && cached.key === key && this.sameStamp(cached.stamp, stamp)) return cached.counts;
		const tax = this.store.taxonomy;
		const finder = this.plugin.body;
		const counts = views.map((v) => {
			// 아직 읽지 않은 본문 낱말이 있으면 세지 않는다(-1 — 누르면 그때 읽는다)
			if (v.filter.body.some((w) => !finder.get(bodyKey(w)))) return -1;
			const c = compileFilter(v.filter, tax, this.plugin.settings.rules, (w) => finder.get(w));
			let n = 0;
			// 부르면 볼 범위와 같은 범위에서 센다(제목 낱말이 든 즐겨찾기는 값 없는 노트도 함께 나온다)
			for (const rec of this.recordsFor(v.filter)) if (matches(rec, c)) n++;
			return n;
		});
		this.favCache = { stamp, key, counts };
		return counts;
	}

	/** 점검 요약 — 볼트 전체를 훑는다. 노트 · 분류 체계 · 규칙이 그대로면 다시 세지 않는다 */
	private health(): HealthSummary {
		const stamp = this.dataStamp();
		const rules = JSON.stringify(this.plugin.settings.rules);
		const cached = this.healthCache;
		if (cached && cached.rules === rules && this.sameStamp(cached.stamp, stamp)) return cached.h;
		const h = healthSummary(this.store.index.list(), this.store.taxonomy, this.plugin.settings.rules);
		this.healthCache = { stamp, rules, h };
		return h;
	}

	/** 지금 화면의 보기 · 정렬 — 즐겨찾기에 함께 담는다 */
	private look(): FavoriteLook {
		return { view: this.session.view, sort: this.session.sort, sortReverse: this.session.sortReverse };
	}

	/** 즐겨찾기를 부른다 — 조합과 함께 담아 둔 보기 · 정렬도 돌아온다 */
	private applyFavorite(index: number): void {
		const v = this.plugin.settings.savedViews[index];
		if (!v) return;
		if (v.sort) {
			this.session.sort = v.sort;
			this.session.sortReverse = v.sortReverse === true;
			this.sortEl.value = v.sort;
		}
		this.plugin.applyFilter(cloneFilter(v.filter));
		if (v.view && v.view !== "list") this.setView(v.view);
	}

	/** 지금 조합으로 노트를 들여다봤다 — 「최근」에 남기고, 새로 남았으면 줄을 다시 그린다 */
	private noteRecent(): void {
		if (this.plugin.noteRecent()) this.renderFav();
	}

	private async setFavorites(next: SavedView[], message: string): Promise<void> {
		this.plugin.settings.savedViews = next;
		// 즐겨찾기에 담긴 조합은 「최근」에서 걷는다(두 번 보이지 않게)
		for (const v of next) this.plugin.settings.recentFilters = dropRecent(this.plugin.settings.recentFilters, v.filter);
		await this.plugin.saveSettings(false);
		this.renderFav();
		this.plugin.notice(message);
	}

	private favMenu(e: MouseEvent, index: number): void {
		const views = this.plugin.settings.savedViews;
		const v = views[index];
		if (!v) return;
		const now = favoriteFilter(this.session.filter);
		const same = findFavorite(views, this.session.filter) === index;
		const menu = new Menu().setUseNativeMenu(false);
		menu.addItem((it) => it.setTitle("이름 바꾸기…").setIcon("text-cursor-input").onClick(() => this.renameFavoriteAt(index)));
		menu.addItem((it) =>
			it
				.setTitle("지금 조합으로 바꿔 담기")
				.setIcon("replace")
				.setDisabled(same || isEmptyFilter(now))
				.onClick(() => void this.setFavorites(replaceFavorite(views, index, now, this.look()), `즐겨찾기 「${v.name}」의 조합을 지금 조건으로 바꿨습니다`)),
		);
		menu.addSeparator();
		menu.addItem((it) =>
			it
				.setTitle("앞으로 옮기기")
				.setIcon("arrow-left")
				.setDisabled(index === 0)
				.onClick(() => void this.setFavorites(moveFavorite(views, index, -1), `「${v.name}」을(를) 앞으로 옮겼습니다`)),
		);
		menu.addItem((it) =>
			it
				.setTitle("뒤로 옮기기")
				.setIcon("arrow-right")
				.setDisabled(index === views.length - 1)
				.onClick(() => void this.setFavorites(moveFavorite(views, index, 1), `「${v.name}」을(를) 뒤로 옮겼습니다`)),
		);
		menu.addSeparator();
		menu.addItem((it) =>
			it
				.setTitle("즐겨찾기에서 빼기")
				.setIcon("star-off")
				.setWarning(true)
				.onClick(() => void this.setFavorites(removeFavorite(views, index), `즐겨찾기에서 뺐습니다: ${v.name} (노트는 그대로입니다)`)),
		);
		menu.showAtMouseEvent(e);
	}

	private renameFavoriteAt(index: number): void {
		const views = this.plugin.settings.savedViews;
		const v = views[index];
		if (!v) return;
		new NameModal(this.app, {
			title: "즐겨찾기 이름 바꾸기",
			lines: [describeFilter(v.filter, this.store.taxonomy)],
			initial: v.name,
			cta: "바꾸기",
			validate: (name) => favoriteNameProblem(this.plugin.settings.savedViews, name, index),
			onSubmit: async (name) => this.setFavorites(renameFavorite(this.plugin.settings.savedViews, index, name), `즐겨찾기 이름을 바꿨습니다: ${name.trim()}`),
		}).open();
	}

	private renderList(atLeast: number): void {
		const el = this.listEl;
		// 줄 모양을 정하는 것이 그대로면 그려 둔 줄을 다시 쓴다
		const f = this.session.filter;
		const look: unknown[] = [this.store.taxonomy, this.store.taxonomy.canon, this.session.detail, f.issue, f.text, f.titles.join("\n"), f.body.join("\n"), this.plugin.settings.dName, JSON.stringify(this.plugin.settings.rules)];
		const reuse = this.sorted.length > 0 && this.sameStamp(look, this.rowPool.look) && !!el.querySelector(":scope > .a4p-hub-row");
		if (reuse) {
			this.patchList(look, Math.max(ROW_FIRST, atLeast));
			return;
		}
		el.empty();
		this.rendered = 0;
		if (this.sorted.length === 0) this.rowPool = { look: [], rows: new Map() };
		el.toggleClass("is-detail", this.session.detail);
		el.toggleClass("has-why", this.session.detail && (!!this.session.filter.issue || this.session.filter.body.length > 0));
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
			this.renderNoHits(box);
			return;
		}
		if (this.session.detail) this.colHead();
		this.rowPool = { look, rows: new Map() };
		this.appendRows(Math.max(ROW_FIRST, atLeast));
		this.fillSoon();
	}

	/**
	 * 그려 둔 목록을 새 차례에 맞춘다 — 제자리에 있는 줄은 건드리지 않고(떼었다 붙이면 그 줄의 배치를 다시 한다),
	 * 자리가 다른 줄만 옮기고 없던 줄만 새로 짓는다. 노트 하나를 고쳤거나 조건을 조금 바꿨을 때 목록의 대부분은 그대로다.
	 */
	private patchList(look: unknown[], count: number): void {
		const el = this.listEl;
		const old = this.rowPool.rows;
		const rows = new Map<NoteRecord, HTMLElement>();
		const rest = el.querySelector<HTMLElement>(":scope > .a4p-hub-rest");
		// 칸 이름 줄은 줄 세운 칸의 표시가 바뀌었을 때만 새로 그린다 — 목록의 맨 앞을 건드리면 그 아래 줄들의 배치를 다시 한다
		const head = el.querySelector<HTMLElement>(":scope > .a4p-hub-colhead");
		const sig = this.session.detail ? `${this.session.sort}|${this.session.sortReverse}` : "";
		if (head && head.dataset.sig !== sig) head.remove();
		const end = Math.min(this.sorted.length, count);
		let ref = el.querySelector<HTMLElement>(":scope > .a4p-hub-row");
		for (let i = 0; i < end; i++) {
			const rec = this.sorted[i];
			let row = old.get(rec);
			if (row) row.toggleClass("is-checked", this.selected.has(rec.path));
			else row = this.rowEl(rec);
			rows.set(rec, row);
			if (row === ref) ref = ref.nextElementSibling as HTMLElement | null;
			else el.insertBefore(row, ref);
		}
		// (ref가 「이어서 보입니다」 줄이면 새 줄들은 그 앞에 들어갔다)
		// 남은 것은 새 차례에 없는 줄(맨 끝의 「이어서 보입니다」 줄은 둔다)
		while (ref && ref !== rest) {
			const next = ref.nextElementSibling as HTMLElement | null;
			ref.remove();
			ref = next;
		}
		this.rowPool = { look, rows };
		this.rendered = end;
		if (this.session.detail && !el.querySelector(":scope > .a4p-hub-colhead")) el.prepend(this.colHead());
		const restText = end < this.sorted.length ? `아래로 내리면 ${(this.sorted.length - end).toLocaleString()}개가 이어서 보입니다` : "";
		if (!restText) rest?.remove();
		else if (!rest) el.createDiv({ cls: "a4p-hub-rest", text: restText });
		else {
			if (rest.textContent !== restText) rest.setText(restText);
			if (rest !== el.lastElementChild) el.appendChild(rest);
		}
		this.preview.syncActive();
		this.syncCursor();
		this.fillSnippets();
		this.fillSoon();
	}

	/**
	 * 결과가 0일 때 — 막다른 길에서 나올 길을 보인다: 한 걸음 뒤로 · 본문에서 찾아보기 · 「이 조건을 빼면 N개」 · 조건 지우기.
	 * 조건을 통째로 지우고 처음부터 다시 고르게 하지 않는다.
	 */
	private renderNoHits(box: HTMLElement): void {
		const f = this.session.filter;
		const reading = !!this.bodyRun && f.body.length > 0;
		box.createEl("strong", { text: reading ? "본문에서 찾는 중입니다…" : "조건에 맞는 노트가 없습니다" });
		if (isEmptyFilter(f) || reading) return;
		const tax = this.store.taxonomy;
		const rules = this.plugin.settings.rules;
		const count = (g: FilterState): number => {
			const c = compileFilter(g, tax, rules, (w) => this.plugin.body.get(w));
			let n = 0;
			for (const rec of this.recordsFor(g)) if (matches(rec, c)) n++;
			return n;
		};
		// 조건 하나만 빼면 나오는 길 — 조건이 둘 이상일 때만(하나뿐이면 「조건 지우기」와 같다)
		const parts = filterParts(f, tax);
		if (parts.length > 1) {
			const ways = parts
				.map((part) => {
					const g = cloneFilter(f);
					part.drop(g);
					return { part, n: count(g) };
				})
				.filter((w) => w.n > 0);
			if (ways.length > 0) {
				box.createEl("p", { cls: "a4p-hub-empty-lead", text: "조건 하나를 빼면 나옵니다" });
				const line = box.createDiv({ cls: "a4p-hub-empty-ways" });
				for (const w of ways) {
					const b = line.createEl("button", { cls: "a4p-hub-empty-way" });
					b.createSpan({ cls: "a4p-hub-empty-way-x", text: `${w.part.label} 빼기` });
					b.createSpan({ cls: "a4p-hub-empty-way-n", text: `${w.n.toLocaleString()}개` });
					b.addEventListener("click", () => {
						this.mutate((x) => w.part.drop(x));
						// 치고 있던 글자를 뺐으면 찾기 칸도 비운다
						if (!this.session.filter.text) this.inputEl.value = "";
					});
				}
			}
		}
		const acts = box.createDiv({ cls: "a4p-hub-empty-acts" });
		const titled = [...f.titles, f.text.trim()].filter(Boolean);
		if (titled.length > 0) {
			// 제목에는 없지만 글 안에는 있을 수 있다
			const b = acts.createEl("button", { cls: "mod-cta", text: "본문에서 찾아보기" });
			b.title = `제목 낱말(${titled.join(" · ")})을 노트의 글 안에서 찾습니다`;
			b.addEventListener("click", () => {
				this.inputEl.value = "";
				this.mutate((x) => {
					addBody(x, [...x.titles, x.text]);
					x.titles = [];
					x.text = "";
				});
			});
		}
		if (this.plugin.history.back.length > 0) {
			const b = acts.createEl("button", { text: "← 한 걸음 뒤로" });
			b.title = "방금 건 조건을 되돌립니다";
			b.addEventListener("click", () => this.goHistory(-1));
		}
		const clear = acts.createEl("button", { text: "조건 지우기" });
		clear.addEventListener("click", () => {
			this.inputEl.value = "";
			this.mutate((x) => Object.assign(x, emptyFilter()));
		});
	}

	/**
	 * 처음 그린 줄이 목록 칸을 다 채우지 못하면(아주 높은 창) 더 그린다 — 스크롤할 것이 없으면 「내리면 이어서」가 영영 오지 않는다.
	 * 높이를 재면 그때까지 그린 것의 배치를 통째로 당겨 하게 되므로, 다음 화면 그리기 때 잰다.
	 */
	private fillSoon(): void {
		if (this.fillFrame !== null) return;
		this.fillFrame = window.requestAnimationFrame(() => {
			this.fillFrame = null;
			const el = this.listEl;
			if (!el.isConnected || this.session.view !== "list") return;
			let guard = 0;
			while (this.rendered < this.sorted.length && el.scrollHeight - el.clientHeight < 600 && el.clientHeight > 0 && guard++ < 20) this.appendRows(ROW_CHUNK);
		});
	}

	private appendRows(n: number): void {
		const el = this.listEl;
		el.querySelector(".a4p-hub-rest")?.remove();
		const end = Math.min(this.sorted.length, this.rendered + n);
		const frag = document.createDocumentFragment();
		for (let i = this.rendered; i < end; i++) {
			const rec = this.sorted[i];
			const row = this.rowEl(rec);
			this.rowPool.rows.set(rec, row);
			frag.appendChild(row);
		}
		el.appendChild(frag);
		this.rendered = end;
		if (end < this.sorted.length) {
			el.createDiv({ cls: "a4p-hub-rest", text: `아래로 내리면 ${(this.sorted.length - end).toLocaleString()}개가 이어서 보입니다` });
		}
		this.preview.syncActive();
		this.syncCursor();
		this.fillSnippets();
	}

	/**
	 * 본문에서 찾는 중이면 — 줄마다 낱말이 나오는 대목을 「본문에서」 칸에 적는다(왜 이 노트가 나왔는지 열어 보지 않고 안다).
	 * 글은 옵시디언이 읽어 둔 것을 쓴다. 줄을 그린 뒤에 채운다(읽는 동안 목록이 멈추지 않게).
	 */
	private fillSnippets(): void {
		const f = this.session.filter;
		if (!this.session.detail || f.issue || f.body.length === 0) return;
		const words = f.body.map(bodyKey).filter(Boolean);
		for (const row of Array.from(this.listEl.querySelectorAll<HTMLElement>('.a4p-hub-row[data-snip="0"]'))) {
			row.dataset.snip = "1";
			const file = this.app.vault.getAbstractFileByPath(row.dataset.path ?? "");
			const cell = row.querySelector<HTMLElement>(".a4p-hub-c-why .a4p-hub-c-t");
			if (!(file instanceof TFile) || !cell) continue;
			void this.app.vault.cachedRead(file).then(
				(text) => {
					const sn = snippetOf(text, words);
					if (!sn) return;
					cell.empty();
					cell.appendText(sn.before);
					cell.createEl("mark", { cls: "a4p-hub-hit", text: sn.hit });
					cell.appendText(sn.after);
					if (cell.parentElement) cell.parentElement.title = `${sn.before}${sn.hit}${sn.after}`;
				},
				() => undefined,
			);
		}
	}

	private rowEl(rec: NoteRecord): HTMLElement {
		const tax = this.store.taxonomy;
		const row = createDiv({ cls: "a4p-hub-row" });
		row.dataset.path = rec.path;
		// 줄을 왼쪽의 값으로 끌어다 놓으면 그 값이 붙는다(터치 화면에서는 끄지 않는다)
		if (!Platform.isMobile) row.draggable = true;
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

		const title = row.createSpan({ cls: "a4p-hub-title" });
		// 파일 이름 그대로 — 미리보기 머리줄 · 탐색기와 같은 글자여야 같은 노트로 읽힌다(앞 날짜를 떼거나 밑줄을 바꾸지 않는다)
		this.markTitle(title, rec.name);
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
		// 아이콘은 마우스가 그 줄에 올라올 때 그린다(`fillRowIcon`) — 줄마다 그려 두면 목록을 다시 그릴 때마다 그만큼 느려진다
		const del = row.createSpan({ cls: "a4p-hub-rowdel" });
		del.title = "이 노트를 휴지통으로 (영구 삭제 아님 · 옮긴 뒤 되살릴 수 있습니다)";
		return row;
	}

	/** 제목을 적는다 — 제목으로 찾는 중이면 찾는 낱말에 형광펜(왜 이 노트가 나왔는지 바로 보이게) */
	private markTitle(el: HTMLElement, text: string): void {
		const f = this.session.filter;
		const words = [...f.titles, ...f.text.split(/\s+/)].map((w) => nfc(w).toLowerCase()).filter(Boolean);
		if (words.length === 0) {
			el.setText(text);
			return;
		}
		const lower = text.toLowerCase();
		// 글자마다 「칠할지」를 적어 두고 이어진 것끼리 묶는다(낱말이 겹쳐도 한 번만 칠한다)
		const hit = new Array<boolean>(text.length).fill(false);
		for (const w of words) {
			for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + w.length)) hit.fill(true, at, at + w.length);
		}
		let i = 0;
		while (i < text.length) {
			let j = i;
			while (j < text.length && hit[j] === hit[i]) j++;
			if (hit[i]) el.createEl("mark", { cls: "a4p-hub-hit", text: text.slice(i, j) });
			else el.appendText(text.slice(i, j));
			i = j;
		}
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
		} else if (this.session.filter.body.length > 0) {
			// 본문에서 찾는 중 — 낱말이 나오는 대목은 줄을 그린 뒤에 채운다(`fillSnippets`)
			cell("why", "", "").addClass("a4p-hub-snip");
			row.dataset.snip = "0";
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
	private colHead(): HTMLElement {
		const head = this.listEl.createDiv({ cls: "a4p-hub-colhead" });
		head.dataset.sig = `${this.session.sort}|${this.session.sortReverse}`;
		// 줄 세울 수 있는 칸은 이름을 누르면 그 칸으로, 한 번 더 누르면 거꾸로
		const col = (cls: string, text: string, key?: SortKey) => {
			const el = head.createSpan({ cls, text });
			if (!key) return el;
			el.addClass("is-sortable");
			el.dataset.sort = key;
			const on = this.session.sort === key;
			el.toggleClass("is-sorted", on);
			// 표시(↓ · ↑)는 스타일이 그린다 — 칸 이름 글자는 그대로 둔다
			if (on) el.dataset.dir = this.session.sortReverse ? "up" : "down";
			el.title = on ? `${SORT_LABEL[key]}으로 줄 세운 중 — 누르면 거꾸로` : `누르면 ${SORT_LABEL[key]}으로 줄 세우기`;
			el.addEventListener("click", () => this.sortBy(key));
			return el;
		};
		col("", "");
		col("", "날짜", "date");
		col("a4p-hub-wcol", "영역", "world");
		col("", "제목", "name");
		if (this.session.filter.issue) col("a4p-hub-c a4p-hub-c-why", "걸린 까닭");
		else if (this.session.filter.body.length > 0) col("a4p-hub-c a4p-hub-c-why", "본문에서");
		col("a4p-hub-c a4p-hub-c-path", "폴더", "folder");
		col("a4p-hub-c a4p-hub-c-o", this.axisName("O"));
		col("a4p-hub-c a4p-hub-c-d", this.axisName("D"));
		col("a4p-hub-c a4p-hub-c-tags", "태그");
		col("", "단계", "route");
		return head;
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
		this.noteRecent();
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
		// ⇧+클릭 · 끌어 고르기를 터치 화면에서 대신한다 — 마지막으로 고른 줄부터 이 줄까지
		if (this.lastChecked && this.lastChecked !== rec.path && this.selected.has(this.lastChecked) && !picked) {
			menu.addItem((it) =>
				it
					.setTitle("여기까지 모두 고르기")
					.setIcon("list-checks")
					.onClick(() => this.toggleCheck(rec.path, true)),
			);
		}
		menu.addItem((it) =>
			it
				.setTitle(many ? `고른 ${this.selected.size.toLocaleString()}개의 링크 복사` : "링크 복사")
				.setIcon("link")
				.onClick(() => void this.copyLinks(many ? this.selectedRecords() : [rec])),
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
					known || !editable ? () => this.pick(axis, v) : (e) => this.fixMenu(e, path, axis, v, false),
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
		if (editable) this.renderRelated(el, file, rec);
	}

	/**
	 * 이어진 노트 — 이 노트를 링크한 노트 · 값(주제 · 태그)이 겹치는 노트. 한 줄로 접혀 있다가 누르면 펼친다(펼친 것을 기억한다).
	 * 줄을 누르면 그 노트를 이어서 미리보기(← · Esc로 돌아온다). 값 노트 · 빼고 보는 폴더의 노트에는 그리지 않는다.
	 */
	private renderRelated(el: HTMLElement, file: TFile, rec: NoteRecord): void {
		const index = this.store.index;
		const back = backlinksOf(file.path, this.app.metadataCache.resolvedLinks)
			.map((p) => this.app.vault.getAbstractFileByPath(p))
			.filter((f): f is TFile => f instanceof TFile && f.extension === "md");
		const similar = similarNotes(rec, index.listWord(), REL_SIMILAR);
		if (back.length === 0 && similar.length === 0) return;
		const open = this.session.expanded.has("pv-rel");
		const box = el.createDiv({ cls: "a4p-hub-rel" });
		box.toggleClass("is-open", open);
		const head = box.createDiv({ cls: "a4p-hub-rel-head" });
		const parts = [back.length > 0 ? `링크한 노트 ${back.length.toLocaleString()}` : "", similar.length > 0 ? `값이 겹치는 노트 ${similar.length}` : ""].filter(Boolean);
		head.createSpan({ cls: "a4p-hub-rel-caret", text: open ? "▾" : "▸" });
		head.createSpan({ cls: "a4p-hub-rel-name", text: "이어진 노트" });
		head.createSpan({ cls: "a4p-hub-rel-n", text: parts.join(" · ") });
		head.title = open ? "누르면 접기" : "이 노트를 링크한 노트 · 주제나 태그가 겹치는 노트 — 누르면 펼치기";
		head.addEventListener("click", () => {
			if (open) this.session.expanded.delete("pv-rel");
			else this.session.expanded.add("pv-rel");
			this.plugin.saveSessionSoon();
			this.preview.refreshProps();
		});
		if (!open) return;
		const row = (into: HTMLElement, target: TFile, note: string, title: string): void => {
			const r = into.createDiv({ cls: "a4p-hub-rel-row" });
			r.createSpan({ cls: "a4p-hub-rel-title", text: target.basename });
			if (note) r.createSpan({ cls: "a4p-hub-rel-why", text: note });
			r.title = `${target.path}${title ? `\n${title}` : ""}\n누르면 이어서 미리보기(← 로 돌아옵니다)`;
			r.addEventListener("click", () => this.preview.follow(target));
		};
		if (back.length > 0) {
			const sec = box.createDiv({ cls: "a4p-hub-rel-sec" });
			const sh = sec.createDiv({ cls: "a4p-hub-rel-sh" });
			sh.createSpan({ text: "이 노트를 링크한 노트" });
			// 링크한 노트가 많으면 목록에서 보는 편이 낫다 — 그 노트들만 모은다(값 없는 노트도 함께)
			const all = sh.createSpan({ cls: "a4p-hub-clear", text: "목록으로 보기" });
			all.title = "이 노트를 링크한 노트들만 목록에 모읍니다(조건 줄의 📂 칩을 빼면 풀립니다)";
			all.addEventListener("click", () => {
				const filter = emptyFilter();
				filter.scope = { label: `「${file.basename}」을(를) 링크한 노트`, folders: [], files: back.map((f) => nfc(f.path)) };
				this.plugin.applyFilter(filter);
			});
			back.sort((a, b) => b.stat.mtime - a.stat.mtime);
			for (const f of back.slice(0, REL_BACKLINKS)) row(sec, f, "", "");
			if (back.length > REL_BACKLINKS) sec.createDiv({ cls: "a4p-hub-rel-more", text: `… 그 밖에 ${(back.length - REL_BACKLINKS).toLocaleString()}개 — 「목록으로 보기」` });
		}
		if (similar.length > 0) {
			const sec = box.createDiv({ cls: "a4p-hub-rel-sec" });
			sec.createDiv({ cls: "a4p-hub-rel-sh" }).createSpan({ text: "값이 겹치는 노트" });
			const tax = this.store.taxonomy;
			for (const s of similar) {
				const target = this.app.vault.getAbstractFileByPath(s.rec.path);
				if (!(target instanceof TFile)) continue;
				const names = s.shared.map((x) => (x.kind === "tags" ? `#${x.value}` : (tax.byValue[x.kind].get(x.value)?.bare ?? x.value)));
				row(sec, target, names.length > 3 ? `${names.slice(0, 3).join(" · ")} +${names.length - 3}` : names.join(" · "), `겹치는 값: ${names.join(" · ")}`);
			}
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
			menu.addItem((it) => it.setTitle("이 값으로 좁히기").setIcon("filter").onClick(() => this.pick(axis, value)));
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
		const hint = el.createSpan({ cls: "a4p-hub-listhead-hint", text: `W O R D T는 값 붙이기 · 1~${Math.max(1, Math.min(9, this.store.taxonomy.entries.R.length))}은 단계 · Delete는 휴지통 · F2는 이름 바꾸기` });
		hint.title = [
			"↑↓ 줄 옮기기(미리보기가 따라옵니다) · 스페이스 고르기 · Enter 열기",
			`W · O · R · D · T — 가리키는 줄(고른 줄이 있으면 모두)에 World · Outcome · 단계 · ${this.axisName("D")} · 태그 붙이기. 붙이면 바로 아래 줄로 넘어갑니다`,
			`숫자 — 단계를 바로 정하기: ${this.store.taxonomy.entries.R.map((e, i) => `${i + 1} ${e.bare}`).join(" · ")}`,
			`네모 칸을 끌면 여러 줄 · ${KEY.shift}+클릭은 사이를 모두 · ${KEY.mod}+A 모두`,
			"Delete 휴지통으로 · F2 이름 바꾸기 · E 본문 고치기",
		].join("\n");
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
		more.title = "템플릿으로 분류 · 값 입히기 · 속성 고치기 · 링크 목록 복사";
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
		menu.addSeparator();
		menu.addItem((it) => it.setTitle("링크 목록 복사 (다른 노트에 붙여 넣기)").setIcon("link").onClick(() => void this.copyLinks(recs())));
		// 키보드로 눌렀을 때(좌표 없음)는 단추 아래에 연다
		if (e.detail === 0) {
			const box = anchor.getBoundingClientRect();
			menu.showAtPosition({ x: box.left, y: box.bottom + 4 });
		} else menu.showAtMouseEvent(e);
	}

	/**
	 * 노트들의 링크를 클립보드에 — 하나면 `[[이름]]`, 여럿이면 목록(`- [[이름]]`)으로. 설교 · 글 노트에 붙여 넣어 자료 모음을 만든다.
	 * 노트는 바뀌지 않는다. 이름이 같은 노트가 볼트에 또 있으면 경로를 붙여 헷갈리지 않게 한다.
	 */
	private async copyLinks(recs: NoteRecord[]): Promise<void> {
		if (recs.length === 0) return;
		const text = linkList(recs, (name) => this.nameCount(name));
		try {
			await navigator.clipboard.writeText(text);
			this.plugin.notice(recs.length === 1 ? `링크를 복사했습니다: ${text}` : `노트 ${recs.length.toLocaleString()}개의 링크 목록을 복사했습니다 — 다른 노트에 붙여 넣으세요.`);
		} catch (e) {
			console.error("A4P WORD 허브: 클립보드에 쓰지 못했습니다", e);
			this.plugin.notice("클립보드에 복사하지 못했습니다.");
		}
	}

	/** 볼트에서 그 이름(확장자 없는 파일 이름)을 가진 마크다운 노트 수 — 링크가 헷갈리는지 볼 때 */
	private nameCount(name: string): number {
		if (!this.nameCounts) {
			const map = new Map<string, number>();
			for (const f of this.app.vault.getMarkdownFiles()) {
				const k = nfc(f.basename).toLowerCase();
				map.set(k, (map.get(k) ?? 0) + 1);
			}
			this.nameCounts = map;
			// 볼트는 곧 바뀔 수 있다 — 잠깐만 들고 있는다
			window.setTimeout(() => (this.nameCounts = null), 3000);
		}
		return this.nameCounts.get(name.toLowerCase()) ?? 0;
	}

	private nameCounts: Map<string, number> | null = null;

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
		// 색인이 되살린 노트를 다시 잡을 때까지 — 기기가 바쁘면 몇 초 걸린다
		this.pendingCursor = { path: nfc(back[0]), until: Date.now() + 15000 };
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
		if (kind === "list") {
			this.listEl.scrollTop = this.seen.list;
			this.fillSoon();
		}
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
			toggleValue: (axis, value) => this.pick(axis, value),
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

	// ── 즐겨찾기 차림표(위쪽 책갈피 단추) ───────────────────

	private viewsMenu(e: MouseEvent): void {
		const views = this.plugin.settings.savedViews;
		const at = findFavorite(views, this.session.filter);
		const menu = new Menu().setUseNativeMenu(false);
		views.forEach((v, i) => {
			menu.addItem((it) =>
				it
					.setTitle(v.name)
					.setIcon("star")
					.setChecked(i === at)
					.onClick(() => this.applyFavorite(i)),
			);
		});
		if (views.length === 0) menu.addItem((it) => it.setTitle("담아 둔 즐겨찾기가 없습니다").setDisabled(true));
		menu.addSeparator();
		menu.addItem((it) =>
			it
				.setTitle(at >= 0 ? "지금 조합은 이미 담겨 있습니다" : "지금 조합 담기…")
				.setIcon("plus")
				.setDisabled(at >= 0 || isEmptyFilter(favoriteFilter(this.session.filter)))
				.onClick(() => this.saveFavorite()),
		);
		// 이름 바꾸기 · 차례 · 빼기 — 칩의 우클릭 · 끌기와 같은 일을 단추로(터치 화면에서도)
		if (views.length > 0) menu.addItem((it) => it.setTitle("즐겨찾기 정리…").setIcon("list").onClick(() => this.manageFavorites()));
		menu.showAtMouseEvent(e);
	}

	private manageFavorites(): void {
		const views = () => this.plugin.settings.savedViews;
		new FavModal(this.app, {
			views,
			describe: (v) => describeFilter(v.filter, this.store.taxonomy),
			rename: (i) => this.renameFavoriteAt(i),
			move: (i, delta) => {
				const name = views()[i]?.name ?? "";
				return this.setFavorites(moveFavorite(views(), i, delta), `「${name}」의 자리를 옮겼습니다`);
			},
			remove: (i) => {
				const name = views()[i]?.name ?? "";
				return this.setFavorites(removeFavorite(views(), i), `즐겨찾기에서 뺐습니다: ${name} (노트는 그대로입니다)`);
			},
			apply: (i) => this.applyFavorite(i),
		}).open();
	}

	/** of = 담을 조합(「최근」의 조합을 담을 때). 없으면 지금 조건 */
	private saveFavorite(of?: FilterState): void {
		const views = this.plugin.settings.savedViews;
		if (views.length >= FAVORITES_MAX) {
			this.plugin.notice(`즐겨찾기는 ${FAVORITES_MAX}개까지 담을 수 있습니다 — 안 쓰는 것을 우클릭해 빼 주세요.`);
			return;
		}
		const filter = favoriteFilter(of ?? this.session.filter);
		const lines = ["이름을 붙여 두면 위쪽 즐겨찾기 줄에서 한 번에 부를 수 있습니다."];
		if (!of && this.session.filter.scope) lines.push("탐색기에서 고른 묶음은 즐겨찾기에 담기지 않습니다(값 · 태그 · 폴더 · 연도 · 찾는 글자만).");
		new NameModal(this.app, {
			title: of ? "이 조합을 즐겨찾기에 담기" : "지금 조합을 즐겨찾기에 담기",
			lines,
			initial: describeFilter(filter, this.store.taxonomy).slice(0, 40),
			cta: "담기",
			validate: (name) => favoriteNameProblem(this.plugin.settings.savedViews, name),
			onSubmit: async (name) => this.setFavorites(addFavorite(this.plugin.settings.savedViews, name, filter, of ? {} : this.look()), `즐겨찾기에 담았습니다: ${name.trim()}`),
		}).open();
	}

	/** 축별 값 목록 → 고르기 창의 항목. 축별로 모으고(World는 대분류별로) PKM 폴더의 순서로 줄 세운다 */
	private axisItems(lists: Record<AxisId, string[]>): PickItem[] {
		const tax = this.store.taxonomy;
		return AXES.flatMap((a) => {
			const rank = valueRanks(tax, a);
			return lists[a]
				.slice()
				.sort((x, y) => rank(x) - rank(y) || compareKo(x, y))
				.map((v) => ({ value: v, label: v, ...groupOfValue(tax, a, v, this.axisName(a)) }));
		});
	}

	// ── 점검 ──────────────────────────────────────────────

	private renderHealth(): void {
		const el = this.healthEl;
		el.empty();
		this.healthBtn.toggleClass("is-on", this.session.healthOpen);
		if (!this.session.healthOpen || this.store.state !== "ready") return;
		const h = this.health();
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
			// 카드는 한 줄(숫자 + 이름)로 작게 — 축별 건수 같은 자세한 내용은 마우스를 올리면 보인다(목록의 자리를 덜 차지하게)
			c.title = [detail, n > 0 ? "누르면 이 노트들만 목록에 모읍니다" : "해당하는 노트가 없습니다"].filter(Boolean).join("\n");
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
				const items = this.axisItems(h.unused);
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
				const items = this.axisItems(lists);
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
		this.typedLast = true;
		this.showSuggest();
		if (this.textTimer !== null) window.clearTimeout(this.textTimer);
		this.textTimer = window.setTimeout(() => {
			this.textTimer = null;
			// 치는 동안에는 이름 찾기만 — 「w:201」 같은 조각은 Enter를 눌러야 조건이 된다.
			// 본문을 찾는 중이면 치는 글자로 제목을 좁히지 않는다(Enter를 눌러야 본문에서 찾는다)
			this.applyText(this.bodyMode ? "" : parseQuery(this.inputEl.value, this.store.taxonomy).text);
		}, 140);
	}

	private applyText(text: string): void {
		if (this.session.filter.text === text) return;
		this.mutate((f) => (f.text = text));
	}

	// ── 제목 낱말 — 찾기 칸에서 Tab ─────────────────────────

	/**
	 * 찾기 칸의 Tab · Enter · ⌫. Tab · Enter = 친 것을 조건으로 건다(낱말은 제목 낱말로). 빈 칸의 ⌫ = 마지막 제목 낱말 빼기.
	 * 한글은 마지막 글자가 조합 중일 때 Tab · Enter가 온다 — 포커스가 넘어가지 않게 막고, 조합이 끝난 뒤(글자가 칸에 들어간 뒤) 건다.
	 */
	private onInputKey(e: KeyboardEvent): void {
		const plain = !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
		// Enter도 Tab처럼 건다 — 다만 Enter가 이미 하던 일이 먼저다:
		// 추천 줄을 가리키는 중이면 그 값을 걸고, 낱말을 친 뒤 ↑↓로 줄을 골랐으면 그 노트를 연다(둘 다 화면의 키 처리가 한다)
		const enterAdds = e.key === "Enter" && plain && !(this.sugEl && this.sugAt >= 0) && (this.typedLast || !this.cursor);
		// ⇧+Enter — 친 것을 본문에서 찾는다(찾기 칸이 제목 방식이어도)
		const toBody = e.key === "Enter" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
		if ((e.key === "Tab" && plain) || enterAdds || toBody) {
			if (!this.inputEl.value.trim()) return;
			e.preventDefault();
			e.stopPropagation();
			const asBody = toBody || this.bodyMode;
			if (!e.isComposing) {
				this.commitTyped(asBody);
				return;
			}
			let done = false;
			const go = () => {
				if (done) return;
				done = true;
				this.commitTyped(asBody);
			};
			this.inputEl.addEventListener("compositionend", () => window.setTimeout(go, 0), { once: true });
			// 조합이 이미 끝난 채로 온 경우
			window.setTimeout(go, 150);
			return;
		}
		const f = this.session.filter;
		if (e.key === "Backspace" && !e.isComposing && !this.inputEl.value && f.titles.length + f.body.length > 0 && !e.metaKey && !e.ctrlKey) {
			e.preventDefault();
			e.stopPropagation();
			// 지금 찾는 쪽(제목 / 본문)에 건 낱말부터 뺀다 — 그쪽에 없으면 다른 쪽
			const fromBody = f.body.length > 0 && (this.bodyMode || f.titles.length === 0);
			if (!e.repeat) this.mutate((x) => (fromBody ? x.body.pop() : x.titles.pop()));
		}
	}

	/**
	 * 찾기 칸에 친 것을 조건으로 건다 — 낱말은 제목 낱말로(띄어 쓴 낱말마다 하나), 「w:201 #태그」 조각은 값 · 태그로.
	 * 칸은 비워 다음 낱말을 바로 칠 수 있게 한다. 건 것이 있으면 true.
	 */
	private commitTyped(asBody = this.bodyMode): boolean {
		const raw = this.inputEl.value;
		if (!raw.trim()) return false;
		this.typedLast = false;
		this.committedAt = Date.now();
		const tax = this.store.taxonomy;
		const q = parseQuery(raw, tax);
		const words = q.text.split(/\s+/).filter(Boolean);
		if (this.textTimer !== null) {
			window.clearTimeout(this.textTimer);
			this.textTimer = null;
		}
		this.hideSuggest();
		this.inputEl.value = q.unresolved.join(" ");
		this.mutate((f) => {
			for (const a of q.adds) {
				const list = a.exclude ? f.axes[a.axis].exclude : f.axes[a.axis].include;
				if (list.includes(a.value)) continue;
				if (a.exclude) pickExclude(f, a.axis, a.value, tax);
				else pickInclude(f, a.axis, a.value, tax);
			}
			for (const t of q.tags) if (!f.tags.includes(t)) f.tags.push(t);
			addBody(f, q.body);
			// 본문은 친 것을 구절 그대로 찾는다(「하나님의 나라」) · 제목은 낱말마다 따로
			if (asBody) addBody(f, [q.text]);
			else addTitles(f, words);
			f.text = "";
			for (const axis of AXES) for (const v of f.axes[axis].include) this.openGroupOf(axis, v);
		});
		if (q.unresolved.length > 0) this.plugin.notice(`맞는 값을 찾지 못했습니다: ${q.unresolved.join(" ")}`);
		this.inputEl.focus();
		return true;
	}

	// ── 찾기 칸의 값 추천 ───────────────────────────────────

	/** 볼트 전체에서 값 · 태그가 쓰인 수 — 추천 줄의 숫자와 차례에 쓴다(지금 조건과 상관없다) */
	private valueTotals(): Pick<SuggestSource, "axes" | "tags"> {
		if (this.totals) return this.totals;
		const axes: Record<AxisId, Map<string, number>> = { W: new Map(), O: new Map(), R: new Map(), D: new Map() };
		const tags = new Map<string, number>();
		for (const rec of this.store.index.list()) {
			for (const axis of AXES) for (const v of rec.values[axis]) axes[axis].set(v, (axes[axis].get(v) ?? 0) + 1);
			for (const t of rec.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
		}
		return (this.totals = { axes, tags });
	}

	/** 찾기 칸의 마지막 낱말에 맞는 값 · 태그를 칸 바로 아래에 띄운다 — 맞는 것이 없으면 걷는다 */
	private showSuggest(): void {
		if (this.store.state !== "ready") return;
		const { word } = lastWord(this.inputEl.value);
		const f = this.session.filter;
		const skip = new Set<string>();
		for (const axis of AXES) for (const v of f.axes[axis].include) skip.add(`${axis}\n${v}`);
		for (const t of f.tags) skip.add(`tag\n${t}`);
		this.sugItems = word ? suggest(word, { tax: this.store.taxonomy, ...this.valueTotals() }, skip) : [];
		this.sugAt = -1;
		if (this.sugItems.length === 0) {
			this.hideSuggest();
			return;
		}
		const el = (this.sugEl ??= this.rootEl.createDiv({ cls: "a4p-hub-sug" }));
		el.empty();
		const box = this.rootEl.getBoundingClientRect();
		const at = this.inputEl.getBoundingClientRect();
		el.style.left = `${at.left - box.left}px`;
		el.style.top = `${at.bottom - box.top + 4}px`;
		el.style.width = `${Math.max(280, at.width)}px`;
		el.createDiv({
			cls: "a4p-hub-sug-head",
			text: this.bodyMode
				? `「${word}」 — Enter: 본문에서 찾기 · ↓ 로 골라 Enter: 아래의 값 · 태그로 걸기`
				: `「${word}」 — Enter · Tab: 제목 낱말로 걸기 · ${KEY.shift}+Enter: 본문에서 찾기 · ↓ 로 골라 Enter: 아래의 값 · 태그로 걸기`,
		});
		this.sugItems.forEach((it, i) => {
			const row = el.createDiv({ cls: `a4p-hub-sug-row is-${it.kind}` });
			row.dataset.i = String(i);
			row.createSpan({ cls: "a4p-hub-sug-name", text: it.kind === "tag" ? `#${it.value}` : displayValue(it.value) });
			row.createSpan({ cls: "a4p-hub-sug-kind", text: `${it.kind === "tag" ? "태그" : this.axisName(it.kind)} · 노트 ${it.count.toLocaleString()}개` });
			// 찾기 칸이 포커스를 잃기 전에 처리한다
			row.addEventListener("mousedown", (e) => {
				e.preventDefault();
				this.applySuggest(i);
			});
			row.addEventListener("mousemove", () => {
				if (this.sugAt === i) return;
				this.sugAt = i;
				this.syncSuggest();
			});
		});
	}

	private hideSuggest(): void {
		this.sugEl?.remove();
		this.sugEl = null;
		this.sugItems = [];
		this.sugAt = -1;
	}

	private syncSuggest(): void {
		this.sugEl?.querySelectorAll<HTMLElement>(".a4p-hub-sug-row").forEach((row, i) => row.toggleClass("is-cursor", i === this.sugAt));
	}

	/** 추천 줄을 고른다 — 그 낱말을 찾기 칸에서 떼고 값(태그)을 조건에 건다. 앞에 적어 둔 낱말은 이름 찾기로 남는다 */
	private applySuggest(index: number): void {
		const it = this.sugItems[index];
		if (!it) return;
		const { head } = lastWord(this.inputEl.value);
		this.inputEl.value = head;
		if (this.textTimer !== null) {
			window.clearTimeout(this.textTimer);
			this.textTimer = null;
		}
		this.hideSuggest();
		const tax = this.store.taxonomy;
		this.mutate((f) => {
			f.text = parseQuery(head, tax).text;
			if (it.kind === "tag") {
				if (!f.tags.includes(it.value)) f.tags.push(it.value);
				return;
			}
			if (!f.axes[it.kind].include.includes(it.value)) pickInclude(f, it.kind, it.value, tax);
			this.openGroupOf(it.kind, it.value);
		});
		this.inputEl.focus();
	}

	/** 찾기 칸에서 받은 키를 추천 목록이 쓴다 — 썼으면 true */
	private suggestKey(e: KeyboardEvent): boolean {
		if (!this.sugEl || this.sugItems.length === 0) return false;
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			const n = this.sugItems.length;
			// 맨 위에서 ↑ 는 찾기 칸으로 돌아간다(그냥 Enter = 이름 찾기)
			this.sugAt = e.key === "ArrowDown" ? Math.min(n - 1, this.sugAt + 1) : Math.max(-1, this.sugAt - 1);
			this.syncSuggest();
			return true;
		}
		if (e.key === "Enter" && this.sugAt >= 0) {
			this.applySuggest(this.sugAt);
			return true;
		}
		if (e.key === "Escape") {
			this.hideSuggest();
			return true;
		}
		return false;
	}

	/** 찾기 칸의 「w:201 d:십자가 #태그」 조각을 조건으로 옮긴다. 옮긴 것이 있으면 true */
	private commitTokens(): boolean {
		const q = parseQuery(this.inputEl.value, this.store.taxonomy);
		if (q.adds.length === 0 && q.tags.length === 0 && q.body.length === 0) {
			if (q.unresolved.length > 0) this.plugin.notice(`맞는 값을 찾지 못했습니다: ${q.unresolved.join(" ")}`);
			return false;
		}
		this.inputEl.value = [...q.unresolved, q.text].filter(Boolean).join(" ");
		this.mutate((f) => {
			for (const a of q.adds) {
				const list = a.exclude ? f.axes[a.axis].exclude : f.axes[a.axis].include;
				if (list.includes(a.value)) continue;
				if (a.exclude) pickExclude(f, a.axis, a.value, this.store.taxonomy);
				else pickInclude(f, a.axis, a.value, this.store.taxonomy);
			}
			for (const t of q.tags) if (!f.tags.includes(t)) f.tags.push(t);
			addBody(f, q.body);
			f.text = q.text;
			for (const axis of AXES) for (const v of f.axes[axis].include) this.openGroupOf(axis, v);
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

		// 찾기 칸 아래에 값 추천이 떠 있으면 ↑↓ · Enter · Esc는 그 목록이 먼저 받는다
		if (inInput && this.suggestKey(e)) {
			e.preventDefault();
			e.stopPropagation();
			if (e.key === "Escape") this.lastEsc = e;
			return;
		}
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
		// ⌥1 ~ ⌥9 — 그 차례의 즐겨찾기 부르기(글쇠 자리로 본다 — 맥에서 ⌥+숫자는 다른 글자가 된다)
		const favKey = e.altKey && !e.metaKey && !e.ctrlKey ? /^Digit([1-9])$/.exec(e.code) : null;
		if (favKey && Number(favKey[1]) <= this.plugin.settings.savedViews.length) {
			e.preventDefault();
			if (!e.repeat) this.applyFavorite(Number(favKey[1]) - 1);
			return;
		}
		// ⌘[ · ⌘] — 조건 뒤로 / 앞으로(글쇠 자리로 본다)
		if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
			e.preventDefault();
			if (!e.repeat) this.goHistory(e.code === "BracketLeft" ? -1 : 1);
			return;
		}
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			if (this.session.view !== "list") return;
			e.preventDefault();
			this.move(e.key === "ArrowDown" ? 1 : -1, e.repeat);
			// 빈 찾기 칸에서 내려왔으면 목록으로 넘어간다 — 그래야 W · O · R · D · 숫자 · E가 글자로 들어가지 않고 제 일을 한다.
			// 낱말을 치던 중이면 칸에 남는다(↑↓로 고르고 Enter로 열거나, 이어서 더 칠 수 있게)
			if (inInput && !this.inputEl.value) this.listEl.focus({ preventScroll: true });
			return;
		}
		// ? — 도움말 · / — 찾기 칸으로(둘 다 찾기 칸 밖에서만)
		if (!inInput && !e.metaKey && !e.ctrlKey && !e.altKey && !(target instanceof HTMLButtonElement)) {
			if (e.key === "?") {
				e.preventDefault();
				if (!e.repeat) this.openHelp();
				return;
			}
			if (e.key === "/") {
				e.preventDefault();
				this.inputEl.focus();
				this.inputEl.select();
				return;
			}
		}
		// Delete(맥은 ⌘⌫도) — 휴지통으로. 찾기 칸에 글자가 있으면 글자 지우기가 먼저다.
		// 찾기 칸 안의 ⌘⌫는 늘 글자 지우기다 — 칸을 비우려고 한 번 더 누른 것이 노트를 옮기면 안 된다
		const delKey = e.key === "Delete" || (e.key === "Backspace" && (e.metaKey || e.ctrlKey) && !inInput);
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
		// W · O · R · D · T — 가리키는 줄(고른 줄이 있으면 그 줄 모두)에 그 축의 값 붙이기. 숫자 = 단계를 바로 정하기.
		// 글자는 e.code로 본다(한글 자판에서 e.key는 「ㅈ」 · 「ㅐ」).
		if (!inInput && !e.metaKey && !e.ctrlKey && !e.altKey && !(target instanceof HTMLButtonElement) && this.session.view === "list") {
			const axis = QUICK_KEYS[e.code];
			const digit = /^Digit([1-9])$/.exec(e.code);
			if (axis || (digit && !e.shiftKey)) {
				// 누르고 있어도 한 번만
				if (e.repeat) {
					e.preventDefault();
					return;
				}
				if (axis ? this.quickAdd(axis) : this.quickRoute(Number(digit?.[1]) - 1)) e.preventDefault();
				return;
			}
		}
		if (e.key === " " && !inInput && !(target instanceof HTMLButtonElement) && this.session.view === "list" && this.cursor) {
			e.preventDefault();
			this.toggleCheck(this.cursor, e.shiftKey);
			return;
		}
		if (e.key === "Enter") {
			if (target instanceof HTMLButtonElement) return;
			e.preventDefault();
			// 한글을 조합하다 누른 Enter는 입력기에 따라 한 번 더 온다 — 낱말을 건 직후의 Enter가 가리키던 노트를 열어 창을 닫지 않게
			if (inInput && Date.now() - this.committedAt < 350) return;
			if (inInput && this.commitTokens()) return;
			if (this.cursor) this.openPath(this.cursor);
		}
	}

	// ── 끌어다 놓아 값 붙이기 ───────────────────────────────

	/**
	 * 목록의 줄을 왼쪽 값 줄로 끌어다 놓으면 그 값이 붙는다(단계는 바꾼다 · 태그 줄이면 태그를 더한다).
	 * 고른 줄 가운데 하나를 끌면 고른 줄 모두. 노트 하나는 바로 쓰고(되돌리기로 돌린다), 여럿이면 바뀔 내용을 먼저 보여 준다.
	 */
	private bindDrop(): void {
		this.listEl.addEventListener("dragstart", (e) => {
			const target = e.target as HTMLElement;
			const row = target.closest<HTMLElement>(".a4p-hub-row");
			const path = row?.dataset.path;
			// 네모 칸에서 시작한 끌기는 「여러 줄 고르기」다
			if (!row || !path || target.closest(".a4p-hub-cb")) {
				e.preventDefault();
				return;
			}
			const paths = this.selected.has(path) ? this.selectedRecords().map((r) => r.path) : [path];
			this.dragPaths = paths;
			this.rootEl.addClass("is-dragging-notes");
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = "copy";
				e.dataTransfer.setData("text/plain", paths.length === 1 ? (row.querySelector(".a4p-hub-title")?.textContent ?? path) : `노트 ${paths.length}개`);
				if (paths.length > 1) {
					const ghost = document.body.createDiv({ cls: "a4p-hub-dragghost", text: `노트 ${paths.length.toLocaleString()}개` });
					e.dataTransfer.setDragImage(ghost, 10, 10);
					window.setTimeout(() => ghost.remove(), 0);
				}
			}
		});
		this.listEl.addEventListener("dragend", () => this.endNoteDrag());
		const targetOf = (e: DragEvent): { el: HTMLElement; kind: AxisId | "tags"; value: string } | null => {
			if (!this.dragPaths) return null;
			const el = (e.target as HTMLElement).closest<HTMLElement>(".a4p-hub-fv[data-key]");
			const parts = el?.dataset.key?.split("|") ?? [];
			if (!el || parts.length < 3) return null;
			const kind = parts[1];
			const value = parts.slice(2).join("|");
			if (kind === "tags") return { el, kind, value };
			// 값 노트가 있는 값에만 놓을 수 있다 — 묶음 · 「값 없음」 · 목록 밖 값에는 놓지 못한다
			if ((AXES as string[]).includes(kind) && this.store.taxonomy.byValue[kind as AxisId].has(value)) return { el, kind: kind as AxisId, value };
			return null;
		};
		this.railEl.addEventListener("dragover", (e) => {
			const t = targetOf(e);
			if (!t) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
			if (!t.el.hasClass("is-drop")) {
				this.railEl.querySelectorAll(".is-drop").forEach((x) => x.removeClass("is-drop"));
				t.el.addClass("is-drop");
			}
		});
		this.railEl.addEventListener("dragleave", (e) => (e.target as HTMLElement).closest?.(".a4p-hub-fv")?.removeClass("is-drop"));
		this.railEl.addEventListener("drop", (e) => {
			const t = targetOf(e);
			const paths = this.dragPaths;
			this.endNoteDrag();
			if (!t || !paths) return;
			e.preventDefault();
			this.dropValue(paths, t.kind, t.value);
		});
	}

	private endNoteDrag(): void {
		this.dragPaths = null;
		this.rootEl.removeClass("is-dragging-notes");
		this.railEl.querySelectorAll(".is-drop").forEach((x) => x.removeClass("is-drop"));
	}

	/** 끌어다 놓은 노트들에 그 값을 붙인다 — 고칠 수 없는 노트(값 노트 · 빼고 볼 폴더)는 뺀다 */
	private dropValue(paths: string[], kind: AxisId | "tags", value: string): void {
		const ok = paths.filter((p) => this.store.inScope(nfc(p)));
		if (ok.length === 0) {
			this.plugin.notice("이 노트는 허브에서 고치지 않습니다(PKM 폴더의 값 노트 · 빼고 보는 폴더).");
			return;
		}
		const op: EditOp = kind === "tags" ? { kind: "tagAdd", value } : kind === "R" ? { kind: "set", axis: "R", value } : { kind: "add", axis: kind, value };
		const name = kind === "tags" ? `#${value}` : value;
		const label = kind === "R" ? `단계 → ${value}` : `${name} 더하기`;
		if (ok.length > 1) {
			this.plugin.actions.confirm(ok, [op], label);
			return;
		}
		void this.plugin.actions.now(ok[0], [op], label).then((changed) => {
			this.plugin.notice(changed ? `${label} — 잘못됐으면 「되돌리기」` : `이미 ${kind === "R" ? "그 단계" : "그 값을 가진"} 노트입니다.`);
		});
	}

	// ── 키 하나로 분류 ─────────────────────────────────────

	/** 키로 고칠 노트 — 고른 줄이 있으면 그 줄 모두, 없으면 미리보기에 보이는 노트, 그것도 없으면 가리키는 줄(Delete와 같은 차례) */
	private quickTargets(): string[] {
		if (this.selected.size > 0) return this.selectedRecords().map((r) => r.path);
		const path = this.preview.file?.path ?? this.cursor;
		return path ? [path] : [];
	}

	/** 그 노트 하나를 키로 고쳐도 되는가 — 값 노트 · 빼고 볼 폴더 · 본문을 고치는 중인 노트는 안 된다 */
	private quickOne(path: string): NoteRecord | null {
		const rec = this.store.index.get(nfc(path));
		if (!rec || !this.store.inScope(nfc(path))) {
			this.plugin.notice("이 노트는 허브에서 고치지 않습니다(PKM 폴더의 값 노트 · 빼고 보는 폴더).");
			return null;
		}
		return rec;
	}

	/** W · O · R · D · T — 고르기 창을 띄워 값을 붙인다. 노트 하나면 붙인 뒤 바로 아래 줄로 넘어간다. 키를 받았으면 true */
	private quickAdd(axis: AxisId | "tags"): boolean {
		const paths = this.quickTargets();
		if (paths.length === 0) {
			this.plugin.notice("먼저 ↑↓로 줄을 가리키거나 네모 칸으로 골라 주세요.");
			return true;
		}
		const actions = this.plugin.actions;
		if (paths.length > 1) {
			const records = this.selectedRecords();
			if (axis === "tags") actions.bulkTag(records);
			else actions.bulkAxis(records, axis);
			return true;
		}
		const rec = this.quickOne(paths[0]);
		if (!rec) return true;
		const next = this.nextAfter(rec.path);
		const done = () => this.advance(rec.path, next);
		if (axis === "tags") actions.pickTag(rec.path, rec.tags, done);
		else actions.pickAdd(rec.path, axis, rec.values[axis], done);
		return true;
	}

	/** 숫자 키 — 단계를 그 차례의 값으로(1 = 첫 단계). 그 차례의 단계가 없으면 키를 받지 않는다 */
	private quickRoute(index: number): boolean {
		const entry = this.store.taxonomy.entries.R[index];
		if (!entry) return false;
		const paths = this.quickTargets();
		if (paths.length === 0) return false;
		if (paths.length === 1) {
			const rec = this.quickOne(paths[0]);
			if (!rec) return true;
			if (rec.values.R.length === 1 && rec.values.R[0] === entry.value) {
				this.plugin.notice(`이미 「${entry.bare}」 단계입니다.`);
				return true;
			}
			const next = this.nextAfter(rec.path);
			void this.plugin.actions.routeTo([rec.path], entry.value).then((ok) => {
				if (!ok) return;
				this.plugin.notice(`단계 → ${entry.bare} · ${rec.name} (잘못됐으면 「되돌리기」)`);
				this.advance(rec.path, next);
			});
			return true;
		}
		void this.plugin.actions.routeTo(paths, entry.value);
		return true;
	}

	/** 목록에서 그 노트 바로 아래 줄 — 맨 끝이면 null */
	private nextAfter(path: string): string | null {
		const i = this.sorted.findIndex((r) => r.path === path);
		return i >= 0 ? (this.sorted[i + 1]?.path ?? null) : null;
	}

	/**
	 * 값을 붙인 뒤 — 바로 아래 줄로 넘어간다. 붙인 값 때문에 그 노트가 목록에서 빠져도(「값 없음」으로 모아 둔 목록) 그 자리의 다음 노트를 가리킨다.
	 * 미리보기가 그 노트를 보이고 있었으면 미리보기도 따라 넘어간다.
	 */
	private advance(from: string, next: string | null): void {
		if (!next || this.selected.size > 0) return;
		// 색인이 조금 뒤에 바뀌며 목록을 다시 그린다 — 그 뒤에도 이 줄을 가리키게
		this.pendingCursor = { path: next, until: Date.now() + 3000 };
		if (!this.sorted.some((r) => r.path === next)) return;
		this.cursor = next;
		this.syncCursor();
		const row = this.cursorRow();
		row?.scrollIntoView({ block: "nearest" });
		if (this.preview.isOpen && this.preview.file?.path === from && !this.preview.isEditing) {
			const file = this.app.vault.getAbstractFileByPath(next);
			if (file instanceof TFile) this.preview.open(file, row ?? null);
		}
		this.listEl.focus();
	}

	/** 화살표 키 — 줄을 옮기며 미리보기도 따라간다 */
	private move(delta: number, repeat = false): void {
		if (this.sorted.length === 0) return;
		// 낱말을 친 뒤 줄을 고르기 시작했다 — 이제 Enter는 「낱말 걸기」가 아니라 「그 노트 열기」
		this.typedLast = false;
		this.noteRecent();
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
		if (this.moveTimer !== null) {
			window.clearTimeout(this.moveTimer);
			this.moveTimer = null;
		}
		const show = (): void => {
			this.moveTimer = null;
			if (this.cursor !== rec.path) return;
			const file = this.app.vault.getAbstractFileByPath(rec.path);
			if (file instanceof TFile) this.preview.open(file, this.cursorRow());
		};
		// 키를 누르고 있는 동안에는 줄만 옮기고, 미리보기 본문은 멈춘 뒤 한 번만 그린다(줄마다 그리면 긴 노트에서 밀린다)
		if (repeat && this.preview.isOpen) this.moveTimer = window.setTimeout(show, 130);
		else show();
	}
}
