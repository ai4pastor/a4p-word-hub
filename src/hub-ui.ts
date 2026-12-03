import { Component, setIcon, TFile } from "obsidian";
import type WordHubPlugin from "./main";
import { shortDate } from "./note-meta";
import { ListPicker, PickItem } from "./picker";
import { PreviewPane } from "./preview-pane";
import {
	activeCount,
	compileFilter,
	EMPTY,
	emptyFilter,
	FilterState,
	isEmptyFilter,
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
import { compareKo } from "./text";
import { AXES, AXIS_ICON, AXIS_KOR, AXIS_WORD, AxisId } from "./types";
import { Frontmatter } from "./values";
import { buildRecord, NoteRecord } from "./word-index";

/**
 * WORD 허브 화면 — 왼쪽 필터 · 가운데 목록 · 오른쪽 미리보기.
 * 탭(ItemView)과 큰 창(Modal)이 같은 화면을 쓴다. 조건은 플러그인이 들고 있어 두 곳이 이어진다.
 */

export interface HubHost {
	kind: "tab" | "modal";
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
}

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
	private listEl!: HTMLElement;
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
		void this.start();
	}

	onunload(): void {
		if (this.textTimer !== null) window.clearTimeout(this.textTimer);
		this.resizeObserver?.disconnect();
		this.rootEl?.remove();
	}

	focusInput(): void {
		this.inputEl?.focus();
	}

	/** Esc — 미리보기 한 단계 뒤로 → 찾는 글자 지우기. 더 할 일이 없으면 false(큰 창은 닫는다) */
	handleEscape(): boolean {
		if (this.preview.isOpen) {
			this.preview.back();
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
		this.listEl = mid.createDiv({ cls: "a4p-hub-list" });
		this.listEl.tabIndex = 0;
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
			}),
		);

		this.listEl.addEventListener("click", (e) => this.onRowClick(e));
		this.listEl.addEventListener("dblclick", (e) => {
			const rec = this.rowRecord(e);
			if (rec) this.openPath(rec.path);
		});
		this.listEl.addEventListener("auxclick", (e) => {
			if (e.button !== 1) return;
			const rec = this.rowRecord(e);
			if (rec) this.openPath(rec.path);
		});
		this.listEl.addEventListener("scroll", () => {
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
			this.message("볼트를 읽지 못했습니다. 개발자 콘솔의 오류를 확인해 주세요.");
			return;
		} finally {
			this.starting = false;
		}
		this.refresh();
	}

	private onStoreChange(): void {
		if (this.store.state !== "ready" || this.starting) return;
		this.refresh(true);
		if (this.preview.isOpen) this.preview.refreshProps();
	}

	private message(text: string): void {
		this.railEl.empty();
		this.activeEl.empty();
		this.coEl.empty();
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

		this.renderRail();
		this.renderActive();
		this.renderCo();
		this.renderList(keepScroll ? before : 0);
		this.railEl.scrollTop = railTop;
		if (keepScroll) this.listEl.scrollTop = listTop;
	}

	/**
	 * 평소에는 WORD 값이 하나라도 있는 노트만 본다 — 값이 전혀 없는 노트가 목록과 숫자를 덮지 않게.
	 * 「값이 없는 노트」를 찾는 점검 때만 볼트 전체를 본다.
	 */
	private baseRecords(): NoteRecord[] {
		const issue = this.session.filter.issue;
		return issue === "noWord" || issue === "emptyKey" ? this.store.index.list() : this.store.index.listWord();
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
				g.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
				g.title = "누르면 이 영역 전체 · ▸를 누르면 펼치기 · ⌥+누르면 빼고 보기";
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
		for (const v of unknown.slice(0, 8)) {
			if (row(sec, v, v, "is-unknown")) shown++;
		}
		for (const v of [...filter.include, ...filter.exclude]) {
			if (v === EMPTY || tax.axisOf.has(v) || counts.has(v)) continue;
			this.valueRow(sec, axis, v, v, 0, "is-unknown");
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
		el.createSpan({ cls: "a4p-hub-fv-label", text: label });
		el.createSpan({ cls: "a4p-hub-fv-n", text: n.toLocaleString() });
		el.title = extra === "is-unknown" ? "PKM 폴더에 값 노트가 없는 값입니다 · 누르면 고르기" : "누르면 고르기 · ⌥+누르면 빼고 보기";
		this.bindValue(el, axis, value);
	}

	private bindValue(el: HTMLElement, axis: AxisId, value: string): void {
		el.addEventListener("click", (e) => {
			if (e.altKey) this.mutate((f) => toggleExclude(f, axis, value));
			else this.mutate((f) => toggleInclude(f, axis, value));
		});
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.mutate((f) => toggleExclude(f, axis, value));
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
		) => {
			if (entries.length === 0) return;
			sec.createDiv({ cls: "a4p-hub-subhead", text: title });
			const expanded = this.session.expanded.has(key);
			const on = entries.filter(([k]) => isOn(k));
			const rest = entries.filter(([k]) => !isOn(k));
			const visible = expanded ? [...on, ...rest] : [...on, ...rest.slice(0, Math.max(0, top - on.length))];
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

		const folders = Array.from(res.facets.folders.entries()).sort((a, b) => b[1] - a[1] || compareKo(a[0], b[0]));
		for (const d of f.folders) if (!res.facets.folders.has(d)) folders.push([d, 0]);
		simple("folder", "폴더", folders, TOP_FOLDERS, (k) => f.folders.includes(k), (k) => `📁 ${k || "볼트 맨 위"}`, (k) => this.mutate((x) => toggleFolder(x, k)));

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

	private chip(parent: HTMLElement, cls: string, label: string, onRemove: (() => void) | null, onLabel?: () => void, title?: string): HTMLElement {
		const el = parent.createSpan({ cls: `a4p-hub-chip ${cls}`.trim() });
		const text = el.createSpan({ cls: "a4p-hub-chip-label", text: label });
		if (title) text.title = title;
		if (onLabel) {
			text.addClass("is-link");
			text.addEventListener("click", onLabel);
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
		const chips = el.createDiv({ cls: "a4p-hub-chips" });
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
		el.createSpan({ cls: "a4p-hub-co-label", text: "함께 쓰인 값" });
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

		const title = row.createSpan({ cls: "a4p-hub-title", text: rec.title });
		title.title = rec.path;

		const r = rec.values.R[0];
		const rEl = row.createSpan({ cls: "a4p-hub-rpill" });
		if (r) {
			const e = tax.byValue.R.get(r);
			rEl.setText(e?.bare ?? r);
			rEl.dataset.order = String(e ? tax.entries.R.indexOf(e) : 9);
		} else {
			rEl.addClass("is-none");
		}
		return row;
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

	// ── 오른쪽: 미리보기의 속성 칸 ─────────────────────────

	private renderProps(el: HTMLElement, file: TFile): void {
		const rec =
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
			);
		const tax = this.store.taxonomy;
		const filter = this.session.filter;
		let any = false;
		for (const axis of AXES) {
			if (rec.values[axis].length === 0 && rec.plain[axis].length === 0) continue;
			any = true;
			const line = el.createDiv({ cls: "a4p-hub-pr" });
			line.createSpan({ cls: "a4p-hub-pr-key", text: this.axisName(axis) });
			const chips = line.createDiv({ cls: "a4p-hub-chips" });
			for (const v of rec.values[axis]) {
				const known = tax.axisOf.get(v) === axis;
				const on = filter.axes[axis].include.includes(v);
				const chip = this.chip(
					chips,
					`is-${axis}${on ? " is-on" : ""}${known ? "" : " is-unknown"}`,
					v,
					null,
					() => this.mutate((f) => toggleInclude(f, axis, v)),
					known ? (on ? "조건에서 빼기" : "이 값으로 좁히기") : "PKM 폴더에 값 노트가 없는 값",
				);
				chip.toggleClass("is-on", on);
			}
			for (const p of rec.plain[axis]) this.chip(chips, "is-plain", p, null, undefined, "링크가 아닌 글로 적힌 값");
		}
		if (rec.tags.length > 0) {
			any = true;
			const line = el.createDiv({ cls: "a4p-hub-pr" });
			line.createSpan({ cls: "a4p-hub-pr-key", text: "태그" });
			const chips = line.createDiv({ cls: "a4p-hub-chips" });
			for (const t of rec.tags) {
				this.chip(chips, `is-tag${filter.tags.includes(t) ? " is-on" : ""}`, `#${t}`, null, () => this.mutate((f) => toggleTag(f, t)), "이 태그로 좁히기");
			}
		}
		if (!any) el.createDiv({ cls: "a4p-hub-pr-none", text: "WORD 값이 없는 노트입니다" });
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
			if (this.handleEscape()) {
				e.preventDefault();
				e.stopPropagation();
			}
			return;
		}
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			this.move(e.key === "ArrowDown" ? 1 : -1);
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
		i = i === -1 ? (delta > 0 ? 0 : this.sorted.length - 1) : Math.min(this.sorted.length - 1, Math.max(0, i + delta));
		while (i >= this.rendered && this.rendered < this.sorted.length) this.appendRows(ROW_CHUNK);
		const rec = this.sorted[i];
		this.cursor = rec.path;
		this.syncCursor();
		const row = Array.from(this.listEl.querySelectorAll<HTMLElement>(".a4p-hub-row")).find((r) => r.dataset.path === rec.path);
		if (row) {
			const top = row.offsetTop - this.listEl.offsetTop;
			if (top < this.listEl.scrollTop) this.listEl.scrollTop = top;
			else if (top + row.offsetHeight > this.listEl.scrollTop + this.listEl.clientHeight) this.listEl.scrollTop = top + row.offsetHeight - this.listEl.clientHeight;
		}
		const file = this.app.vault.getAbstractFileByPath(rec.path);
		if (file instanceof TFile) this.preview.open(file, row ?? null);
	}
}
