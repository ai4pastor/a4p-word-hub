import { Platform, setTooltip } from "obsidian";
import { shortDate } from "./note-meta";
import { crossKey, crossTab, EMPTY, FilterState, heatLevel, QueryResult } from "./query";
import { compareKo, displayValue } from "./text";
import { AXES, AxisId, Taxonomy, ValueEntry } from "./types";
import { NoteRecord } from "./word-index";

/**
 * 목록 말고 다른 세 가지 보기 — 지도 · 교차표 · 흐름.
 * 같은 조건의 결과를 다르게 보여 줄 뿐, 조건을 바꾸는 일은 화면(HubUI)에 맡긴다.
 */

export type ViewKind = "list" | "map" | "cross" | "board";

export const VIEW_LABEL: Record<ViewKind, string> = { list: "목록", map: "지도", cross: "교차표", board: "흐름" };

export interface ViewContext {
	tax: Taxonomy;
	result: QueryResult;
	/** 정렬된 결과 노트 */
	sorted: NoteRecord[];
	filter: FilterState;
	axisName(axis: AxisId): string;
	/** 값을 조건에 넣거나 뺀다 */
	toggleValue(axis: AxisId, value: string): void;
	/** 두 값을 함께 조건으로 걸고 목록으로 간다 */
	pickPair(rowAxis: AxisId, row: string, colAxis: AxisId, col: string): void;
	/** 그 값만 조건으로 걸고 목록으로 간다 */
	showList(axis: AxisId, value: string): void;
	openPreview(path: string): void;
	/** 노트의 Route를 정한다(되돌릴 수 있음) */
	setRoute(path: string, value: string): void;
	isExpanded(key: string): boolean;
	toggleExpanded(key: string): void;
	cross: { row: AxisId; col: AxisId };
	setCross(row: AxisId, col: AxisId): void;
}

const D_CELLS = 60;
const CROSS_ROWS = 24;
const CROSS_COLS = 12;
const BOARD_CARDS = 40;

function label(tax: Taxonomy, axis: AxisId, value: string): string {
	if (value === EMPTY) return "(값 없음)";
	const e = tax.byValue[axis].get(value) ?? tax.groupEntries.get(value);
	return e ? e.bare : value;
}

// ── 지도 ──────────────────────────────────────────────────

function cell(parent: HTMLElement, ctx: ViewContext, axis: AxisId, entry: ValueEntry, count: number, max: number, short: string): void {
	const f = ctx.filter.axes[axis];
	const el = parent.createEl("button", { cls: `a4p-hub-cell is-l${heatLevel(count, max)}` });
	el.toggleClass("is-on", f.include.includes(entry.value));
	el.toggleClass("is-off", f.exclude.includes(entry.value));
	el.createSpan({ cls: "a4p-hub-cell-name", text: short });
	el.createSpan({ cls: "a4p-hub-cell-n", text: count ? count.toLocaleString() : "–" });
	setTooltip(el, `${entry.value} · 노트 ${count.toLocaleString()}개${count ? " — 누르면 이 값으로 좁히기" : ""}`);
	el.addEventListener("click", () => ctx.toggleValue(axis, entry.value));
}

