import { MarkdownView, Notice, TFile } from "obsidian";
import { applyOp, Batch, BatchItem, EditContext, EditOp, KeyChange, planNote, resolvePlain, revertChange, singleAxes } from "./edit";
import type WordHubPlugin from "./main";
import { ownWrite } from "./front-tap";
import { Frontmatter } from "./values";

/**
 * 노트 머리말 쓰기 — 속성만 고치고 본문은 건드리지 않는다.
 *
 * - 바뀔 것이 있는 노트만 쓴다(옵시디언은 쓰는 김에 한 줄 목록 등을 다시 적기 때문).
 * - 미리보기(plan)와 실행(apply)이 같은 순수 함수를 쓰고, 실행 때 그 순간의 머리말로 다시 계산한다.
 * - 쓴 것은 모두 기록해 되돌릴 수 있다. 되돌릴 때 그새 사람이 고친 속성은 건드리지 않는다.
 */

export interface PlannedNote {
	file: TFile;
	changes: KeyChange[];
	/** 노트마다 고칠 내용이 다를 때(분류 제안) — 없으면 계획의 ops를 쓴다 */
	ops?: EditOp[];
}

export interface Plan {
	ops: EditOp[];
	label: string;
	notes: PlannedNote[];
	/** 고른 노트 중 바뀔 것이 없는 노트 수 */
	unchanged: number;
}

export interface ApplyResult {
	written: number;
	failed: string[];
	batch: Batch | null;
}

export interface UndoResult {
	label: string;
	restored: number;
	/** 그새 고쳐져 건드리지 않은 속성 수 */
	skipped: number;
	/** 없어진 노트 수 */
	missing: number;
}

const HISTORY_FILE = "history.json";
const HISTORY_MAX = 10;
const PROGRESS_FROM = 25;

export class HubWriter {
	private history: Batch[] = [];
	private loaded = false;
	private seq = 0;
	private busy = false;

	constructor(private plugin: WordHubPlugin) {}

	private get app() {
		return this.plugin.app;
	}

	get isBusy(): boolean {
		return this.busy;
	}

	context(): EditContext {
		const tax = this.plugin.store.taxonomy;
		return { single: singleAxes(this.plugin.settings.rules), resolvePlain: (axis, text) => resolvePlain(tax, axis, text) };
	}

	frontmatter(file: TFile): Frontmatter | null {
		return (this.app.metadataCache.getFileCache(file)?.frontmatter as Frontmatter | undefined) ?? null;
	}

