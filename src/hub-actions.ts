import { BulkModal } from "./bulk-modal";
import { EditOp } from "./edit";
import type WordHubPlugin from "./main";
import { ListPicker, PickItem } from "./picker";
import { nearest } from "./similar";
import { findEntry } from "./taxonomy";
import { AXES, AXIS_WORD, AxisId, ValueEntry } from "./types";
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
				items.push({ value: `${axis}\n${e.value}`, label: e.value, hint: [this.axisName(axis), e.group].filter(Boolean).join(" · ") });
			}
		}
		return items;
	}

	private static split(item: PickItem): { axis: AxisId; value: string } {
		const i = item.value.indexOf("\n");
		return { axis: item.value.slice(0, i) as AxisId, value: item.value.slice(i + 1) };
	}

	/** 고른 노트들이 가진 값(많은 순) — 빼기 · 바꾸기에서 고를 목록 */
	private presentItems(records: NoteRecord[], axes: AxisId[] = AXES): PickItem[] {
		const counts = new Map<string, number>();
		for (const rec of records) {
			for (const axis of axes) {
				for (const v of [...rec.values[axis], ...rec.plain[axis]]) {
					const key = `${axis}\n${v}`;
					counts.set(key, (counts.get(key) ?? 0) + 1);
				}
			}
		}
		return Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1])
			.map(([key, n]) => {
				const { axis, value } = HubActions.split({ value: key, label: "" });
				return { value: key, label: value, hint: `${this.axisName(axis)} · 노트 ${n}개` };
			});
	}

	// ── 쓰기 ──────────────────────────────────────────────

	/** 여러 노트 — 바뀔 내용을 먼저 보여 주고, 「적용」을 누르면 쓴다 */
	confirm(paths: string[], ops: EditOp[], label: string): void {
		if (this.plugin.writer.isBusy) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		const plan = this.plugin.writer.plan(paths, ops, label);
		new BulkModal(this.app, plan, async () => {
			const res = await this.plugin.writer.apply(plan);
			this.report(res.written, res.failed.length);
		}).open();
	}

	/** 노트 하나 — 묻지 않고 바로 쓴다(되돌리기로 돌릴 수 있다). 바뀐 것이 있으면 true */
	async now(path: string, ops: EditOp[], label: string): Promise<boolean> {
		if (this.plugin.writer.isBusy) return false;
		const plan = this.plugin.writer.plan([path], ops, label);
		if (plan.notes.length === 0) return false;
		const res = await this.plugin.writer.apply(plan);
		if (res.failed.length > 0) this.plugin.notice("속성을 쓰지 못했습니다. 노트가 다른 곳에서 바뀌는 중인지 확인해 주세요.");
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
		const res = await this.plugin.writer.undoLast();
		if (!res) {
			this.plugin.notice("되돌릴 작업이 없습니다.");
			return;
		}
		const parts = [`되돌렸습니다: ${res.label}`];
		if (res.skipped > 0) parts.push(`그새 고쳐진 속성 ${res.skipped}개는 그대로 뒀습니다`);
		if (res.missing > 0) parts.push(`없어진 노트 ${res.missing}개`);
		this.plugin.notice(parts.join(" · "));
		this.plugin.touchUndo();
	}

	// ── 여러 노트에 한 번에 ─────────────────────────────────

	bulkAdd(records: NoteRecord[]): void {
		const items = this.entryItems(["W", "O", "D"]);
		new ListPicker(this.app, `노트 ${records.length}개에 더할 값 고르기`, items, (it) => {
			const { axis, value } = HubActions.split(it);
			this.confirm(records.map((r) => r.path), [{ kind: "add", axis, value }], `${value} 더하기`);
		}).open();
	}

	bulkRemove(records: NoteRecord[]): void {
		const items = this.presentItems(records);
		new ListPicker(this.app, `노트 ${records.length}개에서 뺄 값 고르기 — 고른 노트가 가진 값`, items, (it) => {
			const { axis, value } = HubActions.split(it);
			this.confirm(records.map((r) => r.path), [{ kind: "remove", axis, value }], `${value} 빼기`);
		}, "고른 노트에 값이 없습니다").open();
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
		// 이름이 가까운 값을 맨 위로
		items.sort((a, b) => Number(near.has(HubActions.split(b).value)) - Number(near.has(HubActions.split(a).value)));
		for (const it of items) if (near.has(HubActions.split(it).value)) it.hint = `가까운 값 · ${it.hint ?? ""}`;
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

	// ── 노트 하나 ──────────────────────────────────────────

	/** 미리보기의 「+」 — 그 축의 값 하나를 골라 더한다(route는 바꿈) */
	pickAdd(path: string, axis: AxisId, have: string[], onDone: () => void): void {
		const single = axis === "R";
		const items = this.entryItems([axis], (e) => !single && have.includes(e.value));
		new ListPicker(this.app, single ? "단계 고르기" : `더할 ${this.axisName(axis)} 값 고르기 — PKM 폴더의 값 안에서`, items, async (it) => {
			const { value } = HubActions.split(it);
			const op: EditOp = single ? { kind: "set", axis, value } : { kind: "add", axis, value };
			if (await this.now(path, [op], single ? `단계 → ${value}` : `${value} 더하기`)) onDone();
		}, `PKM 폴더에 ${this.axisName(axis)} 값이 없습니다`).open();
	}

	/** 목록 밖 값 · 글자 값에 대해 가까운 값(최대 3개) */
	suggestions(axis: AxisId, value: string): ValueEntry[] {
		return nearest(value, this.tax.entries[axis], 3);
	}

	isKnown(axis: AxisId, value: string): boolean {
		const e = findEntry(this.tax, value);
		return !!e && e.axis === axis;
	}
}
