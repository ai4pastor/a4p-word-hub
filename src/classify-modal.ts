import { App, Modal, TFile } from "obsidian";
import { buildClassifyOps, BuiltOps, CLASS_KEYS, ClassifyOptions, ClassKey, CurrentValues, defaultClassifyOptions, ExistingMode, Proposal, TemplateScan } from "./classify";
import { describeChange, EditOp, KeyChange, resolvePlain } from "./edit";
import type WordHubPlugin from "./main";
import { RunResult } from "./template-runner";
import { nfc } from "./text";
import { AxisId } from "./types";

/**
 * 템플릿으로 분류 — ① 무엇을 돌릴지 확인 ② 노트마다 템플릿을 돌려 제안 받기 ③ 제안을 보고 고른 것만 적용.
 * ②까지는 노트에 아무것도 쓰지 않는다. ③의 쓰기는 허브의 다른 고치기와 같이 되돌릴 수 있다.
 *
 * 「값 입히기」(기준 노트의 값을 고른 노트에)도 ③의 화면을 그대로 쓴다 — 제안이 템플릿이 아니라 기준 노트에서 올 뿐이다.
 */

/** 템플릿 없이 바로 ③으로 가는 경우(값 입히기) */
export interface ClassifyPreset {
	/** 기준 노트 */
	note: TFile;
	proposal: Proposal;
}

const FIRST_RUN = 20;
/** 제안 화면에 그리는 줄 수 — 넘는 노트는 한 줄로 줄여 적는다(적용에는 모두 들어간다) */
const ROW_MAX = 300;
const EMPTY_CURRENT: CurrentValues = { values: { W: [], O: [], R: [], D: [] }, plain: { W: [], O: [], R: [], D: [] }, tags: [] };

interface Row {
	result: RunResult;
	built: BuiltOps | null;
	changes: KeyChange[];
}

export class ClassifyModal extends Modal {
	private phase: "confirm" | "running" | "review" = "confirm";
	private stopping = false;
	private force = false;
	private limit: number;
	private results: RunResult[] = [];
	private options: ClassifyOptions = defaultClassifyOptions();
	/** 사람이 표시를 끈 노트 */
	private unpicked = new Set<string>();
	private applying = false;
	/** 지금 선택으로 계산해 둔 줄 — 노트 표시만 바꿀 때는 다시 계산하지 않는다 */
	private rowsNow: Row[] = [];
	private footEl: HTMLElement | null = null;
	/** 받은 제안을 버릴지 묻는 중 */
	private asking = false;
	/** 템플릿이 끝나지 않아 도중에 멈춘 까닭 */
	private halted = "";

	constructor(
		app: App,
		private plugin: WordHubPlugin,
		private files: TFile[],
		private template: TFile | null,
		private scan: TemplateScan | null,
		private preset: ClassifyPreset | null = null,
	) {
		super(app);
		this.limit = Math.min(files.length, FIRST_RUN);
	}

	/** 기준 노트의 값을 고른 노트들에 입히는 창 */
	static imprint(app: App, plugin: WordHubPlugin, files: TFile[], preset: ClassifyPreset): ClassifyModal {
		return new ClassifyModal(app, plugin, files, null, null, preset);
	}

	onOpen(): void {
		this.modalEl.addClass("a4p-hub-bulk", "a4p-hub-classify");
		this.plugin.classifying = this;
		if (this.preset) {
			const proposal = this.preset.proposal;
			this.titleEl.setText("값 입히기");
			this.results = this.files.map((file) => ({ file, proposal, notices: [], error: null, wroteDirectly: false }));
			this.phase = "review";
			this.renderReview();
			return;
		}
		this.titleEl.setText("템플릿으로 분류");
		this.renderConfirm();
	}

	onClose(): void {
		this.stopping = true;
		if (this.plugin.classifying === this) this.plugin.classifying = null;
		this.contentEl.empty();
	}