export function renderMap(el: HTMLElement, ctx: ViewContext): void {
	el.empty();
	el.addClass("a4p-hub-map");
	const { tax, result } = ctx;

	// World — 대분류마다 한 줄, 빈 값은 점선 칸으로(어디가 비었는지 보이게)
	const wCounts = result.facets.axes.W;
	const wMax = Math.max(1, ...tax.entries.W.map((e) => wCounts.get(e.value) ?? 0));
	const world = el.createDiv({ cls: "a4p-hub-map-sec" });
	world.createDiv({ cls: "a4p-hub-map-title is-W", text: `🌍 ${ctx.axisName("W")} — 영역마다 노트가 얼마나 쌓였나` });
	const row = (name: string, entries: ValueEntry[], total: number | null) => {
		if (entries.length === 0) return;
		const line = world.createDiv({ cls: "a4p-hub-map-row" });
		const head = line.createDiv({ cls: "a4p-hub-map-group" });
		head.createSpan({ text: name });
		if (total !== null) head.createSpan({ cls: "a4p-hub-map-total", text: total.toLocaleString() });
		const cells = line.createDiv({ cls: "a4p-hub-cells" });
		for (const e of entries) cell(cells, ctx, "W", e, wCounts.get(e.value) ?? 0, wMax, e.code ?? Array.from(e.bare).slice(0, 4).join(""));
	};
	for (const group of tax.groups.W) {
		row(group, tax.entries.W.filter((e) => e.group === group), result.facets.groups.get(group) ?? 0);
	}
	row("그 밖", tax.entries.W.filter((e) => !e.group), null);
	if (tax.entries.W.length === 0) world.createDiv({ cls: "a4p-hub-none", text: "PKM 폴더에 World 값이 없습니다" });

	// Outcome · Route — 값이 적으니 이름째로
	for (const axis of ["O", "R"] as AxisId[]) {
		const entries = tax.entries[axis];
		if (entries.length === 0) continue;
		const counts = result.facets.axes[axis];
		const max = Math.max(1, ...entries.map((e) => counts.get(e.value) ?? 0));
		const sec = el.createDiv({ cls: "a4p-hub-map-sec" });
		sec.createDiv({ cls: `a4p-hub-map-title is-${axis}`, text: `${axis === "O" ? "🎯" : "🛤️"} ${ctx.axisName(axis)}` });
		const cells = sec.createDiv({ cls: "a4p-hub-cells is-wide" });
		for (const e of entries) cell(cells, ctx, axis, e, counts.get(e.value) ?? 0, max, e.bare);
	}

	// D — 많이 쓰인 순, 쓰인 값만
	const dCounts = result.facets.axes.D;
	const dUsed = tax.entries.D.map((e) => ({ e, n: dCounts.get(e.value) ?? 0 })).filter((x) => x.n > 0);
	dUsed.sort((a, b) => b.n - a.n || compareKo(a.e.bare, b.e.bare));
	if (tax.entries.D.length > 0) {
		const sec = el.createDiv({ cls: "a4p-hub-map-sec" });
		const unused = tax.entries.D.length - dUsed.length;
		sec.createDiv({
			cls: "a4p-hub-map-title is-D",
			text: `🔖 ${ctx.axisName("D")} — 많이 쓰인 순${unused > 0 ? ` · 이 조건에서 안 쓰인 값 ${unused}개` : ""}`,
		});
		const expanded = ctx.isExpanded("map-D");
		const cells = sec.createDiv({ cls: "a4p-hub-cells is-wide" });
		const max = dUsed[0]?.n ?? 1;
		for (const x of expanded ? dUsed : dUsed.slice(0, D_CELLS)) cell(cells, ctx, "D", x.e, x.n, max, x.e.bare);
		if (dUsed.length > D_CELLS) {
			const more = sec.createDiv({ cls: "a4p-hub-more", text: expanded ? "접기" : `더 보기 (+${dUsed.length - D_CELLS})` });
			more.addEventListener("click", () => ctx.toggleExpanded("map-D"));
		}
		if (dUsed.length === 0) sec.createDiv({ cls: "a4p-hub-none", text: "이 조건에서 쓰인 값이 없습니다" });
	}

	const legend = el.createDiv({ cls: "a4p-hub-legend" });
	legend.createSpan({ text: "진하기" });
	for (const [lv, text] of [
		[0, "없음"],
		[1, "조금"],
		[2, ""],
		[3, ""],
		[4, "많음"],
	] as [number, string][]) {
		const sw = legend.createSpan({ cls: `a4p-hub-swatch is-l${lv}` });
		if (text) sw.createSpan({ text });
	}
	legend.createSpan({ cls: "a4p-hub-legend-note", text: "숫자는 지금 조건에서 그 값을 가진 노트 수 · 칸을 누르면 좁혀집니다" });
}

// ── 교차표 ────────────────────────────────────────────────

