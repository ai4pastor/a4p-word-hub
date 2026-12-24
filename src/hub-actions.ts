import { Notice, TFile, TFolder } from "obsidian";
import { BulkModal } from "./bulk-modal";
import { ClassifyModal } from "./classify-modal";
import { proposalFromValues } from "./classify";
import { EditOp, tagName } from "./edit";
import { MultiItem, MultiPickModal } from "./multi-pick";
import { KnownProp, PropKind, PropModal } from "./prop-modal";
import type WordHubPlugin from "./main";
import { badNameChar, NameModal } from "./name-modal";
import { ListPicker, PickItem, TagPicker } from "./picker";
import { CountedValue, groupOfValue, sortCounted, TAG_SECTION } from "./pick-groups";
import { nearest } from "./similar";
import { findEntry, folderAxis, markerAxis } from "./taxonomy";
import { noteNameProblem, TrashedNote, TrashLog } from "./trash-log";
import { TrashItem, TrashModal } from "./trash-modal";
import { isUnder, nfc, parentOf, stripVariation } from "./text";
import { AXES, AXIS_WORD, AxisId, DEFAULT_MARKERS, ValueEntry } from "./types";
import { NoteRecord } from "./word-index";

/**
 * 값 고치기 동작 — 고를 것을 묻고(고르기 창), 무엇이 바뀌는지 보여 주고(미리보기 창), 쓴다.
 * 노트 하나를 고칠 때는 묻지 않고 바로 쓰되, 모든 쓰기는 되돌릴 수 있다.
 */
export class HubActions {
	constructor(private plugin: WordHubPlugin) {}

	private get app() {
		return this.plugin.app;
	}

	private get tax() {
		return this.plugin.store.taxonomy;
	}

	axisName(axis: AxisId): string {
		return axis === "D" ? this.plugin.settings.dName || AXIS_WORD.D : AXIS_WORD[axis];
	}

	private entryItems(axes: AxisId[], skip?: (e: ValueEntry) => boolean): PickItem[] {
		const items: PickItem[] = [];
		for (const axis of axes) {
			for (const e of this.tax.entries[axis]) {
				if (skip?.(e)) continue;
				items.push({ value: `${axis}\n${e.value}`, label: e.value, ...groupOfValue(this.tax, axis, e.value, this.axisName(axis)) });
			}
		}
		return items;
	}

	private static split(item: PickItem): { axis: AxisId; value: string } {
		const i = item.value.indexOf("\n");
		return { axis: item.value.slice(0, i) as AxisId, value: item.value.slice(i + 1) };
	}

	/**
	 * 고른 노트들이 가진 값 — 빼기 · 바꾸기에서 고를 목록. 축별로 모으고(W · O · R · D), World는 대분류별로.
	 * 축 안의 차례는 `sortCounted`(World · Outcome · Route는 PKM 폴더 순서, D는 많이 쓰인 순).
	 */
	private presentItems(records: NoteRecord[], axes: AxisId[] = AXES): PickItem[] {
		const counts = new Map<string, CountedValue>();
		for (const rec of records) {
			for (const axis of axes) {
				for (const v of [...rec.values[axis], ...rec.plain[axis]]) {
					const key = `${axis}\n${v}`;
					const seen = counts.get(key);
					if (seen) seen.count++;
					else counts.set(key, { axis, value: v, count: 1 });
				}
			}
		}
		return sortCounted(this.tax, Array.from(counts.values())).map((x) => ({
			value: `${x.axis}\n${x.value}`,
			label: x.value,
			hint: `노트 ${x.count.toLocaleString()}개`,
			...groupOfValue(this.tax, x.axis, x.value, this.axisName(x.axis)),
		}));
	}

	// ── 쓰기 ──────────────────────────────────────────────