	/**
	 * 제안을 받는 중에 닫으려 하면(Esc · 창 밖 누르기) 닫지 않고 멈춘 뒤 받은 것을 보여 준다.
	 * 받은 제안을 보는 중이면 한 번 묻는다 — 템플릿을 다시 돌리면 비용이 또 들 수 있다.
	 */
	close(): void {
		if (this.phase === "running" && !this.force) {
			this.stopping = true;
			this.contentEl.querySelector(".a4p-hub-cl-now")?.setText("지금 노트까지만 받고 멈춥니다…");
			return;
		}
		if (this.phase === "review" && !this.preset && !this.force && !this.asking && this.pickedRows().length > 0) {
			this.asking = true;
			this.syncFoot();
			return;
		}
		super.close();
	}

	private closeNow(): void {
		this.force = true;
		super.close();
	}

	/** 플러그인이 꺼질 때 */
	abort(): void {
		this.force = true;
		this.stopping = true;
		super.close();
	}

	private axisLabel(key: ClassKey): string {
		return key === "tags" ? "태그" : this.plugin.actions.axisName(key);
	}

	// ── ① 확인 ────────────────────────────────────────────

	private renderConfirm(): void {
		const el = this.contentEl;
		el.empty();
		const { template, scan } = this;
		if (!template || !scan) return;
		const total = this.files.length;
		const head = el.createDiv({ cls: "a4p-hub-bulk-head" });
		const name = head.createEl("strong", { text: `템플릿 「${template.basename}」` });
		name.title = template.path;
		head.createDiv({ text: total === 1 ? `노트 「${this.files[0].basename}」에 돌립니다.` : `노트 ${total.toLocaleString()}개를 골랐습니다.` });

		let startBtn: HTMLButtonElement | null = null;
		let countInput: HTMLInputElement | null = null;
		const label = () => `노트 ${this.limit.toLocaleString()}개 분류 제안 받기`;
		if (total > 1) {
			const line = el.createDiv({ cls: "a4p-hub-cl-limit" });
			line.createSpan({ text: "이번에 돌릴 개수" });
			const input = line.createEl("input", { type: "number" });
			input.min = "1";
			input.max = String(total);
			input.value = String(this.limit);
			countInput = input;
			line.createSpan({ cls: "a4p-hub-bulk-note", text: `목록의 앞에서부터 · 모두 ${total.toLocaleString()}개` });
			input.addEventListener("input", () => {
				const n = Math.round(Number(input.value));
				this.limit = Number.isFinite(n) ? Math.min(total, Math.max(1, n)) : 1;
				startBtn?.setText(label());
			});
		}

		const notes = el.createEl("ul", { cls: "a4p-hub-cl-notes" });
		notes.createEl("li", { text: "노트마다 템플릿을 한 번씩 실행해 분류 제안을 받습니다. 이때는 노트에 아무것도 쓰지 않습니다." });
		notes.createEl("li", { text: "받은 제안을 먼저 보여 드리고, 「적용」을 누른 노트만 속성을 고칩니다. 적용한 뒤에는 「되돌리기」로 돌릴 수 있습니다." });
		if (scan.hosts.length > 0) {
			notes.createEl("li", {
				cls: "is-warn",
				text: `이 템플릿은 노트 내용을 밖으로 보냅니다 → ${scan.hosts.join(" · ")}. 요청 비용은 템플릿에 적어 둔 열쇠(API 키)로 청구됩니다. 허브가 보내는 것은 없습니다.`,
			});
		} else if (scan.requests) {
			notes.createEl("li", { cls: "is-warn", text: "이 템플릿에는 밖으로 요청을 보내는 부분이 있지만, 어디로 보내는지는 읽어 내지 못했습니다. 허브가 보내는 것은 없습니다." });
		} else {
			notes.createEl("li", { text: "템플릿 글에 밖으로 나가는 주소는 보이지 않습니다(글자로 적힌 주소만 살핍니다)." });
		}
		if (scan.external) notes.createEl("li", { cls: "is-warn", text: "이 템플릿은 다른 스크립트 · 템플릿을 불러 씁니다 — 그 안에서 하는 일은 살펴보지 못했습니다." });
		if (!scan.writesFrontmatter) notes.createEl("li", { cls: "is-warn", text: "템플릿에서 속성을 쓰는 부분을 찾지 못했습니다 — 제안이 나오지 않을 수 있습니다." });
		if (scan.otherWrites) notes.createEl("li", { cls: "is-warn", text: "이 템플릿에는 속성 말고 노트 · 파일을 직접 고치는 부분이 있습니다. 그런 쓰기는 허브가 미리 보여 주거나 되돌릴 수 없습니다." });
		if (scan.prompts) notes.createEl("li", { cls: "is-warn", text: "이 템플릿은 실행 중에 물어보는 창을 띄웁니다 — 노트마다 답해야 합니다." });
		notes.createEl("li", { text: "템플릿은 볼트 안에서 무엇이든 할 수 있는 코드입니다. 위 내용은 템플릿 글을 훑어본 어림이니, 직접 만들었거나 믿을 수 있는 템플릿만 실행하세요." });

		const foot = el.createDiv({ cls: "a4p-hub-bulk-foot" });
		foot.createEl("button", { text: "닫기" }).addEventListener("click", () => this.close());
		startBtn = foot.createEl("button", { cls: "mod-cta", text: label() });
		startBtn.addEventListener("click", () => void this.start());
		// 여러 노트면 실행 단추에 포커스를 두지 않는다 — Enter 한 번에 여러 건의 요청(비용)이 나가지 않게
		const first: HTMLElement = countInput ?? startBtn;
		window.setTimeout(() => {
			first.focus();
			countInput?.select();
		}, 0);
	}

