import { Notice, TFile, TFolder } from "obsidian";
import { BulkModal } from "./bulk-modal";
import { ClassifyModal } from "./classify-modal";
import { EditOp } from "./edit";
import type WordHubPlugin from "./main";
import { badNameChar, NameModal } from "./name-modal";
import { ListPicker, PickItem, TagPicker } from "./picker";
import { nearest } from "./similar";
import { findEntry, folderAxis, markerAxis } from "./taxonomy";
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

	// ── 노트를 휴지통으로 ──────────────────────────────────

	/**
	 * 고른 노트를 휴지통으로 — 무엇이 옮겨지는지 먼저 보여 주고, 확인하면 옮긴다.
	 * 영구 삭제는 하지 않는다: 옵시디언 설정(파일 및 링크 → 삭제된 파일)이 「볼트의 .trash 폴더」면 거기로,
	 * 그 밖에는(「영구 삭제」로 되어 있어도) 시스템 휴지통으로. 시스템 휴지통을 못 쓰는 기기에서는 옵시디언이 .trash로 옮긴다.
	 * PKM 폴더의 값 노트 · 빼고 보는 폴더의 노트는 옮기지 않는다.
	 */
	trashNotes(paths: string[], onDone?: (gone: string[]) => void): void {
		if (this.plugin.classifying || this.plugin.runner.isRunning || this.plugin.writer.isBusy || this.trashing) {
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
		new TrashModal(this.app, items, where, async () => {
			const gone = await this.moveToTrash(files, system);
			onDone?.(gone);
		}).open();
	}

	private trashing = false;

	private async moveToTrash(files: TFile[], system: boolean): Promise<string[]> {
		if (this.trashing) return [];
		this.trashing = true;
		const gone: string[] = [];
		let failed = 0;
		const total = files.length;
		const progress = total >= 25 ? new Notice(`휴지통으로 옮기는 중… 0 / ${total}`, 0) : null;
		try {
			for (let i = 0; i < total; i++) {
				const file = files[i];
				try {
					// vault.trash는 영구 삭제하지 않는다(시스템 휴지통 → 안 되면 .trash)
					await this.app.vault.trash(file, system);
					gone.push(file.path);
				} catch (e) {
					console.error("A4P WORD 허브: 휴지통으로 옮기지 못했습니다", file.path, e);
					failed++;
				}
				if (progress && (i % 10 === 9 || i === total - 1)) progress.setMessage(`휴지통으로 옮기는 중… ${i + 1} / ${total}`);
			}
		} finally {
			progress?.hide();
			this.trashing = false;
		}
		const parts = [`노트 ${gone.length.toLocaleString()}개를 휴지통으로 옮겼습니다`];
		if (failed > 0) parts.push(`${failed}개는 옮기지 못했습니다`);
		this.plugin.notice(`${parts.join(" · ")} — 되살리려면 휴지통에서 꺼내세요`);
		return gone;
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
		if (this.plugin.classifying || runner.isRunning || this.plugin.writer.isBusy) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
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

	/** 미리보기 태그 줄의 「+」 — 볼트에서 쓰는 태그 가운데 고르거나 새 태그를 적어 더한다 */
	pickTag(path: string, have: string[]): void {
		const counts = new Map<string, number>();
		for (const rec of this.plugin.store.index.list()) {
			for (const t of rec.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
		}
		const items: PickItem[] = Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([tag, n]) => ({ value: tag, label: `#${tag}`, hint: `노트 ${n.toLocaleString()}개` }));
		new TagPicker(this.app, "더할 태그 — 고르거나 새 이름을 적고 Enter", items, new Set(have), (tag) => {
			void this.now(path, [{ kind: "tagAdd", value: tag }], `#${tag} 더하기`);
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

	private nameProblem(axis: AxisId, name: string, folder: string, current?: string): string | null {
		if (!name) return "이름을 적어 주세요.";
		const bad = badNameChar(name);
		if (bad) return `이름에 「${bad}」는 쓸 수 없습니다.`;
		if (name === current) return "지금 이름과 같습니다.";
		if (this.tax.axisOf.has(name) || this.app.vault.getAbstractFileByPath(`${folder}/${name}.md`)) return "같은 이름의 값이 이미 있습니다.";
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
			validate: (name) => this.nameProblem(entry.axis, name, folder, entry.value),
			onSubmit: async (name) => {
				try {
					await this.app.fileManager.renameFile(file, `${folder}/${name}.md`);
				} catch (e) {
					console.error("A4P WORD 허브: 값 이름을 바꾸지 못했습니다", e);
					this.plugin.notice("이름을 바꾸지 못했습니다. 같은 이름의 파일이 있는지 확인해 주세요.");
					return;
				}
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
