import { App, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import { BodyHits, bodyOf } from "./body-search";
import { nfc } from "./text";

/**
 * 본문에서 찾기 — 노트의 글을 읽어 낱말이 든 노트를 가려 둔다.
 *
 * - 처음 쓸 때만 일한다(켤 때 비용 0 · vault 듣개도 그때 건다).
 * - 볼트의 글은 옵시디언이 읽어 준 것(`cachedRead`)을 쓴다 — 허브가 글을 따로 들고 있지 않는다. 밖으로 보내는 것도 없다.
 * - 한 번 읽은 낱말은 기억해 두고, 바뀐 노트만 다시 읽는다. 읽는 동안 화면이 멈추지 않게 조금씩 쉬어 간다.
 */

/** 한 번에 함께 읽는 노트 수 */
const BATCH = 16;
/** 이만큼 일하면 화면에 차례를 넘긴다(ms) */
const SLICE_MS = 14;

export class BodyFinder {
	readonly hits = new BodyHits();
	private bound = false;
	/** 차례로 돌린다 — 겹쳐 읽지 않게 */
	private queue: Promise<void> = Promise.resolve();
	private disposed = false;

	constructor(
		private app: App,
		private plugin: Plugin,
	) {}

	dispose(): void {
		this.disposed = true;
		this.hits.clear();
	}

	get(word: string): ReadonlySet<string> | undefined {
		return this.hits.get(word);
	}

	ready(words: string[], paths: string[]): boolean {
		return this.hits.ready(words, paths);
	}

	/**
	 * 낱말들에 대해 아직 따져 보지 않은 노트를 읽는다. 읽는 대로 결과가 채워진다(`get`이 돌려준 묶음이 자란다).
	 * onProgress(done, total) — 읽어야 할 노트 가운데 몇 개째인가.
	 */
	ensure(words: string[], paths: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
		this.bind();
		this.hits.want(words);
		const run = this.queue.then(() => this.scan(words, paths, onProgress));
		this.queue = run.catch((e) => console.error("A4P WORD 허브: 본문을 읽다 멈췄습니다", e));
		return this.queue;
	}

	private async scan(words: string[], paths: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
		const todo = paths.filter((p) => this.hits.missing(p, words).length > 0);
		const total = todo.length;
		if (total === 0) return;
		let done = 0;
		let slice = performance.now();
		for (let i = 0; i < total && !this.disposed; i += BATCH) {
			await Promise.all(
				todo.slice(i, i + BATCH).map(async (path) => {
					const need = this.hits.missing(path, words);
					if (need.length === 0) return;
					const file = this.app.vault.getAbstractFileByPath(path);
					if (!(file instanceof TFile)) {
						this.hits.skip(path, need);
						return;
					}
					try {
						this.hits.note(path, bodyOf(await this.app.vault.cachedRead(file)), need);
					} catch {
						this.hits.skip(path, need);
					}
				}),
			);
			done = Math.min(total, i + BATCH);
			if (performance.now() - slice > SLICE_MS) {
				onProgress?.(done, total);
				await new Promise<void>((r) => window.setTimeout(r, 0));
				slice = performance.now();
			}
		}
		onProgress?.(done, total);
	}

	/** 노트가 바뀌면 그 노트만 다시 따지게 표시한다 — 처음 쓸 때 한 번 건다 */
	private bind(): void {
		if (this.bound) return;
		this.bound = true;
		const { vault } = this.app;
		const gone = (file: TAbstractFile, path: string): void => {
			// 폴더가 통째로 바뀌면 그 아래를 하나씩 가리기 어렵다 — 모두 다시 따진다(읽은 글은 옵시디언이 들고 있어 빠르다)
			if (file instanceof TFolder) this.hits.clear();
			else this.hits.forget(nfc(path));
		};
		this.plugin.registerEvent(
			vault.on("modify", (file) => {
				if (file instanceof TFile && file.extension === "md") this.hits.touch(nfc(file.path));
			}),
		);
		this.plugin.registerEvent(vault.on("delete", (file) => gone(file, file.path)));
		this.plugin.registerEvent(vault.on("rename", (file, oldPath) => gone(file, oldPath)));
	}
}