	// ── ② 제안 받기 ───────────────────────────────────────

	private async start(): Promise<void> {
		const template = this.template;
		if (this.phase !== "confirm" || !template) return;
		this.phase = "running";
		const targets = this.files.slice(0, this.limit);
		const el = this.contentEl;
		el.empty();
		const head = el.createDiv({ cls: "a4p-hub-bulk-head" });
		const count = head.createEl("strong", { text: `분류 제안을 받는 중… 0 / ${targets.length}` });
		const now = head.createDiv({ cls: "a4p-hub-cl-now", text: "" });
		head.createDiv({ cls: "a4p-hub-bulk-note", text: "아직 노트에는 아무것도 쓰지 않습니다." });
		const bar = el.createDiv({ cls: "a4p-hub-cl-bar" }).createDiv({ cls: "a4p-hub-cl-fill" });
		const foot = el.createDiv({ cls: "a4p-hub-bulk-foot" });
		const stop = foot.createEl("button", { text: "그만 — 받은 것까지만 보기" });
		stop.addEventListener("click", () => {
			this.stopping = true;
			stop.disabled = true;
			now.setText("지금 노트까지만 받고 멈춥니다…");
		});

		for (let i = 0; i < targets.length; i++) {
			if (this.stopping) break;
			now.setText(targets[i].basename);
			const res = await this.plugin.runner.run(targets[i], template);
			this.results.push(res);
			if (res.timedOut) {
				// 끝나지 않은 템플릿 위에 다음 노트를 돌리지 않는다
				this.halted = `「${targets[i].basename}」에서 템플릿이 끝나지 않아 여기서 멈췄습니다 — 남은 노트 ${(targets.length - i - 1).toLocaleString()}개는 돌리지 않았습니다.`;
				break;
			}
			count.setText(`분류 제안을 받는 중… ${i + 1} / ${targets.length}`);
			bar.style.width = `${Math.round(((i + 1) / targets.length) * 100)}%`;
		}
		if (this.force) return;
		this.phase = "review";
		this.stopping = false;
		this.renderReview();
	}

	// ── ③ 제안 보기 · 적용 ─────────────────────────────────

	private current(path: string): CurrentValues {
		const rec = this.plugin.store.index.get(nfc(path));
		return rec ? { values: rec.values, plain: rec.plain, tags: rec.tags } : EMPTY_CURRENT;
	}

	private rows(): Row[] {
		const tax = this.plugin.store.taxonomy;
		const resolve = (axis: AxisId, name: string) => resolvePlain(tax, axis, name);
		const built = this.results.map((r) => (r.proposal ? buildClassifyOps(r.proposal, this.current(r.file.path), this.options, resolve) : null));
		const items: { path: string; ops: EditOp[] }[] = [];
		this.results.forEach((r, i) => {
			const b = built[i];
			if (b && b.ops.length > 0) items.push({ path: r.file.path, ops: b.ops });
		});
		const plan = this.plugin.writer.planEach(items, "");
		const changes = new Map(plan.notes.map((n) => [n.file.path, n.changes]));
		return this.results.map((r, i) => ({ result: r, built: built[i], changes: changes.get(r.file.path) ?? [] }));
	}