	/** 다른 쓰기가 끝나지 않았거나, PKM 폴더를 잃어 값 노트를 가려낼 수 없으면 막는다 */
	private blocked(): boolean {
		if (this.plugin.store.pkmMissing()) {
			this.plugin.notice(`PKM 폴더 「${this.plugin.settings.pkmFolder}」를 찾지 못했습니다 — 값 노트를 가려낼 수 없어 고치기를 막았습니다. 설정에서 폴더를 다시 골라 주세요.`);
			return true;
		}
		if (this.plugin.writer.isBusy) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다 — 끝난 뒤 다시 해 주세요.");
			return true;
		}
		return false;
	}

	/** 지금은 노트 본문을 고치면 안 되는 까닭 — 괜찮으면 null(미리보기의 「고치기」가 묻는다) */
	editBlocked(): string | null {
		if (this.plugin.store.pkmMissing()) return `PKM 폴더 「${this.plugin.settings.pkmFolder}」를 찾지 못했습니다 — 값 노트를 가려낼 수 없어 고치기를 막았습니다. 설정에서 폴더를 다시 골라 주세요.`;
		if (this.plugin.writer.isBusy || this.plugin.classifying || this.plugin.runner.isRunning || this.trashing) return "앞의 작업이 아직 끝나지 않았습니다 — 끝난 뒤 다시 해 주세요.";
		return null;
	}

	/** 여러 노트 — 바뀔 내용을 먼저 보여 주고, 「적용」을 누르면 쓴다 */
	confirm(paths: string[], ops: EditOp[], label: string): void {
		if (this.blocked()) return;
		const plan = this.plugin.writer.plan(paths, ops, label);
		new BulkModal(this.app, plan, this.plugin.settings.props, async () => {
			const res = await this.plugin.writer.apply(plan);
			this.report(res.written, res.failed.length);
		}).open();
	}

	/** 노트 하나 — 묻지 않고 바로 쓴다(되돌리기로 돌릴 수 있다). 바뀐 것이 있으면 true */
	async now(path: string, ops: EditOp[], label: string): Promise<boolean> {
		if (this.blocked()) return false;
		const plan = this.plugin.writer.plan([path], ops, label);
		if (plan.notes.length === 0) return false;
		const res = await this.plugin.writer.apply(plan);
		if (res.failed.length > 0) this.plugin.notice("속성을 쓰지 못했습니다 — 노트 맨 위 속성 칸(머리말)의 글이 깨져 있거나, 노트가 다른 곳에서 바뀌는 중일 수 있습니다.");
		this.plugin.touchUndo();
		return res.written > 0;
	}

	private report(written: number, failed: number): void {
		const parts = [`노트 ${written.toLocaleString()}개를 고쳤습니다`];
		if (failed > 0) parts.push(`${failed}개는 쓰지 못했습니다`);
		this.plugin.notice(`${parts.join(" · ")} — 잘못됐으면 「되돌리기」`);
		this.plugin.touchUndo();
	}

	async undo(): Promise<void> {
		let res: Awaited<ReturnType<typeof this.plugin.writer.undoLast>>;
		try {
			res = await this.plugin.writer.undoLast();
		} catch (e) {
			console.error("A4P WORD 허브: 되돌리지 못했습니다", e);
			this.plugin.notice("되돌리지 못했습니다 — 작업 기록을 읽는 데 문제가 있습니다.");
			return;
		}
		if (res === "busy") {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다 — 끝난 뒤 다시 되돌려 주세요.");
			return;
		}
		if (!res) {
			this.plugin.notice("되돌릴 작업이 없습니다.");
			return;
		}
		const parts = [`되돌렸습니다: ${res.label}`];
		if (res.skipped > 0) parts.push(`그새 고쳐진 속성 ${res.skipped}개는 그대로 뒀습니다`);
		if (res.missing > 0) parts.push(`없어진 노트 ${res.missing}개`);
		if (res.failed > 0) parts.push(`노트 ${res.failed}개는 쓰지 못해 기록에 남겼습니다 — 「되돌리기」를 한 번 더 누르면 다시 해 봅니다`);
		this.plugin.notice(parts.join(" · "));
		this.plugin.touchUndo();
	}

	// ── 여러 노트에 한 번에 ─────────────────────────────────

	private static readonly TAG = "tags";

	private static multi(item: PickItem): MultiItem {
		const { axis } = HubActions.split(item);
		return { key: item.value, label: item.label, hint: item.hint, kind: axis, section: item.section, sub: item.sub };
	}

	/** 볼트의 태그(많이 쓴 순) — records를 주면 그 노트들이 가진 태그만 */
	private tagItems(records?: NoteRecord[]): MultiItem[] {
		const counts = new Map<string, number>();
		for (const rec of records ?? this.plugin.store.index.list()) {
			for (const t of rec.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
		}
		return Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([tag, n]) => ({ key: `${HubActions.TAG}\n${tag}`, label: `#${tag}`, hint: `노트 ${n.toLocaleString()}개`, kind: "tag", section: TAG_SECTION }));
	}

	/** 고른 열쇠들 → 고칠 내용. 값은 더하기/빼기, 태그는 태그 더하기/빼기 */
	private multiOps(keys: string[], add: boolean): { ops: EditOp[]; names: string[] } {
		const ops: EditOp[] = [];
		const names: string[] = [];
		for (const key of keys) {
			const i = key.indexOf("\n");
			const head = key.slice(0, i);
			const value = key.slice(i + 1);
			if (head === HubActions.TAG) {
				ops.push(add ? { kind: "tagAdd", value } : { kind: "tagRemove", value });
				names.push(`#${value}`);
			} else {
				const axis = head as AxisId;
				ops.push(add ? { kind: "add", axis, value } : { kind: "remove", axis, value });
				names.push(value);
			}
		}
		return { ops, names };
	}

	/** 값 · 태그를 여러 개 골라 한 번에 더한다(미리보기는 한 번) */
	bulkAdd(records: NoteRecord[]): void {
		const items = [...this.entryItems(["W", "O", "D"]).map(HubActions.multi), ...this.tagItems()];
		new MultiPickModal(this.app, {
			title: `노트 ${records.length.toLocaleString()}개에 더할 값 · 태그`,
			placeholder: "값이나 태그 이름으로 찾기 — 여러 개를 고를 수 있습니다",
			items,
			cta: (n) => (n > 0 ? `${n}개 더하기 — 미리보기` : "더할 것을 골라 주세요"),
			create: (query) => {
				const name = tagName(query);
				return name ? { key: `${HubActions.TAG}\n${name}`, label: `#${name}`, hint: "새 태그로 더하기", kind: "tag", section: TAG_SECTION } : null;
			},
			onSubmit: (keys) => {
				const { ops, names } = this.multiOps(keys, true);
				this.confirm(records.map((r) => r.path), ops, names.length === 1 ? `${names[0]} 더하기` : `${names.length}개 더하기 — ${names.join(" · ")}`);
			},
		}).open();
	}

	/** 고른 노트들이 가진 값 · 태그 가운데 여러 개를 골라 한 번에 뺀다 */
	bulkRemove(records: NoteRecord[]): void {
		const items = [...this.presentItems(records).map(HubActions.multi), ...this.tagItems(records)];
		new MultiPickModal(this.app, {
			title: `노트 ${records.length.toLocaleString()}개에서 뺄 값 · 태그`,
			placeholder: "고른 노트가 가진 값 · 태그 — 여러 개를 고를 수 있습니다",
			items,
			cta: (n) => (n > 0 ? `${n}개 빼기 — 미리보기` : "뺄 것을 골라 주세요"),
			emptyText: "고른 노트에 값이 없습니다",
			onSubmit: (keys) => {
				const { ops, names } = this.multiOps(keys, false);
				this.confirm(records.map((r) => r.path), ops, names.length === 1 ? `${names[0]} 빼기` : `${names.length}개 빼기 — ${names.join(" · ")}`);
			},
		}).open();
	}

	// ── 값 입히기(기준 노트의 값을 고른 노트에) ─────────────

	imprint(records: NoteRecord[]): void {
		if (this.blocked()) return;
		if (this.plugin.classifying) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		const targets = new Set(records.map((r) => r.path));
		const tax = this.tax;
		const items: PickItem[] = this.plugin.store.index
			.listWord()
			.slice()
			.sort((a, b) => b.mtime - a.mtime)
			.map((r) => {
				const w = r.values.W.map((v) => tax.byValue.W.get(v)?.code ?? tax.byValue.W.get(v)?.bare ?? v);
				const rest = [...r.values.O, ...r.values.R, ...r.values.D].map((v) => findEntry(tax, v)?.bare ?? v);
				return { value: r.path, label: r.name, hint: [...w, ...rest].slice(0, 6).join(" · ") };
			});
		new ListPicker(
			this.app,
			`기준 노트 고르기 — 이 노트의 WORD 값을 고른 노트 ${records.length.toLocaleString()}개에 입힙니다`,
			items,
			(it) => {
				const rec = this.plugin.store.index.get(it.value);
				const note = this.app.vault.getAbstractFileByPath(it.value);
				if (!rec || !(note instanceof TFile)) return;
				const files: TFile[] = [];
				for (const path of targets) {
					if (path === rec.path) continue;
					const file = this.app.vault.getAbstractFileByPath(path);
					if (file instanceof TFile && this.plugin.store.inScope(nfc(file.path))) files.push(file);
				}
				if (files.length === 0) {
					this.plugin.notice("값을 입힐 노트가 없습니다(기준 노트 자신은 뺍니다).");
					return;
				}
				ClassifyModal.imprint(this.app, this.plugin, files, { note, proposal: proposalFromValues(rec.values, rec.tags) }).open();
			},
			"WORD 값이 있는 노트가 없습니다",
		).open();
	}

	// ── 아무 속성 넣기 · 빼기 ──────────────────────────────

	/** WORD 축 · 태그 말고 다른 속성(author · source …)을 고른 노트에 넣고 뺀다 */
	editProps(records: NoteRecord[]): void {
		if (this.blocked()) return;
		if (this.plugin.classifying) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		const props = this.plugin.settings.props;
		const reserved = new Map<string, string>();
		for (const axis of AXES) reserved.set(props[axis].toLowerCase(), `${this.axisName(axis)} 축은 「값 더하기 · 값 빼기 · 값 바꾸기」로 고칩니다.`);
		reserved.set(props.tags.toLowerCase(), "태그는 「값 더하기 · 값 빼기」에서 고칩니다.");
		reserved.set("position", "옵시디언이 쓰는 이름입니다.");

		// 고른 노트들이 가진 속성(빼기 목록) — 옵시디언이 읽어 둔 머리말에서
		const counts = new Map<string, number>();
		const sample = new Map<string, unknown>();
		const paths: string[] = [];
		for (const rec of records) {
			const file = this.app.vault.getAbstractFileByPath(rec.path);
			if (!(file instanceof TFile) || !this.plugin.store.inScope(nfc(file.path))) continue;
			paths.push(file.path);
			const fm = this.plugin.writer.frontmatter(file);
			if (!fm) continue;
			for (const key of Object.keys(fm)) {
				if (reserved.has(key.toLowerCase())) continue;
				counts.set(key, (counts.get(key) ?? 0) + 1);
				if (!sample.has(key) && fm[key] !== null && fm[key] !== "") sample.set(key, fm[key]);
			}
		}
		if (paths.length === 0) {
			this.plugin.notice("고칠 수 있는 노트가 없습니다.");
			return;
		}
		const guess = (v: unknown): PropKind => (typeof v === "number" ? "number" : typeof v === "boolean" ? "checkbox" : Array.isArray(v) ? "list" : "text");
		const present: KnownProp[] = Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([name, count]) => ({ name, count, kind: guess(sample.get(name)) }));

		// 이름 자동완성 — 옵시디언이 아는 속성 이름과 종류(공개 API가 아니라 없으면 고른 노트의 속성만)
		const widgetKind: Record<string, PropKind> = { number: "number", checkbox: "checkbox", date: "date", datetime: "date", multitext: "list", aliases: "list", tags: "list" };
		const known = new Map<string, KnownProp>();
		const cache = this.app.metadataCache as unknown as { getAllPropertyInfos?: () => Record<string, { name?: string; widget?: string; type?: string }> };
		try {
			const infos = cache.getAllPropertyInfos?.() ?? {};
			for (const info of Object.values(infos)) {
				const name = typeof info.name === "string" ? info.name : "";
				if (!name || reserved.has(name.toLowerCase())) continue;
				known.set(name, { name, count: 0, kind: widgetKind[info.widget ?? info.type ?? ""] ?? "text" });
			}
		} catch (e) {
			console.error("A4P WORD 허브: 속성 이름 목록을 읽지 못했습니다", e);
		}
		for (const p of present) if (!known.has(p.name)) known.set(p.name, p);
		const knownList = Array.from(known.values()).sort((a, b) => a.name.localeCompare(b.name));

		new PropModal(this.app, {
			total: paths.length,
			known: knownList,
			present,
			reserved,
			onSubmit: (ops, label) => this.confirm(paths, ops, label),
		}).open();
	}

	bulkReplace(records: NoteRecord[]): void {
		const items = this.presentItems(records);
		new ListPicker(this.app, "바꿀 값 고르기 — 고른 노트가 가진 값", items, (it) => {
			const { axis, value } = HubActions.split(it);
			this.pickTarget(axis, value, records.map((r) => r.path));
		}, "고른 노트에 값이 없습니다").open();
	}

	/** from을 무엇으로 바꿀지 고르고 → 미리보기 */
	pickTarget(axis: AxisId, from: string, paths: string[]): void {
		const near = new Set(nearest(from, this.tax.entries[axis], 3).map((e) => e.value));
		const items = this.entryItems([axis], (e) => e.value === from);
		// 이름이 가까운 값을 맨 위에 따로 모은다 — 나머지는 제 묶음(World는 대분류) 그대로
		items.sort((a, b) => Number(near.has(HubActions.split(b).value)) - Number(near.has(HubActions.split(a).value)));
		const anyNear = items.some((it) => near.has(HubActions.split(it).value));
		for (const it of items) {
			if (near.has(HubActions.split(it).value)) it.sub = "이름이 가까운 값";
			else if (anyNear && !it.sub) it.sub = "모든 값";
		}
		new ListPicker(this.app, `「${from}」 → 무엇으로 바꿀까요? (${this.axisName(axis)} 값 안에서)`, items, (it) => {
			const to = HubActions.split(it).value;
			this.confirm(paths, [{ kind: "replace", axis, from, to }], `${from} → ${to}`);
		}).open();
	}

	bulkRoute(records: NoteRecord[]): void {
		const items = this.entryItems(["R"]);
		new ListPicker(this.app, `노트 ${records.length}개의 단계 정하기`, items, (it) => {
			const { value } = HubActions.split(it);
			this.confirm(records.map((r) => r.path), [{ kind: "set", axis: "R", value }], `단계 → ${value}`);
		}, "PKM 폴더에 Route 값이 없습니다").open();
	}

	/** 링크가 아닌 글을, 맞는 값이 있으면 링크로 */
	linkify(records: NoteRecord[]): void {
		const ops: EditOp[] = AXES.map((axis) => ({ kind: "linkify", axis }));
		this.confirm(records.map((r) => r.path), ops, "글자로 적힌 값을 링크로");
	}

	// ── 노트를 휴지통으로 ──────────────────────────────────

	/** 이번에 휴지통으로 옮긴 노트의 기억 — 「되살리기」에 쓴다(허브를 켜 둔 동안만, 파일로 남기지 않는다) */
	readonly trashLog = new TrashLog();

	/** 지금 되살릴 수 있는 노트 수(가장 나중에 옮긴 묶음) */
	get restorable(): number {
		return this.trashLog.count;
	}

	/**
	 * 고른 노트를 휴지통으로. 여러 노트면 무엇이 옮겨지는지 먼저 보여 주고(창 안에서 남길 노트를 뺄 수 있다),
	 * 노트 하나는 설정 「노트 하나는 바로 휴지통으로」가 켜져 있으면 묻지 않고 옮긴다 — 어느 쪽이든 옮긴 뒤 「되살리기」로 되돌린다.
	 * 영구 삭제는 하지 않는다: 옵시디언 설정(파일 및 링크 → 삭제된 파일)이 「볼트의 .trash 폴더」면 거기로,
	 * 그 밖에는(「영구 삭제」로 되어 있어도) 시스템 휴지통으로. 시스템 휴지통을 못 쓰는 기기에서는 옵시디언이 .trash로 옮긴다.
	 * PKM 폴더의 값 노트 · 빼고 보는 폴더의 노트는 옮기지 않는다.
	 */
	trashNotes(paths: string[], onDone?: (gone: string[]) => void, opts: { confirm?: boolean } = {}): void {
		if (this.blocked()) return;
		if (this.plugin.classifying || this.plugin.runner.isRunning || this.trashing) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		const files: TFile[] = [];
		for (const path of paths) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile && file.extension === "md" && this.plugin.store.inScope(nfc(file.path))) files.push(file);
		}
		if (files.length === 0) {
			this.plugin.notice("옮길 노트가 없습니다 — PKM 폴더의 값 노트와 빼고 보는 폴더의 노트는 옮기지 않습니다.");
			return;
		}
		// 함께 옮기는 노트끼리의 링크는 빼고, 남는 노트에서 오는 링크만 센다
		const picked = new Set(files.map((f) => f.path));
		const linkedFrom = new Map<string, number>();
		const resolved = this.app.metadataCache.resolvedLinks;
		for (const source in resolved) {
			if (picked.has(source)) continue;
			for (const dest in resolved[source]) {
				if (picked.has(dest)) linkedFrom.set(dest, (linkedFrom.get(dest) ?? 0) + 1);
			}
		}
		const items: TrashItem[] = files.map((file) => ({ file, linkedFrom: linkedFrom.get(file.path) ?? 0 }));
		const config = (this.app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("trashOption");
		const system = config !== "local";
		const where = system ? "시스템 휴지통 (쓸 수 없는 기기에서는 볼트의 .trash 폴더)" : "볼트의 .trash 폴더";
		const run = async (chosen: TFile[]): Promise<void> => {
			if (this.blocked()) return;
			// 창이 떠 있는 동안 설정이나 폴더가 바뀌었을 수 있다 — 옮기는 순간에 한 번 더 가려낸다
			const still = chosen.filter((f) => this.app.vault.getAbstractFileByPath(f.path) === f && this.plugin.store.inScope(nfc(f.path)));
			const cut = still.reduce((n, f) => n + (linkedFrom.get(f.path) ? 1 : 0), 0);
			const gone = await this.moveToTrash(still, system, cut);
			onDone?.(gone);
		};
		// 노트 하나는 묻지 않고 바로 — 읽으면서 하나씩 치울 때 창이 매번 뜨지 않게(옮긴 뒤 「되살리기」가 있다)
		if (files.length === 1 && this.plugin.settings.quickTrash && !opts.confirm) {
			void run(files);
			return;
		}
		new TrashModal(this.app, items, where, run).open();
	}

	private trashing = false;

	private async moveToTrash(files: TFile[], system: boolean, linked = 0): Promise<string[]> {
		if (this.trashing) return [];
		this.trashing = true;
		const gone: string[] = [];
		const kept: TrashedNote[] = [];
		let failed = 0;
		const total = files.length;
		const progress = total >= 25 ? new Notice(`휴지통으로 옮기는 중… 0 / ${total}`, 0) : null;
		try {
			for (let i = 0; i < total; i++) {
				const file = files[i];
				const path = file.path;
				// 되살릴 수 있게 옮기기 직전의 글과 날짜를 적어 둔다(못 읽은 노트는 휴지통에서만 꺼낼 수 있다)
				let note: TrashedNote | null = null;
				try {
					note = { path, data: await this.app.vault.read(file), ctime: file.stat.ctime, mtime: file.stat.mtime };
				} catch (e) {
					console.error("A4P WORD 허브: 옮기기 전에 노트를 읽지 못했습니다", path, e);
				}
				try {
					// vault.trash는 영구 삭제하지 않는다(시스템 휴지통 → 안 되면 .trash)
					await this.app.vault.trash(file, system);
					gone.push(path);
					if (note) kept.push(note);
				} catch (e) {
					console.error("A4P WORD 허브: 휴지통으로 옮기지 못했습니다", path, e);
					failed++;
				}
				if (progress && (i % 10 === 9 || i === total - 1)) progress.setMessage(`휴지통으로 옮기는 중… ${i + 1} / ${total}`);
			}
		} finally {
			progress?.hide();
			this.trashing = false;
		}
		const canRestore = this.trashLog.push(kept) ? kept.length : 0;
		this.plugin.touchUndo();
		if (gone.length === 0 && failed === 0) return gone;
		const name = gone.length === 1 ? `「${gone[0].slice(gone[0].lastIndexOf("/") + 1).replace(/\.md$/i, "")}」` : `노트 ${gone.length.toLocaleString()}개`;
		const parts = [gone.length > 0 ? `${name}를 휴지통으로 옮겼습니다` : "휴지통으로 옮기지 못했습니다"];
		if (failed > 0 && gone.length > 0) parts.push(`${failed.toLocaleString()}개는 옮기지 못했습니다`);
		if (linked > 0) parts.push(`다른 노트가 링크하던 노트 ${linked.toLocaleString()}개`);
		if (canRestore > 0 && canRestore < gone.length) parts.push(`${canRestore.toLocaleString()}개만 되살릴 수 있습니다`);
		this.trashNotice(parts.join(" · "), canRestore);
		return gone;
	}

	/** 옮긴 뒤 알림 — 되살릴 수 있으면 「되살리기」 단추를 함께 */
	private trashNotice(text: string, canRestore: number): void {
		if (canRestore === 0) {
			this.plugin.notice(`${text} — 되살리려면 휴지통에서 꺼내세요`);
			return;
		}
		const frag = createFragment();
		frag.createSpan({ text });
		const btn = frag.createEl("button", { cls: "a4p-hub-notice-btn", text: "되살리기" });
		const notice = new Notice(frag, 10000);
		btn.addEventListener("click", (e) => {
			e.stopPropagation();
			notice.hide();
			void this.restoreTrashed();
		});
	}

	/**
	 * 방금 휴지통으로 옮긴 묶음을 제자리에 되살린다 — 적어 둔 글 · 날짜로 같은 경로에 다시 만든다.
	 * 휴지통에 든 파일은 건드리지 않는다(사본이 남는다). 그 자리에 그새 다른 노트가 생겼으면 덮어쓰지 않고 건너뛴다.
	 */
	async restoreTrashed(): Promise<string[]> {
		const batch = this.trashLog.last();
		if (!batch) {
			this.plugin.notice("되살릴 노트가 없습니다 — 옵시디언을 껐다 켠 뒤라면 휴지통에서 꺼내 주세요.");
			return [];
		}
		if (this.trashing || this.plugin.writer.isBusy) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다 — 끝난 뒤 다시 해 주세요.");
			return [];
		}
		this.trashing = true;
		const back: string[] = [];
		const left: TrashedNote[] = [];
		let taken = 0;
		try {
			for (const note of batch.notes) {
				if (this.app.vault.getAbstractFileByPath(note.path)) {
					taken++;
					continue;
				}
				try {
					await this.ensureFolder(parentOf(note.path));
					await this.app.vault.create(note.path, note.data, { ctime: note.ctime, mtime: note.mtime });
					back.push(note.path);
				} catch (e) {
					console.error("A4P WORD 허브: 노트를 되살리지 못했습니다", note.path, e);
					left.push(note);
				}
			}
		} finally {
			this.trashing = false;
		}
		this.trashLog.settle(left);
		const parts = [back.length > 0 ? `노트 ${back.length.toLocaleString()}개를 제자리에 되살렸습니다` : "되살린 노트가 없습니다"];
		if (taken > 0) parts.push(`${taken.toLocaleString()}개는 그 자리에 이미 노트가 있어 건너뛰었습니다`);
		if (left.length > 0) parts.push(`${left.length.toLocaleString()}개는 되살리지 못했습니다 — 「되살리기」를 한 번 더 누르거나 휴지통에서 꺼내 주세요`);
		this.plugin.notice(parts.join(" · "));
		this.plugin.touchUndo();
		for (const ui of this.plugin.uis) ui.afterRestore(back);
		const restored = new Set(back);
		this.settling = this.settleDates(batch.notes.filter((n) => restored.has(n.path)));
		return back;
	}

	/** 되살린 노트의 날짜를 맞추는 일 — 확인 스크립트가 끝나기를 기다릴 수 있게 들고 있는다 */
	settling: Promise<void> = Promise.resolve();

	/**
	 * 되살린 노트의 「고친 날짜」 지키기. 새 파일에 반응하는 다른 플러그인(Templater의 「새 파일에 템플릿 실행」 등)은
	 * 노트가 생기고 0.3초쯤 뒤에 같은 글로 다시 써서, 고친 날짜만 지금으로 바꿔 놓는다(개발 볼트에서 잼).
	 * 잠시 뒤에 보아 **글이 적어 둔 것과 글자까지 같고 날짜만 달라졌으면** 날짜를 원래대로 돌린다 — 글이 달라졌으면 손대지 않는다.
	 */
	private async settleDates(notes: TrashedNote[]): Promise<void> {
		if (notes.length === 0) return;
		let rewound = 0;
		for (const [round, wait] of [1500, 2500].entries()) {
			await new Promise<void>((r) => window.setTimeout(r, wait));
			for (const note of notes) {
				const file = this.app.vault.getAbstractFileByPath(note.path);
				if (!(file instanceof TFile) || file.stat.mtime === note.mtime) continue;
				try {
					if ((await this.app.vault.read(file)) !== note.data) {
						// 글 안에 템플릿 명령(<% … %>)이 든 노트는 「새 파일에 템플릿 실행」이 그 명령을 돌려 글을 바꿔 놓는다
						// (예제로 적어 둔 명령이 오늘 날짜로 바뀌는 식). 되살린 직후 한 번, 적어 둔 글로 돌린다 —
						// 그 뒤(둘째 확인)에 달라진 글은 사람이 고친 것일 수 있어 손대지 않는다
						if (round > 0 || !note.data.includes("<%")) continue;
						rewound++;
					}
					await this.app.vault.modify(file, note.data, { ctime: note.ctime, mtime: note.mtime });
				} catch (e) {
					console.error("A4P WORD 허브: 되살린 노트의 날짜를 맞추지 못했습니다", note.path, e);
				}
			}
		}
		if (rewound > 0) this.plugin.notice(`되살린 노트 ${rewound.toLocaleString()}개의 글을 다른 플러그인이 바꿔 놓아(글 안의 템플릿 명령 실행) 휴지통으로 옮기기 전의 글로 되돌렸습니다.`);
	}

	/** 되살릴 노트가 들어 있던 폴더가 그새 없어졌으면 다시 만든다(위 폴더부터 차례로) */
	private async ensureFolder(folder: string): Promise<void> {
		if (!folder) return;
		let path = "";
		for (const part of folder.split("/")) {
			path = path ? `${path}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path);
		}
	}

	// ── 노트 이름 바꾸기 ───────────────────────────────────

	/**
	 * 노트 이름 바꾸기 — 같은 폴더 안에서 이름만. 이 노트를 가리키는 링크는 옵시디언이 설정에 따라 함께 고친다.
	 * PKM 폴더의 값 노트 · 빼고 보는 폴더의 노트는 여기서 바꾸지 않는다(값 이름은 값 줄의 차림표에서).
	 */
	renameNote(path: string, onDone?: (newPath: string) => void): void {
		if (this.blocked()) return;
		if (this.plugin.classifying || this.plugin.runner.isRunning || this.trashing) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			this.plugin.notice("노트를 찾지 못했습니다.");
			return;
		}
		if (!this.plugin.store.inScope(nfc(file.path))) {
			this.plugin.notice("PKM 폴더의 값 노트와 빼고 보는 폴더의 노트는 여기서 이름을 바꾸지 않습니다 — 값 이름은 왼쪽 값 줄의 차림표에서 바꿉니다.");
			return;
		}
		const folder = parentOf(file.path);
		const ext = file.extension;
		const before = nfc(file.basename);
		const target = (name: string): string => (folder ? `${folder}/${name}.${ext}` : `${name}.${ext}`);
		// 같은 폴더에 같은 이름이 있는가 — 대소문자만 다른 이름도 겹치는 것으로 본다(macOS · 윈도우)
		const taken = (name: string): boolean => {
			const want = nfc(`${name}.${ext}`).toLowerCase();
			return (file.parent?.children ?? []).some((c) => c !== file && nfc(c.name).toLowerCase() === want);
		};
		let links = 0;
		const resolved = this.app.metadataCache.resolvedLinks;
		for (const source in resolved) if (source !== file.path && resolved[source][file.path]) links++;
		new NameModal(this.app, {
			title: "노트 이름 바꾸기",
			lines: [
				`폴더: ${folder || "볼트 맨 위"}`,
				links > 0
					? `이 노트를 링크하는 노트 ${links.toLocaleString()}개 — 링크는 옵시디언 설정(내부 링크 자동 갱신)에 따라 함께 바뀝니다.`
					: "이 노트를 링크하는 노트는 없습니다.",
				"이름 바꾸기는 「되돌리기」 목록에 들어가지 않습니다 — 다시 바꾸려면 이름을 한 번 더 바꾸면 됩니다.",
			],
			initial: before,
			cta: "이름 바꾸기",
			validate: (name) => noteNameProblem(name, before) ?? (taken(name) ? "같은 폴더에 같은 이름의 노트가 있습니다" : null),
			onSubmit: async (name) => {
				if (this.blocked()) return;
				try {
					await this.app.fileManager.renameFile(file, target(name));
				} catch (e) {
					console.error("A4P WORD 허브: 노트 이름을 바꾸지 못했습니다", e);
					this.plugin.notice("이름을 바꾸지 못했습니다. 같은 이름의 파일이 있는지 확인해 주세요.");
					return;
				}
				this.plugin.notice(`이름을 바꿨습니다: ${before} → ${name}`);
				onDone?.(file.path);
			},
		}).open();
	}

	// ── 템플릿으로 분류 ────────────────────────────────────

	/** 분류 템플릿을 골라 두었는가 — 단추를 보일지 정한다 */
	get canClassify(): boolean {
		return !!this.plugin.settings.classifyTemplate.trim();
	}

	/**
	 * 노트들을 분류 템플릿으로 — 확인 → 노트마다 템플릿 실행(제안만 받음) → 제안 미리보기 → 적용.
	 * PKM 폴더의 값 노트 · 빼고 보는 폴더의 노트 · 템플릿 자신은 뺀다.
	 */
	classify(paths: string[]): void {
		const runner = this.plugin.runner;
		const status = runner.status();
		if (!status.ok || !status.template) {
			this.plugin.notice(status.reason);
			return;
		}
		if (this.blocked()) return;
		if (this.plugin.classifying || runner.isRunning) {
			this.plugin.notice(runner.isRunning ? "앞서 돌린 템플릿이 아직 끝나지 않았습니다 — 끝난 뒤 다시 해 주세요." : "앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		const template = status.template;
		const files: TFile[] = [];
		for (const path of paths) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile) || file.extension !== "md" || file.path === template.path) continue;
			if (!this.plugin.store.inScope(nfc(file.path))) continue;
			files.push(file);
		}
		if (files.length === 0) {
			this.plugin.notice("분류할 노트가 없습니다 — PKM 폴더의 값 노트와 빼고 보는 폴더의 노트는 분류하지 않습니다.");
			return;
		}
		void runner.scan(template).then((scan) => {
			if (this.plugin.classifying) return;
			new ClassifyModal(this.app, this.plugin, files, template, scan).open();
		});
	}

	// ── 노트 하나 ──────────────────────────────────────────

	/**
	 * 방금 고른 값(축마다 다섯 개까지) — 같은 값을 여러 노트에 이어 붙일 때 고르기 창 맨 위에서 바로 고르게.
	 * 창을 닫으면 잊는다(기억해 둘 까닭이 없다).
	 */
	private recent: Record<AxisId, string[]> = { W: [], O: [], R: [], D: [] };

	private remember(axis: AxisId, value: string): void {
		this.recent[axis] = [value, ...this.recent[axis].filter((v) => v !== value)].slice(0, 5);
	}

	/** 그 축의 값 목록 — 맨 위에 「방금 쓴 값」, 그 아래는 제 묶음 그대로. skip = 이미 가진 값처럼 빼고 보일 것 */
	private addItems(axis: AxisId, skip?: (e: ValueEntry) => boolean): PickItem[] {
		const items = this.entryItems([axis], skip);
		const byValue = new Map(items.map((it) => [HubActions.split(it).value, it]));
		const recent = this.recent[axis].map((v) => byValue.get(v)).filter((it): it is PickItem => !!it);
		if (recent.length === 0) return items;
		for (const it of items) if (!it.sub) it.sub = "모든 값";
		return [...recent.map((it) => ({ ...it, sub: "방금 쓴 값" })), ...items];
	}

	/** 미리보기의 「+」 · 키 하나로 분류 — 그 축의 값 하나를 골라 더한다(route는 바꿈) */
	pickAdd(path: string, axis: AxisId, have: string[], onDone: () => void): void {
		const single = axis === "R";
		const items = this.addItems(axis, (e) => !single && have.includes(e.value));
		new ListPicker(this.app, single ? "단계 고르기" : `더할 ${this.axisName(axis)} 값 고르기 — PKM 폴더의 값 안에서`, items, async (it) => {
			const { value } = HubActions.split(it);
			this.remember(axis, value);
			const op: EditOp = single ? { kind: "set", axis, value } : { kind: "add", axis, value };
			if (await this.now(path, [op], single ? `단계 → ${value}` : `${value} 더하기`)) onDone();
		}, `PKM 폴더에 ${this.axisName(axis)} 값이 없습니다`).open();
	}

	/** 키 하나로 분류(고른 줄이 여럿일 때) — 그 축의 값 하나를 골라 고른 노트 모두에 붙인다(미리보기 → 적용) */
	bulkAxis(records: NoteRecord[], axis: AxisId): void {
		const single = axis === "R";
		const title = single ? `노트 ${records.length.toLocaleString()}개의 단계 정하기` : `노트 ${records.length.toLocaleString()}개에 더할 ${this.axisName(axis)} 값 고르기`;
		new ListPicker(this.app, title, this.addItems(axis), (it) => {
			const { value } = HubActions.split(it);
			this.remember(axis, value);
			const op: EditOp = single ? { kind: "set", axis, value } : { kind: "add", axis, value };
			this.confirm(records.map((r) => r.path), [op], single ? `단계 → ${value}` : `${value} 더하기`);
		}, `PKM 폴더에 ${this.axisName(axis)} 값이 없습니다`).open();
	}

	/** 키 하나로 분류 — 고른 노트 모두에 태그 하나를 더한다(미리보기 → 적용) */
	bulkTag(records: NoteRecord[]): void {
		const items: PickItem[] = this.tagItems().map((t) => ({ value: t.key.slice(t.key.indexOf("\n") + 1), label: t.label, hint: t.hint }));
		new TagPicker(this.app, `노트 ${records.length.toLocaleString()}개에 더할 태그 — 고르거나 새 이름을 적고 Enter`, items, new Set(), (tag) => {
			this.confirm(records.map((r) => r.path), [{ kind: "tagAdd", value: tag }], `#${tag} 더하기`);
		}).open();
	}

	/**
	 * 숫자 키 — 단계를 바로 정한다. 노트 하나는 묻지 않고 쓰고(되돌리기로 돌린다) 바뀌었으면 true,
	 * 여럿이면 미리보기 창을 띄우고 false.
	 */
	async routeTo(paths: string[], value: string): Promise<boolean> {
		const ops: EditOp[] = [{ kind: "set", axis: "R", value }];
		this.remember("R", value);
		if (paths.length === 1) return this.now(paths[0], ops, `단계 → ${value}`);
		this.confirm(paths, ops, `단계 → ${value}`);
		return false;
	}

	/** 미리보기 태그 줄의 「+」 — 볼트에서 쓰는 태그 가운데 고르거나 새 태그를 적어 더한다 */
	pickTag(path: string, have: string[], onDone?: () => void): void {
		const counts = new Map<string, number>();
		for (const rec of this.plugin.store.index.list()) {
			for (const t of rec.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
		}
		const items: PickItem[] = Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([tag, n]) => ({ value: tag, label: `#${tag}`, hint: `노트 ${n.toLocaleString()}개` }));
		new TagPicker(this.app, "더할 태그 — 고르거나 새 이름을 적고 Enter", items, new Set(have), async (tag) => {
			if (await this.now(path, [{ kind: "tagAdd", value: tag }], `#${tag} 더하기`)) onDone?.();
		}).open();
	}

	/** 목록 밖 값 · 글자 값에 대해 가까운 값(최대 3개) */
	suggestions(axis: AxisId, value: string): ValueEntry[] {
		return nearest(value, this.tax.entries[axis], 3);
	}

	isKnown(axis: AxisId, value: string): boolean {
		const e = findEntry(this.tax, value);
		return !!e && e.axis === axis;
	}

	// ── 값 자체 고치기(이름 바꾸기 · 합치기 · 만들기) ─────────

	/** 값 목록의 정본이 따로 있는 볼트는 설정에서 잠가 둔다 */
	get locked(): boolean {
		return this.plugin.settings.lockValues;
	}

	private guardLocked(): boolean {
		if (!this.locked) return false;
		this.plugin.notice("값 관리가 잠겨 있습니다 — 설정 → A4P WORD 허브 → 「값 관리 잠금」에서 풀 수 있습니다.");
		return true;
	}

	/** 그 값을 가진 노트 경로(볼트 전체 — 지금 조건과 상관없이) */
	usersOf(axis: AxisId, value: string): string[] {
		return this.plugin.store.index
			.list()
			.filter((r) => r.values[axis].includes(value))
			.map((r) => r.path);
	}

	/** 이름이 그 축의 값으로 읽히는가 — 기호나 폴더로 */
	private readsAs(axis: AxisId, name: string, folder: string): boolean {
		const byName = markerAxis(name);
		if (byName) return byName.axis === axis && !byName.isGroup;
		const root = this.plugin.settings.pkmFolder;
		const rel = folder === root ? "" : folder.slice(root.length + 1);
		return folderAxis(rel) === axis;
	}

	private nameProblem(axis: AxisId, name: string, folder: string, current?: string, isGroup = false): string | null {
		if (!name) return "이름을 적어 주세요.";
		const bad = badNameChar(name);
		if (bad) return `이름에 「${bad}」는 쓸 수 없습니다.`;
		if (name.startsWith(".")) return "이름은 점(.)으로 시작할 수 없습니다 — 옵시디언이 숨은 파일로 봅니다.";
		if (name === current) return "지금 이름과 같습니다.";
		if (this.tax.axisOf.has(name) || this.app.vault.getAbstractFileByPath(`${folder}/${name}.md`)) return "같은 이름의 값이 이미 있습니다.";
		// 영역 묶음(📖)은 묶음 기호를 지켜야 한다 — 값 기호(📩)로 바꾸면 묶음이 값으로 바뀌어 그 아래 값들이 흩어진다
		if (isGroup && current && markerAxis(current)?.isGroup) {
			const marker = DEFAULT_MARKERS.group[0];
			if (!markerAxis(name)?.isGroup) return `이름 앞 기호(${marker})가 있어야 영역 묶음으로 읽힙니다.`;
			if (!stripVariation(name).replace(stripVariation(marker), "").trim()) return "기호 뒤에 이름을 적어 주세요.";
			return null;
		}
		// 그 축의 값들이 기호를 쓰고 있으면 새 이름도 기호로 시작해야 한다(폴더로만 나눈 볼트는 기호 없이도 됨)
		const entries = this.tax.entries[axis];
		const marked = entries.filter((e) => markerAxis(e.value)).length;
		const byName = markerAxis(name);
		const needMarker = entries.length > 0 && marked * 2 >= entries.length;
		if ((needMarker && !(byName && byName.axis === axis && !byName.isGroup)) || !this.readsAs(axis, name, folder)) {
			const marker = DEFAULT_MARKERS[axis][0];
			return `이름 앞 기호(${marker})가 있어야 ${this.axisName(axis)} 값으로 읽힙니다.`;
		}
		const core = stripVariation(name).replace(stripVariation(DEFAULT_MARKERS[axis][0]), "").trim();
		if (!core) return "기호 뒤에 이름을 적어 주세요.";
		return null;
	}

	/**
	 * 값 이름 바꾸기 = 값 노트의 이름을 바꾼다. 그 값을 쓴 노트의 링크는 옵시디언이 따라 고친다
	 * (「내부 링크 자동 갱신」). 고쳐지지 않은 노트가 남으면 속성을 직접 맞춘다(미리보기 먼저).
	 */
	renameValue(entry: ValueEntry): void {
		if (this.guardLocked()) return;
		const file = entry.path ? this.app.vault.getAbstractFileByPath(entry.path) : null;
		if (!(file instanceof TFile)) {
			this.plugin.notice("값 노트를 찾지 못했습니다.");
			return;
		}
		const folder = parentOf(file.path);
		const users = entry.isGroup ? 0 : this.usersOf(entry.axis, entry.value).length;
		new NameModal(this.app, {
			title: "값 이름 바꾸기",
			lines: [
				`「${entry.value}」 값 노트의 이름을 바꿉니다.`,
				users > 0
					? `이 값을 쓰는 노트 ${users.toLocaleString()}개의 링크는 옵시디언이 함께 고칩니다. 고쳐지지 않은 노트가 남으면 이어서 알려 드립니다.`
					: "이 값을 쓰는 노트는 없습니다.",
				"이름 바꾸기는 「되돌리기」 목록에 들어가지 않습니다 — 다시 바꾸려면 이름을 한 번 더 바꾸면 됩니다.",
			],
			initial: entry.value,
			cta: "이름 바꾸기",
			validate: (name) => this.nameProblem(entry.axis, name, folder, entry.value, entry.isGroup),
			onSubmit: async (name) => {
				try {
					await this.app.fileManager.renameFile(file, `${folder}/${name}.md`);
				} catch (e) {
					console.error("A4P WORD 허브: 값 이름을 바꾸지 못했습니다", e);
					this.plugin.notice("이름을 바꾸지 못했습니다. 같은 이름의 파일이 있는지 확인해 주세요.");
					return;
				}
				// 걸어 둔 조건 · 저장한 보기에 든 옛 이름도 따라 바꾼다 — 안 바꾸면 목록이 0개가 된다
				this.plugin.renameInFilters(entry.axis, entry.value, name);
				if (entry.isGroup) {
					this.plugin.notice(`이름을 바꿨습니다: ${name}`);
					return;
				}
				const left = await this.settleRename(entry.axis, entry.value);
				if (left.length === 0) {
					this.plugin.notice(`이름을 바꿨습니다: ${entry.value} → ${name}${users > 0 ? ` · 노트 ${users.toLocaleString()}개의 링크도 바뀜` : ""}`);
					return;
				}
				this.plugin.notice(`이름은 바꿨지만 노트 ${left.length.toLocaleString()}개의 속성에 옛 이름이 남아 있습니다 — 맞출 내용을 보여 드립니다.`);
				this.confirm(left, [{ kind: "replace", axis: entry.axis, from: entry.value, to: name }], `${entry.value} → ${name} (남은 노트 맞추기)`);
			},
		}).open();
	}

	/** 옵시디언이 링크를 고치는 동안 기다렸다가, 옛 이름이 속성에 남은 노트 경로를 돌려준다 */
	private async settleRename(axis: AxisId, oldName: string): Promise<string[]> {
		let prev = -1;
		let stable = 0;
		for (let i = 0; i < 25; i++) {
			await new Promise<void>((r) => window.setTimeout(r, 400));
			const n = this.usersOf(axis, oldName).length;
			if (n === 0) return [];
			stable = n === prev ? stable + 1 : 0;
			prev = n;
			if (stable >= 4) break;
		}
		return this.usersOf(axis, oldName);
	}

	/** 합치기 = 그 값을 쓴 노트 전부를 다른 값으로. 값 노트는 그대로 둔다(지우지 않는다) */
	mergeValue(axis: AxisId, value: string): void {
		if (this.guardLocked()) return;
		const paths = this.usersOf(axis, value);
		if (paths.length === 0) {
			this.plugin.notice(`「${value}」를 쓰는 노트가 없습니다.`);
			return;
		}
		this.pickTarget(axis, value, paths);
	}

	/** 그 축의 값 노트가 가장 많이 모인 폴더 — 새 값을 만들 자리 */
	private folderFor(axis: AxisId): string {
		const root = this.plugin.settings.pkmFolder;
		const counts = new Map<string, number>();
		for (const e of this.tax.entries[axis]) {
			if (!e.path) continue;
			const dir = parentOf(e.path);
			counts.set(dir, (counts.get(dir) ?? 0) + 1);
		}
		let best = root;
		let max = 0;
		for (const [dir, n] of counts) {
			if (n > max && isUnder(dir, root)) {
				best = dir;
				max = n;
			}
		}
		return best;
	}

	/** 새 값 만들기 = PKM 폴더에 값 노트를 만든다. preset을 주면 그 이름으로(목록 밖 값을 정식 값으로 올릴 때) */
	createValue(axis: AxisId, preset?: string): void {
		if (this.guardLocked()) return;
		const folder = this.folderFor(axis);
		if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
			this.plugin.notice("PKM 폴더를 찾지 못했습니다. 설정을 확인해 주세요.");
			return;
		}
		// 지금 값들의 모양을 따른다: 기호 없이 폴더로만 나눈 볼트면 기호를 붙이지 않고, 기호 뒤 띄어쓰기도 맞춘다
		const entries = this.tax.entries[axis];
		const marker = DEFAULT_MARKERS[axis][0];
		const marked = entries.filter((e) => markerAxis(e.value)).length;
		let prefix = "";
		if (entries.length === 0 || marked > 0) {
			const spaced = entries.filter((e) => stripVariation(e.value).startsWith(stripVariation(marker) + " ")).length;
			const space = marked > 0 ? spaced * 2 >= marked : axis === "W" || axis === "O";
			prefix = marker + (space ? " " : "");
		}
		const users = preset ? this.usersOf(axis, preset).length : 0;
		new NameModal(this.app, {
			title: `새 ${this.axisName(axis)} 값 만들기`,
			lines: [
				`「${folder}」 폴더에 값 노트를 만듭니다.`,
				preset && users > 0 ? `노트 ${users.toLocaleString()}개가 이미 이 이름을 쓰고 있어, 만들면 바로 정식 값이 됩니다.` : "만든 뒤에는 고르기 목록과 필터에 나타납니다.",
			],
			initial: nfc(preset ?? prefix),
			placeholder: `${prefix}이름`,
			cta: "값 만들기",
			validate: (name) => this.nameProblem(axis, name, folder),
			onSubmit: async (name) => {
				try {
					await this.app.vault.create(`${folder}/${name}.md`, "");
					this.plugin.notice(`값을 만들었습니다: ${name}`);
				} catch (e) {
					console.error("A4P WORD 허브: 값 노트를 만들지 못했습니다", e);
					this.plugin.notice("값 노트를 만들지 못했습니다.");
				}
			},
		}).open();
	}
}