export function renderCross(el: HTMLElement, ctx: ViewContext): void {
	el.empty();
	el.addClass("a4p-hub-cross");
	const { tax, cross } = ctx;

	const bar = el.createDiv({ cls: "a4p-hub-cross-bar" });
	const pick = (title: string, value: AxisId, other: AxisId, onPick: (a: AxisId) => void) => {
		bar.createSpan({ cls: "a4p-hub-cross-label", text: title });
		const sel = bar.createEl("select", { cls: "dropdown" });
		for (const a of AXES) {
			if (a === other) continue;
			sel.createEl("option", { value: a, text: ctx.axisName(a) });
		}
		sel.value = value;
		sel.addEventListener("change", () => onPick(sel.value as AxisId));
	};
	pick("줄", cross.row, cross.col, (a) => ctx.setCross(a, cross.col));
	pick("칸", cross.col, cross.row, (a) => ctx.setCross(cross.row, a));
	const swap = bar.createEl("button", { cls: "a4p-hub-selbtn", text: "⇄ 바꾸기" });
	swap.title = "줄과 칸을 서로 바꾸기";
	swap.addEventListener("click", () => ctx.setCross(cross.col, cross.row));
	bar.createSpan({ cls: "a4p-hub-legend-note", text: "칸을 누르면 그 조합의 노트 목록으로" });

	const t = crossTab(ctx.sorted, cross.row, cross.col, tax);
	if (t.rows.length === 0 || t.cols.length === 0) {
		el.createDiv({ cls: "a4p-hub-empty", text: "조건에 맞는 노트가 없습니다" });
		return;
	}
	const allRows = ctx.isExpanded("cross-rows");
	const rows = allRows ? t.rows : t.rows.slice(0, CROSS_ROWS);
	// 칸은 많이 쓰인 값부터 — 값이 많은 축(D · World)을 칸에 두어도 표가 넘치지 않게
	const colsByTotal = t.cols.slice().sort((a, b) => Number(a === EMPTY) - Number(b === EMPTY) || (t.colTotal.get(b) ?? 0) - (t.colTotal.get(a) ?? 0));
	const keep = new Set(colsByTotal.slice(0, CROSS_COLS));
	const cols = t.cols.length > CROSS_COLS ? t.cols.filter((c) => keep.has(c)) : t.cols;

	const wrap = el.createDiv({ cls: "a4p-hub-cross-wrap" });
	const table = wrap.createEl("table", { cls: "a4p-hub-cross-table" });
	const head = table.createEl("thead").createEl("tr");
	head.createEl("th", { cls: "a4p-hub-cross-corner", text: `${ctx.axisName(cross.row)} ＼ ${ctx.axisName(cross.col)}` });
	for (const c of cols) {
		const th = head.createEl("th", { cls: "a4p-hub-cross-col", text: label(tax, cross.col, c) });
		setTooltip(th, `${c === EMPTY ? "(값 없음)" : c} · 노트 ${(t.colTotal.get(c) ?? 0).toLocaleString()}개`);
		th.addEventListener("click", () => ctx.toggleValue(cross.col, c));
	}
	head.createEl("th", { cls: "a4p-hub-cross-sum", text: "노트" });

	const body = table.createEl("tbody");
	for (const r of rows) {
		const tr = body.createEl("tr");
		const th = tr.createEl("th", { cls: "a4p-hub-cross-row", text: label(tax, cross.row, r) });
		setTooltip(th, r === EMPTY ? "(값 없음)" : r);
		th.addEventListener("click", () => ctx.toggleValue(cross.row, r));
		for (const c of cols) {
			const n = t.cells.get(crossKey(r, c)) ?? 0;
			const td = tr.createEl("td", { cls: `a4p-hub-cross-cell is-l${heatLevel(n, t.max)}`, text: n ? n.toLocaleString() : "" });
			if (n > 0) {
				setTooltip(td, `${label(tax, cross.row, r)} × ${label(tax, cross.col, c)} · 노트 ${n.toLocaleString()}개`);
				td.addEventListener("click", () => ctx.pickPair(cross.row, r, cross.col, c));
			}
		}
		tr.createEl("td", { cls: "a4p-hub-cross-sum", text: (t.rowTotal.get(r) ?? 0).toLocaleString() });
	}

	const notes: string[] = [];
	if (t.cols.length > cols.length) notes.push(`칸은 많이 쓰인 ${cols.length}개만 (전체 ${t.cols.length}개)`);
	if (t.rows.length > CROSS_ROWS) notes.push(allRows ? `줄 ${t.rows.length}개 모두` : `줄은 앞의 ${CROSS_ROWS}개만 (전체 ${t.rows.length}개)`);
	if (notes.length > 0) {
		const foot = el.createDiv({ cls: "a4p-hub-cross-foot" });
		foot.createSpan({ text: notes.join(" · ") });
		if (t.rows.length > CROSS_ROWS) {
			const more = foot.createSpan({ cls: "a4p-hub-clear", text: allRows ? "줄 접기" : "줄 모두 보기" });
			more.addEventListener("click", () => ctx.toggleExpanded("cross-rows"));
		}
	}
}

// ── 흐름 ──────────────────────────────────────────────────