	private describe(key: string, v: unknown): string {
		return describeChange(key, v, this.plugin.settings.props);
	}

	private pickedRows(): Row[] {
		return this.rowsNow.filter((r) => r.changes.length > 0 && !this.unpicked.has(r.result.file.path));
	}

	private renderReview(): void {
		const el = this.contentEl;
		// 선택을 바꿔 다시 그릴 때 보던 자리를 지킨다
		const scroll = el.querySelector<HTMLElement>(".a4p-hub-bulk-list")?.scrollTop ?? 0;
		el.empty();
		const rows = (this.rowsNow = this.rows());
		const changed = rows.filter((r) => r.changes.length > 0);
		const failed = rows.filter((r) => !r.result.proposal).length;
		const dropped = rows.reduce((n, r) => n + (r.built?.dropped.length ?? 0), 0);

		const head = el.createDiv({ cls: "a4p-hub-bulk-head" });
		const title = head.createEl("strong", {
			text: this.preset ? `「${this.preset.note.basename}」의 값을 고른 노트에 입히기` : `템플릿 「${this.template?.basename ?? ""}」의 분류 제안`,
		});
		if (this.preset) title.title = this.preset.note.path;
		const parts = [`노트 ${rows.length.toLocaleString()}개 중 바뀔 노트 ${changed.length.toLocaleString()}개`];
		if (failed > 0) parts.push(`제안을 못 받은 노트 ${failed.toLocaleString()}개`);
		if (dropped > 0) parts.push(`PKM 폴더에 없는 값 ${dropped.toLocaleString()}개는 뺌`);
		head.createDiv({ text: parts.join(" · ") });
		if (this.halted) head.createDiv({ cls: "a4p-hub-cl-msg is-warn", text: `⚠ ${this.halted}` });
		head.createDiv({ cls: "a4p-hub-bulk-note", text: "아직 쓰지 않았습니다. 속성(머리말)만 고치고 본문은 그대로이며, 적용한 뒤 「되돌리기」로 돌릴 수 있습니다." });

		// 실행하는 동안 숨겨 둔 알림 — 템플릿 것과 다른 곳에서 뜬 것이 섞여 있어 모두 볼 수 있게 한다
		const notices: string[] = [];
		for (const r of rows) for (const n of r.result.notices) if (!notices.includes(n)) notices.push(n);
		if (notices.length > 0) {
			const box = head.createEl("details", { cls: "a4p-hub-cl-notices" });
			box.createEl("summary", { text: `실행하는 동안 뜬 알림 ${notices.length.toLocaleString()}가지 보기` });
			box.createDiv({ cls: "a4p-hub-bulk-note", text: "제안을 받는 동안에는 알림을 화면에 띄우지 않고 여기에 모았습니다. 템플릿이 아닌 다른 곳에서 뜬 알림도 섞여 있을 수 있습니다." });
			for (const n of notices.slice(0, 60)) box.createDiv({ cls: "a4p-hub-cl-msg", text: n });
		}

		// 무엇을 적용할지
		const opts = el.createDiv({ cls: "a4p-hub-cl-opts" });
		const check = (text: string, title: string, value: boolean, set: (v: boolean) => void) => {
			const lab = opts.createEl("label", { cls: "a4p-hub-cl-opt" });
			lab.title = title;
			const cb = lab.createEl("input", { type: "checkbox" });
			cb.checked = value;
			lab.createSpan({ text });
			cb.addEventListener("change", () => {
				set(cb.checked);
				this.renderReview();
			});
		};
		opts.createSpan({ cls: "a4p-hub-cl-optname", text: "적용할 칸" });
		for (const key of CLASS_KEYS) {
			check(this.axisLabel(key), `${this.axisLabel(key)} 제안을 적용합니다`, this.options.use[key], (v) => (this.options.use[key] = v));
		}
		opts.createSpan({ cls: "a4p-hub-cl-sep" });
		const modeLab = opts.createEl("label", { cls: "a4p-hub-cl-opt" });
		modeLab.title = "값이 이미 있는 칸을 어떻게 할지 — 비어 있는 칸은 어느 쪽이든 채웁니다";
		modeLab.createSpan({ text: "값이 있는 칸은" });
		const mode = modeLab.createEl("select", { cls: "dropdown a4p-hub-cl-mode" });
		const modes: [ExistingMode, string][] = [
			["replace", this.preset ? "기준 노트의 값으로 바꾸기" : "제안으로 바꾸기"],
			["append", "있는 값에 덧붙이기"],
			["keep", "그대로 두기(빈 칸만 채움)"],
		];
		for (const [value, text] of modes) mode.createEl("option", { value, text });
		mode.value = this.options.existing;
		mode.addEventListener("change", () => {
			this.options.existing = mode.value as ExistingMode;
			this.renderReview();
		});
		check(
			`${this.axisLabel("R")}도 바꾸기`,
			this.preset
				? `끄면 ${this.axisLabel("R")}는 비어 있을 때만 채웁니다 — 노트마다 진행 단계가 다를 수 있어 기본으로는 건드리지 않습니다`
				: `끄면 ${this.axisLabel("R")}는 비어 있을 때만 채웁니다 — 분류 템플릿은 늘 처음 단계(입력)를 적기 때문에, 이미 진행된 노트의 단계가 되돌아가지 않게 합니다`,
			this.options.overwriteRoute,
			(v) => (this.options.overwriteRoute = v),
		);
		check(
			"태그도 바꾸기",
			"끄면 이미 있는 태그는 두고 없는 태그만 덧붙입니다 — 직접 붙인 태그가 빠지지 않게 합니다. 켜면 태그를 통째로 바꿉니다",
			this.options.replaceTags,
			(v) => (this.options.replaceTags = v),
		);

		const list = el.createDiv({ cls: "a4p-hub-bulk-list" });
		for (const row of rows.slice(0, ROW_MAX)) this.renderRow(list, row);
		if (rows.length > ROW_MAX) {
			const rest = rows.slice(ROW_MAX);
			const restChanged = rest.filter((r) => r.changes.length > 0).length;
			list.createDiv({
				cls: "a4p-hub-bulk-more",
				text: `… 그 밖에 ${rest.length.toLocaleString()}개(바뀔 노트 ${restChanged.toLocaleString()}개) — 화면에는 다 그리지 않았지만 적용에는 모두 들어갑니다`,
			});
		}
		list.scrollTop = scroll;

		this.footEl = el.createDiv({ cls: "a4p-hub-bulk-foot" });
		this.syncFoot();
	}