	/** 무엇이 바뀔지 계산만 한다 — 아무것도 쓰지 않는다 */
	plan(paths: string[], ops: EditOp[], label: string): Plan {
		const ctx = this.context();
		const props = this.plugin.settings.props;
		const notes: PlannedNote[] = [];
		let unchanged = 0;
		for (const path of paths) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			const changes = planNote(this.frontmatter(file), ops, props, ctx);
			if (changes.length > 0) notes.push({ file, changes });
			else unchanged++;
		}
		return { ops, label, notes, unchanged };
	}

	/** 노트마다 고칠 내용이 다른 계획(분류 제안) — 계산만 한다 */
	planEach(items: { path: string; ops: EditOp[] }[], label: string): Plan {
		const ctx = this.context();
		const props = this.plugin.settings.props;
		const notes: PlannedNote[] = [];
		let unchanged = 0;
		for (const item of items) {
			const file = this.app.vault.getAbstractFileByPath(item.path);
			if (!(file instanceof TFile)) continue;
			const changes = item.ops.length > 0 ? planNote(this.frontmatter(file), item.ops, props, ctx) : [];
			if (changes.length > 0) notes.push({ file, changes, ops: item.ops });
			else unchanged++;
		}
		return { ops: [], label, notes, unchanged };
	}

	/** 계획대로 쓴다. 노트마다 그 순간의 머리말로 다시 계산해, 미리보기 뒤에 바뀐 노트도 안전하게 다룬다 */
	async apply(plan: Plan): Promise<ApplyResult> {
		if (this.busy) return { written: 0, failed: [], batch: null };
		this.busy = true;
		const ctx = this.context();
		const props = this.plugin.settings.props;
		const items: BatchItem[] = [];
		const failed: string[] = [];
		const total = plan.notes.length;
		const progress = total >= PROGRESS_FROM ? new Notice(`속성을 고치는 중… 0 / ${total}`, 0) : null;
		try {
			for (let i = 0; i < total; i++) {
				const { file } = plan.notes[i];
				const ops = plan.notes[i].ops ?? plan.ops;
				try {
					await this.saveIfOpen(file);
					let changes: KeyChange[] = [];
					// processFrontMatter는 부를 때마다 fileManager에서 꺼낸다(다른 플러그인이 잠시 바꿔 끼운 함수를 타야 한다)
					await this.app.fileManager.processFrontMatter(
						file,
						ownWrite((fm: Frontmatter) => {
							changes = planNote(fm, ops, props, ctx);
							if (changes.length === 0) return;
							for (const op of ops) applyOp(fm, op, props, ctx);
						}),
					);
					if (changes.length > 0) items.push({ path: file.path, changes });
				} catch (e) {
					console.error("A4P WORD 허브: 속성을 쓰지 못했습니다", file.path, e);
					failed.push(file.path);
				}
				if (progress && (i % 10 === 9 || i === total - 1)) progress.setMessage(`속성을 고치는 중… ${i + 1} / ${total}`);
			}
		} finally {
			progress?.hide();
			this.busy = false;
		}
		let batch: Batch | null = null;
		if (items.length > 0) {
			batch = { id: ++this.seq, label: plan.label, time: Date.now(), items };
			await this.push(batch);
		}
		return { written: items.length, failed, batch };
	}

	/** 가장 최근 작업(되돌리기 단추의 풀이에 쓴다) */
	async last(): Promise<Batch | null> {
		await this.load();
		return this.history[this.history.length - 1] ?? null;
	}

	peek(): Batch | null {
		return this.history[this.history.length - 1] ?? null;
	}

	/** 가장 최근 작업을 되돌린다 */
	async undoLast(): Promise<UndoResult | null> {
		await this.load();
		if (this.busy) return null;
		const batch = this.history[this.history.length - 1];
		if (!batch) return null;
		this.busy = true;
		const result: UndoResult = { label: batch.label, restored: 0, skipped: 0, missing: 0 };
		const total = batch.items.length;
		const progress = total >= PROGRESS_FROM ? new Notice(`되돌리는 중… 0 / ${total}`, 0) : null;
		try {
			for (let i = 0; i < total; i++) {
				const item = batch.items[i];
				const file = this.app.vault.getAbstractFileByPath(item.path);
				if (!(file instanceof TFile)) {
					result.missing++;
					continue;
				}
				// 되돌릴 것이 하나도 없으면(그새 모두 고쳐짐) 쓰지 않는다
				const now = this.frontmatter(file) ?? {};
				const can = item.changes.filter((c) => JSON.stringify((c.key in now ? now[c.key] : undefined) ?? null) === JSON.stringify(c.after ?? null));
				if (can.length === 0) {
					result.skipped += item.changes.length;
					continue;
				}
				try {
					await this.saveIfOpen(file);
					await this.app.fileManager.processFrontMatter(
						file,
						ownWrite((fm: Frontmatter) => {
							for (const c of item.changes) {
								if (revertChange(fm, c)) result.restored++;
								else result.skipped++;
							}
						}),
					);
				} catch (e) {
					console.error("A4P WORD 허브: 되돌리지 못했습니다", item.path, e);
					result.skipped += item.changes.length;
				}
				if (progress && (i % 10 === 9 || i === total - 1)) progress.setMessage(`되돌리는 중… ${i + 1} / ${total}`);
			}
		} finally {
			progress?.hide();
			this.busy = false;
		}
		this.history.pop();
		await this.save();
		return result;
	}

	/** 그 노트가 편집기에 열려 있으면 먼저 저장한다 — 치던 글이 디스크보다 앞서 있을 수 있다 */
	async saveIfOpen(file: TFile): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file?.path === file.path) {
				await view.save();
				return;
			}
		}
	}

	// ── 작업 기록 보관(플러그인 폴더의 history.json) ─────────

	private get historyPath(): string | null {
		const dir = this.plugin.manifest.dir;
		return dir ? `${dir}/${HISTORY_FILE}` : null;
	}

	private async load(): Promise<void> {
		if (this.loaded) return;
		this.loaded = true;
		const path = this.historyPath;
		if (!path) return;
		try {
			if (!(await this.app.vault.adapter.exists(path))) return;
			const raw = JSON.parse(await this.app.vault.adapter.read(path)) as unknown;
			if (!Array.isArray(raw)) return;
			const older = raw.filter(
				(b): b is Batch => !!b && typeof b === "object" && typeof (b as Batch).label === "string" && Array.isArray((b as Batch).items),
			);
			// 이번에 켠 뒤 이미 한 작업이 있으면 그 앞에 둔다
			this.history = [...older, ...this.history].slice(-HISTORY_MAX);
			this.seq = Math.max(this.seq, ...this.history.map((b) => b.id || 0));
		} catch (e) {
			console.error("A4P WORD 허브: 작업 기록을 읽지 못했습니다", e);
		}
	}

	private async push(batch: Batch): Promise<void> {
		await this.load();
		this.history.push(batch);
		if (this.history.length > HISTORY_MAX) this.history = this.history.slice(-HISTORY_MAX);
		await this.save();
	}

	private async save(): Promise<void> {
		const path = this.historyPath;
		if (!path) return;
		try {
			await this.app.vault.adapter.write(path, JSON.stringify(this.history));
		} catch (e) {
			console.error("A4P WORD 허브: 작업 기록을 저장하지 못했습니다", e);
		}
	}
}
