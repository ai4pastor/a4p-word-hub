import { MarkdownView, Notice, parseYaml, TFile } from "obsidian";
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
	/** 쓰지 못한 노트 수 — 기록에 남겨 두어 다시 되돌릴 수 있다 */
	failed: number;
}

const HISTORY_FILE = "history.json";
const HISTORY_MAX = 10;
/** 기록 파일의 크기 한도(글자 수) — 넘으면 오래된 작업부터 버린다. 가장 최근 작업은 늘 남긴다 */
const HISTORY_CHARS_MAX = 4_000_000;
/** 여러 노트를 쓰는 동안 이만큼마다 기록을 저장한다 — 도중에 앱이 꺼져도 이미 쓴 노트는 되돌릴 수 있게 */
const SAVE_EVERY = 20;
const PROGRESS_FROM = 25;

function isKeyChange(c: unknown): c is KeyChange {
	return !!c && typeof c === "object" && typeof (c as KeyChange).key === "string";
}

function isBatchItem(it: unknown): it is BatchItem {
	return !!it && typeof it === "object" && typeof (it as BatchItem).path === "string" && Array.isArray((it as BatchItem).changes) && (it as BatchItem).changes.every(isKeyChange);
}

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

	/**
	 * 파일에 지금 적힌 머리말 — 캐시가 아니라 글에서 직접 읽는다. 읽지 못하면 null.
	 * 캐시는 노트를 쓴 뒤 잠깐 예전 값을 들고 있다. 「고칠 것이 없다」는 판정을 그 캐시만 믿고 내리면,
	 * 방금 고친 노트를 곧바로 되돌릴 때 되돌릴 것이 없다고 보고 기록까지 버린다 — 건너뛰기 전에 이것으로 한 번 더 본다.
	 */
	private async diskFrontmatter(file: TFile): Promise<Frontmatter | null> {
		try {
			const text = await this.app.vault.read(file);
			const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
			if (!m) return {};
			const fm: unknown = parseYaml(m[1]);
			return fm && typeof fm === "object" && !Array.isArray(fm) ? (fm as Frontmatter) : {};
		} catch {
			return null;
		}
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
		// 쓰는 동안 화면은 드문드문만 다시 그린다(노트마다 다시 그리면 쓰기도 느려진다)
		const release = this.plugin.store.hold?.();
		// 기록은 첫 노트를 쓰자마자 넣고 조금씩 저장한다(items는 같은 배열이라 쓰는 대로 늘어난다)
		let batch: Batch | null = null;
		let unsaved = 0;
		try {
			await this.load();
			for (let i = 0; i < total; i++) {
				const { file } = plan.notes[i];
				const ops = plan.notes[i].ops ?? plan.ops;
				try {
					await this.saveIfOpen(file);
					// 미리보기 뒤에 노트가 바뀌어 고칠 것이 없어졌으면 아예 쓰지 않는다
					// (옵시디언은 아무것도 안 바꿔도 머리말을 다시 적는다 — 한 줄 목록 · 007 같은 글자가 달라진다)
					const cached = this.frontmatter(file);
					if (cached && planNote(cached, ops, props, ctx).length === 0) {
						// 캐시가 방금 전의 쓰기를 아직 못 따라왔을 수 있다 — 파일의 글로 한 번 더 본다
						const disk = await this.diskFrontmatter(file);
						if (!disk || planNote(disk, ops, props, ctx).length === 0) continue;
					}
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
					if (changes.length > 0) {
						items.push({ path: file.path, changes });
						if (!batch) {
							batch = { id: ++this.seq, label: plan.label, time: Date.now(), items };
							this.history.push(batch);
							if (this.history.length > HISTORY_MAX) this.history = this.history.slice(-HISTORY_MAX);
						}
						if (++unsaved >= SAVE_EVERY) {
							unsaved = 0;
							await this.save();
						}
					}
				} catch (e) {
					console.error("A4P WORD 허브: 속성을 쓰지 못했습니다", file.path, e);
					failed.push(file.path);
				}
				if (progress && (i % 10 === 9 || i === total - 1)) progress.setMessage(`속성을 고치는 중… ${i + 1} / ${total}`);
			}
		} finally {
			progress?.hide();
			if (batch) await this.save();
			this.busy = false;
			release?.();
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

	/** 가장 최근 작업을 되돌린다. 다른 쓰기가 진행 중이면 "busy" */
	async undoLast(): Promise<UndoResult | "busy" | null> {
		await this.load();
		if (this.busy) return "busy";
		const batch = this.history[this.history.length - 1];
		if (!batch) return null;
		this.busy = true;
		const result: UndoResult = { label: batch.label, restored: 0, skipped: 0, missing: 0, failed: 0 };
		const total = batch.items.length;
		const progress = total >= PROGRESS_FROM ? new Notice(`되돌리는 중… 0 / ${total}`, 0) : null;
		const release = this.plugin.store.hold?.();
		/** 쓰지 못한 노트 — 기록에 남겨 두어 다시 되돌릴 수 있게 한다 */
		const left: BatchItem[] = [];
		try {
			for (let i = 0; i < total; i++) {
				const item = batch.items[i];
				const file = this.app.vault.getAbstractFileByPath(item.path);
				if (!(file instanceof TFile)) {
					result.missing++;
					continue;
				}
				// 되돌릴 것이 하나도 없으면(그새 모두 고쳐짐) 쓰지 않는다
				const revertible = (now: Frontmatter): boolean =>
					item.changes.some((c) => JSON.stringify((c.key in now ? now[c.key] : undefined) ?? null) === JSON.stringify(c.after ?? null));
				if (!revertible(this.frontmatter(file) ?? {})) {
					// 캐시가 방금 전의 쓰기를 아직 못 따라왔을 수 있다 — 파일의 글로 한 번 더 본다(안 보면 기록만 사라지고 값은 남는다)
					const disk = await this.diskFrontmatter(file);
					if (!disk || !revertible(disk)) {
						result.skipped += item.changes.length;
						continue;
					}
				}
				let restored = 0;
				let skipped = 0;
				try {
					await this.saveIfOpen(file);
					await this.app.fileManager.processFrontMatter(
						file,
						ownWrite((fm: Frontmatter) => {
							restored = 0;
							skipped = 0;
							for (const c of item.changes) {
								if (revertChange(fm, c)) restored++;
								else skipped++;
							}
						}),
					);
					result.restored += restored;
					result.skipped += skipped;
				} catch (e) {
					console.error("A4P WORD 허브: 되돌리지 못했습니다", item.path, e);
					result.failed++;
					left.push(item);
				}
				if (progress && (i % 10 === 9 || i === total - 1)) progress.setMessage(`되돌리는 중… ${i + 1} / ${total}`);
			}
		} finally {
			progress?.hide();
			this.busy = false;
			release?.();
		}
		// 쓰지 못한 노트가 있으면 그것만 기록에 남긴다 — 통째로 버리면 다시 되돌릴 길이 없다
		if (left.length > 0) batch.items = left;
		else this.history.pop();
		await this.save();
		return result;
	}

	/**
	 * 노트 · 폴더의 이름이 바뀌거나 옮겨졌을 때 — 기록에 적힌 경로를 따라 바꾼다.
	 * 안 바꾸면 고친 뒤 이름을 바꾼 노트는 「없어진 노트」가 되어 되돌릴 수 없다.
	 */
	onRename(from: string, to: string): void {
		void (async () => {
			try {
				await this.load();
				let changed = false;
				for (const batch of this.history) {
					for (const item of batch.items) {
						const p = item.path.normalize("NFC");
						if (p === from) item.path = to;
						else if (p.startsWith(from + "/")) item.path = to + p.slice(from.length);
						else continue;
						changed = true;
					}
				}
				if (changed) await this.save();
			} catch (e) {
				console.error("A4P WORD 허브: 작업 기록의 경로를 맞추지 못했습니다", e);
			}
		})();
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
			// 손으로 고쳤거나 깨진 기록은 읽을 수 있는 항목만 남긴다 — 모양이 다른 항목 하나가 되돌리기 전체를 멈추지 않게
			const older: Batch[] = [];
			for (const b of raw) {
				if (!b || typeof b !== "object" || typeof (b as Batch).label !== "string" || !Array.isArray((b as Batch).items)) continue;
				const items = ((b as Batch).items as unknown[]).filter(isBatchItem);
				if (items.length === 0) continue;
				older.push({ id: Number((b as Batch).id) || 0, label: (b as Batch).label, time: Number((b as Batch).time) || 0, items });
			}
			// 이번에 켠 뒤 이미 한 작업이 있으면 그 앞에 둔다
			this.history = [...older, ...this.history].slice(-HISTORY_MAX);
			this.seq = Math.max(this.seq, ...this.history.map((b) => b.id || 0));
		} catch (e) {
			console.error("A4P WORD 허브: 작업 기록을 읽지 못했습니다", e);
		}
	}

	private async save(): Promise<void> {
		const path = this.historyPath;
		if (!path) return;
		try {
			let json = JSON.stringify(this.history);
			while (json.length > HISTORY_CHARS_MAX && this.history.length > 1) {
				this.history.shift();
				json = JSON.stringify(this.history);
			}
			await this.app.vault.adapter.write(path, json);
		} catch (e) {
			console.error("A4P WORD 허브: 작업 기록을 저장하지 못했습니다", e);
		}
	}
}