	/** 아래 단추 줄 — 노트 표시를 바꿀 때는 이 줄만 다시 그린다(목록이 맨 위로 튀지 않게) */
	private syncFoot(): void {
		const foot = this.footEl;
		if (!foot) return;
		foot.empty();
		const picked = this.pickedRows();
		if (this.asking) {
			foot.createSpan({ cls: "a4p-hub-cl-ask", text: `받은 제안 ${picked.length.toLocaleString()}개를 쓰지 않고 닫을까요? 다시 받으려면 템플릿을 또 돌려야 합니다.` });
			const stay = foot.createEl("button", { cls: "mod-cta", text: "계속 보기" });
			stay.addEventListener("click", () => {
				this.asking = false;
				this.syncFoot();
			});
			foot.createEl("button", { text: "쓰지 않고 닫기" }).addEventListener("click", () => this.closeNow());
			window.setTimeout(() => stay.focus(), 0);
			return;
		}
		foot.createEl("button", { text: picked.length > 0 ? "닫기 (쓰지 않음)" : "닫기" }).addEventListener("click", () => this.closeNow());
		if (picked.length > 0) {
			const apply = foot.createEl("button", { cls: "mod-cta", text: `노트 ${picked.length.toLocaleString()}개에 적용` });
			apply.addEventListener("click", () => void this.apply(picked));
		}
	}

