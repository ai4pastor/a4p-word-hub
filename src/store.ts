import { App, CachedMetadata, EventRef, Events, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import { parseDashboard, applyCanonGroups } from "./dashboard";
import { HubSettings } from "./settings-data";
import { buildTaxonomy, emptyTaxonomy, PkmFile, totalEntries } from "./taxonomy";
import { isUnder, nfc } from "./text";
import { Canon, Taxonomy } from "./types";
import { Frontmatter } from "./values";
import { buildRecord, dominantAxis, WordIndex } from "./word-index";

/**
 * 볼트의 WORD 정보 — 분류 체계(PKM 폴더)와 색인(노트 머리말).
 *
 * 켤 때 비용 0: 창을 처음 열 때 만들고(ensureReady), 그 뒤로는 바뀐 노트만 다시 읽는다.
 * 리스너는 레이아웃이 준비된 뒤에만 건다(그 전에 걸면 옵시디언이 기존 파일마다 create를 보낸다).
 */

export type StoreState = "idle" | "building" | "ready";

const CHUNK = 2000;
/** 색인이 바뀐 뒤 화면에 알리기까지 — 평소 · 여러 노트를 쓰는 동안 */
const EMIT_MS = 150;
const HELD_EMIT_MS = 1200;

export class HubStore extends Events {
	taxonomy: Taxonomy = emptyTaxonomy();
	index = new WordIndex();
	state: StoreState = "idle";
	/** 마지막으로 색인을 만드는 데 걸린 시간(ms) */
	buildMs = 0;

	private building: Promise<void> | null = null;
	/** 색인을 만드는 도중에 바뀐 노트 — 끝난 뒤 다시 읽는다 */
	private dirty = new Set<string>();
	private cacheResolved = false;
	private rebuildOnResolved = false;
	private taxTimer: number | null = null;
	private emitTimer: number | null = null;
	private generation = 0;
	/** 차례를 기다리는 「다시 만들기」 — 여럿이 겹쳐 불러도 하나로 모은다 */
	private queued: Promise<void> | null = null;
	private rebuildTimer: number | null = null;
	private disposed = false;
	/** 잇달아 쓰는 중인 작업 수 — 0보다 크면 화면 알림을 드문드문 보낸다 */
	private holds = 0;
	/** 속성값 대시보드에서 읽은 정본 목록 — 정하지 않았거나 노트가 없으면 null */
	private canon: Canon | null = null;

	constructor(
		private app: App,
		private settings: () => HubSettings,
	) {
		super();
	}

	onChange(cb: () => void): EventRef {
		return this.on("change", cb);
	}

	/** onLayoutReady 안에서 1회 */
	register(plugin: Plugin): void {
		const { vault, metadataCache } = this.app;
		plugin.registerEvent(metadataCache.on("changed", (file, _data, cache) => this.onChanged(file, cache)));
		plugin.registerEvent(vault.on("delete", (file) => this.onDelete(file)));
		plugin.registerEvent(vault.on("rename", (file, oldPath) => this.onRename(file, oldPath)));
		plugin.registerEvent(vault.on("create", (file) => this.onCreate(file)));
		plugin.registerEvent(
			metadataCache.on("resolved", () => {
				if (this.cacheResolved) return;
				this.cacheResolved = true;
				// 옵시디언을 켠 직후 캐시가 덜 찬 채로 만들었으면 한 번 더 만든다
				if (this.rebuildOnResolved) {
					this.rebuildOnResolved = false;
					void this.rebuild();
				}
			}),
		);
	}

	dispose(): void {
		this.disposed = true;
		this.generation++;
		if (this.taxTimer !== null) window.clearTimeout(this.taxTimer);
		if (this.emitTimer !== null) window.clearTimeout(this.emitTimer);
		if (this.rebuildTimer !== null) window.clearTimeout(this.rebuildTimer);
	}

	/**
	 * PKM 폴더를 정해 두었는데 그 폴더가 볼트에 없다 — 어느 노트가 값 노트인지 알 수 없는 상태.
	 * 이때는 고치기 · 분류 · 휴지통을 막는다(값 노트를 보통 노트처럼 다루지 않게).
	 */
	pkmMissing(): boolean {
		const folder = this.settings().pkmFolder;
		return !!folder && !(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder);
	}

	get pkmFolder(): string {
		return this.settings().pkmFolder;
	}

	/** 색인이 없으면 만든다. 이미 만드는 중이면 그 작업을 함께 기다린다 */
	ensureReady(onProgress?: (done: number, total: number) => void): Promise<void> {
		if (this.state === "ready") return Promise.resolve();
		if (!this.building) this.building = this.build(onProgress).finally(() => (this.building = null));
		return this.building;
	}

	/** 설정(PKM 폴더 · 빼고 볼 폴더 · 속성 이름)이 바뀌었거나 「다시 읽기」를 눌렀을 때 */
	rebuild(onProgress?: (done: number, total: number) => void): Promise<void> {
		// 만드는 중이 아니면 바로 새로 만든다
		if (!this.building) {
			this.state = "idle";
			return this.ensureReady(onProgress);
		}
		// 만드는 중이면 끝난 뒤 한 번 더 — 이미 차례를 기다리는 것이 있으면 거기에 합친다. 따로 기다리면 먼저 깬 쪽이
		// 시작한 새 만들기 위에 나중 쪽이 state를 idle로 덮어써, 그동안 바뀐 노트가 색인에서 빠진다.
		if (this.queued) return this.queued;
		const run: Promise<void> = this.building
			.catch(() => undefined)
			.then(() => {
				if (this.queued === run) this.queued = null;
				if (this.disposed) return;
				// 그새 누가 새로 만들기 시작했으면(우리 요청보다 뒤에 시작한 것) 그것을 함께 기다린다
				if (this.building) return this.building;
				this.state = "idle";
				return this.ensureReady(onProgress);
			});
		this.queued = run;
		return run;
	}

	/** 창을 한 번도 안 열었으면 아무 일도 하지 않는다(다음에 열 때 새 설정으로 만든다) */
	invalidate(): void {
		if (this.state === "idle" && !this.building) return;
		void this.rebuild();
	}

	inScope(path: string): boolean {
		if (!path.toLowerCase().endsWith(".md")) return false;
		const s = this.settings();
		if (isUnder(path, s.pkmFolder)) return false;
		for (const ex of s.excludeFolders) if (isUnder(path, ex)) return false;
		return true;
	}

	private async build(onProgress?: (done: number, total: number) => void): Promise<void> {
		const gen = ++this.generation;
		const started = performance.now();
		this.state = "building";
		this.dirty.clear();
		if (!this.cacheResolved) this.rebuildOnResolved = true;

		const s = this.settings();
		this.canon = await this.readCanon();
		if (gen !== this.generation) return;
		const files = this.app.vault.getMarkdownFiles();
		const index = new WordIndex();
		for (let i = 0; i < files.length; i++) {
			const f = files[i];
			const path = nfc(f.path);
			if (this.inScope(path)) index.set(this.record(f));
			if (i > 0 && i % CHUNK === 0) {
				onProgress?.(i, files.length);
				await new Promise<void>((r) => window.setTimeout(r, 0));
				if (gen !== this.generation) return;
			}
		}
		this.index = index;
		for (const path of this.dirty) this.reread(path);
		this.dirty.clear();
		this.taxonomy = this.readTaxonomy(s.pkmFolder);
		this.buildMs = performance.now() - started;
		this.state = "ready";
		this.trigger("change");
	}

	private record(file: TFile, cache?: CachedMetadata | null) {
		const fm = (cache ?? this.app.metadataCache.getFileCache(file))?.frontmatter as Frontmatter | undefined;
		return buildRecord(
			{ path: file.path, basename: file.basename, mtime: file.stat.mtime, ctime: file.stat.ctime, frontmatter: fm },
			this.settings().props,
		);
	}

	private reread(path: string): void {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (f instanceof TFile && this.inScope(nfc(f.path))) this.index.set(this.record(f));
		else this.index.remove(nfc(path));
	}

	private readTaxonomy(folder: string): Taxonomy {
		if (!folder) return emptyTaxonomy();
		const files: PkmFile[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (isUnder(nfc(f.path), folder)) files.push({ path: f.path, basename: f.basename });
		}
		const usage = this.index.usage();
		const tax = buildTaxonomy(files, folder, { usage: (v) => dominantAxis(usage.get(v)) });
		tax.canon = this.canon;
		applyCanonGroups(tax);
		return tax;
	}

	/** 설정에 적힌 속성값 대시보드 노트(.md를 빼고 적어도 찾는다) */
	dashboardFile(path = this.settings().dashboardNote): TFile | null {
		const p = nfc((path ?? "").trim());
		if (!p) return null;
		for (const candidate of [p, `${p}.md`]) {
			const f = this.app.vault.getAbstractFileByPath(candidate);
			if (f instanceof TFile && f.extension === "md") return f;
		}
		return null;
	}

	/** 대시보드 노트를 읽어 정본 목록으로 — 노트를 정하지 않았거나 없으면 null */
	async readCanon(path = this.settings().dashboardNote): Promise<Canon | null> {
		const file = this.dashboardFile(path);
		if (!file) return null;
		try {
			return parseDashboard(await this.app.vault.cachedRead(file));
		} catch (e) {
			console.error("A4P WORD 허브: 속성값 대시보드를 읽지 못했습니다", e);
			return null;
		}
	}

	/** 대시보드 노트가 바뀌었을 때 — 목록만 다시 읽는다 */
	private async refreshCanon(): Promise<void> {
		const gen = this.generation;
		const canon = await this.readCanon();
		if (gen !== this.generation || this.state !== "ready") return;
		this.canon = canon;
		this.taxonomy.canon = canon;
		applyCanonGroups(this.taxonomy);
		this.emitSoon();
	}

	/** 설정 화면의 「검증」 — 색인 없이 폴더만 읽어 값 수를 센다(쓰인 속성으로 정하는 ③은 뺌) */
	previewTaxonomy(folder: string): Taxonomy {
		const files: PkmFile[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (isUnder(nfc(f.path), folder)) files.push({ path: f.path, basename: f.basename });
		}
		return buildTaxonomy(files, folder);
	}

	hasValues(): boolean {
		return totalEntries(this.taxonomy) > 0;
	}

	// ── 바뀐 것만 다시 읽기 ─────────────────────────────────

	private touchesPkm(path: string): boolean {
		return isUnder(nfc(path), this.settings().pkmFolder);
	}

	private scheduleTaxonomy(): void {
		if (this.taxTimer !== null) window.clearTimeout(this.taxTimer);
		this.taxTimer = window.setTimeout(() => {
			this.taxTimer = null;
			if (this.state !== "ready") return;
			this.taxonomy = this.readTaxonomy(this.settings().pkmFolder);
			this.emitSoon();
		}, 300);
	}

	private emitSoon(): void {
		if (this.emitTimer !== null) return;
		// 여러 노트를 잇달아 쓰는 동안에는 드문드문만 알린다(`hold`)
		this.emitTimer = window.setTimeout(
			() => {
				this.emitTimer = null;
				this.trigger("change");
			},
			this.holds > 0 ? HELD_EMIT_MS : EMIT_MS,
		);
	}

	/**
	 * 여러 노트를 잇달아 쓰는 동안 부른다 — 돌려받은 함수를 끝에서 부르면 풀린다.
	 * 색인은 그때그때 맞추지만 화면 알림은 드문드문만 보낸다. 노트를 하나 쓸 때마다 화면 전체를 다시 그리면
	 * 수백 개를 고칠 때 쓰는 일과 그리는 일이 한 줄에서 다퉈 둘 다 느려진다.
	 */
	hold(): () => void {
		this.holds++;
		let done = false;
		return () => {
			if (done) return;
			done = true;
			this.holds = Math.max(0, this.holds - 1);
			if (this.holds > 0 || this.emitTimer === null) return;
			// 기다리던 알림은 곧바로 보낸다
			window.clearTimeout(this.emitTimer);
			this.emitTimer = null;
			this.emitSoon();
		};
	}

	private onChanged(file: TFile, cache: CachedMetadata): void {
		if (file.extension !== "md") return;
		if (this.state === "building") {
			this.dirty.add(file.path);
			return;
		}
		if (this.state !== "ready") return;
		const path = nfc(file.path);
		if (this.dashboardFile()?.path === file.path) void this.refreshCanon();
		if (!this.inScope(path)) return;
		this.index.set(this.record(file, cache));
		this.emitSoon();
	}

	private onCreate(file: TAbstractFile): void {
		if (this.state !== "ready") return;
		if (file instanceof TFile && file.extension === "md" && this.touchesPkm(file.path)) this.scheduleTaxonomy();
	}

	private onDelete(file: TAbstractFile): void {
		if (this.state === "building") {
			this.dirty.add(file.path);
			return;
		}
		if (this.state !== "ready") return;
		const path = nfc(file.path);
		const removed = file instanceof TFolder ? this.index.removeUnder(path) > 0 : this.index.remove(path);
		if (this.touchesPkm(path) || isUnder(this.settings().pkmFolder, path)) this.scheduleTaxonomy();
		if (removed) this.emitSoon();
	}

	private onRename(file: TAbstractFile, oldPath: string): void {
		if (this.state === "building") {
			// 폴더 이름이 바뀌면 그 아래 경로가 통째로 달라진다 — 끝난 뒤 한 번 더 만든다
			this.rebuildOnResolved = false;
			if (this.rebuildTimer === null) {
				this.rebuildTimer = window.setTimeout(() => {
					this.rebuildTimer = null;
					void this.rebuild();
				}, 0);
			}
			return;
		}
		if (this.state !== "ready") return;
		const from = nfc(oldPath);
		if (file instanceof TFolder) {
			// 하위 파일마다 rename이 온다는 보장이 없다 — 옛 경로를 빼고 새 경로를 직접 다시 읽는다
			this.index.removeUnder(from);
			const prefix = nfc(file.path);
			for (const f of this.app.vault.getMarkdownFiles()) {
				const p = nfc(f.path);
				if (isUnder(p, prefix) && this.inScope(p)) this.index.set(this.record(f));
			}
		} else if (file instanceof TFile) {
			this.index.remove(from);
			if (file.extension === "md" && this.inScope(nfc(file.path))) this.index.set(this.record(file));
		}
		if (this.touchesPkm(from) || this.touchesPkm(file.path) || isUnder(this.settings().pkmFolder, from)) this.scheduleTaxonomy();
		this.emitSoon();
	}
}