export function renderBoard(el: HTMLElement, ctx: ViewContext): void {
	el.empty();
	el.addClass("a4p-hub-board");
	const { tax } = ctx;
	const known = tax.entries.R.map((e) => e.value);
	if (known.length === 0) {
		el.createDiv({ cls: "a4p-hub-empty", text: "PKM 폴더에 Route 값(📝로 시작하는 노트)이 없어 흐름을 그릴 수 없습니다." });
		return;
	}
	const columns = new Map<string, NoteRecord[]>();
	for (const v of known) columns.set(v, []);
	for (const rec of ctx.sorted) {
		const vals = rec.values.R.length > 0 ? rec.values.R : [EMPTY];
		for (const v of vals) {
			const list = columns.get(v);
			if (list) list.push(rec);
			else columns.set(v, [rec]);
		}
	}

	const wrap = el.createDiv({ cls: "a4p-hub-board-cols" });
	let dragging: string | null = null;
	for (const [value, list] of columns) {
		const isKnown = known.includes(value);
		const col = wrap.createDiv({ cls: "a4p-hub-col" });
		col.toggleClass("is-unknown", !isKnown && value !== EMPTY);
		col.toggleClass("is-none", value === EMPTY);
		const head = col.createDiv({ cls: "a4p-hub-col-head" });
		head.createSpan({ cls: "a4p-hub-col-name", text: value === EMPTY ? "(단계 없음)" : displayValue(value) });
		head.createSpan({ cls: "a4p-hub-col-n", text: list.length.toLocaleString() });
		if (!isKnown && value !== EMPTY) setTooltip(head, "PKM 폴더에 값 노트가 없는 단계입니다");

		const cards = col.createDiv({ cls: "a4p-hub-col-cards" });
		for (const rec of list.slice(0, BOARD_CARDS)) {
			const card = cards.createDiv({ cls: "a4p-hub-card2" });
			// 터치 화면에서는 끌지 않는다(가로 스크롤과 겹친다) — 단계는 미리보기의 칩으로 옮긴다
			card.draggable = !Platform.isMobile;
			card.dataset.path = rec.path;
			card.createDiv({ cls: "a4p-hub-card2-title", text: rec.name });
			const meta = card.createDiv({ cls: "a4p-hub-card2-meta" });
			meta.createSpan({ text: shortDate(rec.date) });
			const w = rec.values.W[0];
			if (w) meta.createSpan({ cls: "a4p-hub-wpill", text: tax.byValue.W.get(w)?.code ?? label(tax, "W", w).slice(0, 6) });
			setTooltip(card, `${rec.path} — 누르면 미리보기 · 다른 칸으로 끌면 단계가 바뀝니다`);
			card.addEventListener("click", () => ctx.openPreview(rec.path));
			card.addEventListener("dragstart", (e) => {
				dragging = rec.path;
				e.dataTransfer?.setData("text/plain", rec.path);
				if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
				card.addClass("is-dragging");
			});
			card.addEventListener("dragend", () => {
				dragging = null;
				card.removeClass("is-dragging");
				wrap.querySelectorAll(".is-drop").forEach((c) => c.removeClass("is-drop"));
			});
		}
		if (list.length > BOARD_CARDS) {
			const more = cards.createDiv({ cls: "a4p-hub-more", text: `그 밖에 ${(list.length - BOARD_CARDS).toLocaleString()}개 — 목록에서 보기` });
			more.addEventListener("click", () => ctx.showList("R", value));
		}
		if (list.length === 0) cards.createDiv({ cls: "a4p-hub-none", text: "없음" });

		// PKM 폴더에 있는 단계로만 옮길 수 있다
		if (!isKnown) continue;
		col.addEventListener("dragover", (e) => {
			if (!dragging) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
			col.addClass("is-drop");
		});
		col.addEventListener("dragleave", (e) => {
			if (!col.contains(e.relatedTarget as Node | null)) col.removeClass("is-drop");
		});
		col.addEventListener("drop", (e) => {
			e.preventDefault();
			col.removeClass("is-drop");
			const path = dragging ?? e.dataTransfer?.getData("text/plain") ?? "";
			dragging = null;
			if (!path) return;
			const rec = ctx.sorted.find((r) => r.path === path);
			if (!rec || (rec.values.R.length === 1 && rec.values.R[0] === value)) return;
			ctx.setRoute(path, value);
		});
	}
}