	private renderRow(list: HTMLElement, row: Row): void {
		const { result, built, changes } = row;
		const path = result.file.path;
		const el = list.createDiv({ cls: "a4p-hub-bulk-row a4p-hub-cl-row" });
		const nameLine = el.createEl("label", { cls: "a4p-hub-bulk-name a4p-hub-cl-name" });
		nameLine.title = path;
		if (changes.length > 0) {
			const cb = nameLine.createEl("input", { type: "checkbox" });
			cb.checked = !this.unpicked.has(path);
			cb.addEventListener("change", () => {
				if (cb.checked) this.unpicked.delete(path);
				else this.unpicked.add(path);
				el.toggleClass("is-off", !cb.checked);
				this.asking = false;
				this.syncFoot();
			});
		}
		nameLine.createSpan({ text: result.file.basename });
		el.toggleClass("is-off", changes.length === 0 || this.unpicked.has(path));

		for (const c of changes) {
			const line = el.createDiv({ cls: "a4p-hub-bulk-change" });
			line.createSpan({ cls: "a4p-hub-bulk-key", text: c.key });
			line.createSpan({ cls: "a4p-hub-bulk-before", text: this.describe(c.key, c.before) });
			line.createSpan({ cls: "a4p-hub-bulk-arrow", text: "→" });
			line.createSpan({ cls: "a4p-hub-bulk-after", text: this.describe(c.key, c.after) });
		}

		const note = (text: string, warn = false) => el.createDiv({ cls: warn ? "a4p-hub-cl-msg is-warn" : "a4p-hub-cl-msg", text });
		if (result.error) note(`✗ ${result.error}`, true);
		else if (!result.proposal) note("제안 없음 — 템플릿이 이 노트의 속성을 정하지 않았습니다.", true);
		else if (changes.length === 0) note("바뀔 것 없음 — 지금 값이 제안과 같거나, 위에서 고른 대로 그대로 둡니다.");
		if (built && built.dropped.length > 0) note(`PKM 폴더에 없는 값이라 뺌: ${built.dropped.map((d) => d.value).join(" · ")}`, true);
		if (built && built.kept.length > 0) note(`값이 있어 그대로 둠: ${built.kept.map((k) => this.axisLabel(k)).join(" · ")}`);
		if (built && built.empty.length > 0) note(`템플릿이 고르지 못한 칸(그대로 둠): ${built.empty.map((k) => this.axisLabel(k)).join(" · ")}`);
		if (result.proposal && result.proposal.otherKeys.length > 0) note(`템플릿이 바꾸려던 다른 속성(허브는 쓰지 않음): ${result.proposal.otherKeys.join(" · ")}`);
		if (result.wroteDirectly) note("⚠ 템플릿이 이 노트를 직접 고쳤습니다 — 허브가 받지 못한 쓰기라 되돌리기 기록에 없습니다.", true);
		// 템플릿이 띄운 알림: 제안을 못 받았을 때는 모두, 받았을 때는 경고만
		const quiet = !!result.proposal && !result.error;
		const shown = result.notices.filter((n) => !quiet || /⚠|❌|실패|오류|error/i.test(n));
		for (const n of shown.slice(0, 4)) note(`템플릿 알림: ${n}`);
	}

	private async apply(picked: Row[]): Promise<void> {
		if (this.applying) return;
		if (this.plugin.writer.isBusy) {
			this.plugin.notice("앞의 작업이 아직 끝나지 않았습니다.");
			return;
		}
		this.applying = true;
		const items = picked.filter((r) => r.built).map((r) => ({ path: r.result.file.path, ops: (r.built as BuiltOps).ops }));
		const label = this.preset
			? `값 입히기 — 노트 ${items.length.toLocaleString()}개 ← 「${this.preset.note.basename}」`
			: `템플릿 분류 — 노트 ${items.length.toLocaleString()}개`;
		const plan = this.plugin.writer.planEach(items, label);
		this.closeNow();
		const res = await this.plugin.writer.apply(plan);
		const parts = [this.preset ? `노트 ${res.written.toLocaleString()}개에 값을 입혔습니다` : `노트 ${res.written.toLocaleString()}개를 분류했습니다`];
		if (res.failed.length > 0) parts.push(`${res.failed.length}개는 쓰지 못했습니다`);
		this.plugin.notice(`${parts.join(" · ")} — 잘못됐으면 「되돌리기」`);
		this.plugin.touchUndo();
	}
}
