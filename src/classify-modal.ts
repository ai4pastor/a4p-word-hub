import { App, Modal, TFile } from "obsidian";
import { buildClassifyOps, BuiltOps, CLASS_KEYS, ClassifyOptions, ClassKey, CurrentValues, defaultClassifyOptions, TemplateScan } from "./classify";
import { describeProp, EditOp, KeyChange, resolvePlain } from "./edit";
import type WordHubPlugin from "./main";
import { RunResult } from "./template-runner";
import { nfc } from "./text";
import { AxisId } from "./types";
import { Frontmatter, readTags } from "./values";

/**
 * 템플릿으로 분류 — ① 무엇을 돌릴지 확인 ② 노트마다 템플릿을 돌려 제안 받기 ③ 제안을 보고 고른 것만 적용.
 * ②까지는 노트에 아무것도 쓰지 않는다. ③의 쓰기는 허브의 다른 고치기와 같이 되돌릴 수 있다.
 */

const FIRST_RUN = 20;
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

	constructor(
		app: App,
		private plugin: WordHubPlugin,
		private files: TFile[],
		private template: TFile,
		private scan: TemplateScan,
	) {
		super(app);
		this.limit = Math.min(files.length, FIRST_RUN);
	}

	onOpen(): void {
		this.modalEl.addClass("a4p-hub-bulk", "a4p-hub-classify");
		this.titleEl.setText("템플릿으로 분류");
		this.plugin.classifying = this;
		this.renderConfirm();
	}

	onClose(): void {
		this.stopping = true;
		if (this.plugin.classifying === this) this.plugin.classifying = null;
		this.contentEl.empty();
	}

	/** 제안을 받는 중에 닫으려 하면(Esc · 창 밖 누르기) 닫지 않고 멈춘 뒤 받은 것을 보여 준다 */
	close(): void {
		if (this.phase === "running" && !this.force) {
			this.stopping = true;
			this.contentEl.querySelector(".a4p-hub-cl-now")?.setText("지금 노트까지만 받고 멈춥니다…");
			return;
		}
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
		const total = this.files.length;
		const head = el.createDiv({ cls: "a4p-hub-bulk-head" });
		const name = head.createEl("strong", { text: `템플릿 「${this.template.basename}」` });
		name.title = this.template.path;
		head.createDiv({ text: total === 1 ? `노트 「${this.files[0].basename}」에 돌립니다.` : `노트 ${total.toLocaleString()}개를 골랐습니다.` });

		let startBtn: HTMLButtonElement | null = null;
		const label = () => `노트 ${this.limit.toLocaleString()}개 분류 제안 받기`;
		if (total > 1) {
			const line = el.createDiv({ cls: "a4p-hub-cl-limit" });
			line.createSpan({ text: "이번에 돌릴 개수" });
			const input = line.createEl("input", { type: "number" });
			input.min = "1";
			input.max = String(total);
			input.value = String(this.limit);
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
		const scan = this.scan;
		if (scan.hosts.length > 0) {
			notes.createEl("li", {
				cls: "is-warn",
				text: `이 템플릿은 노트 내용을 밖으로 보냅니다 → ${scan.hosts.join(" · ")}. 요청 비용은 템플릿에 적어 둔 열쇠(API 키)로 청구됩니다. 허브가 보내는 것은 없습니다.`,
			});
		} else {
			notes.createEl("li", { text: "템플릿에서 밖으로 나가는 주소는 찾지 못했습니다." });
		}
		if (!scan.writesFrontmatter) notes.createEl("li", { cls: "is-warn", text: "템플릿에서 속성을 쓰는 부분(processFrontMatter)을 찾지 못했습니다 — 제안이 나오지 않을 수 있습니다." });
		if (scan.otherWrites) notes.createEl("li", { cls: "is-warn", text: "이 템플릿에는 속성 말고 노트 · 파일을 직접 고치는 부분이 있습니다. 그런 쓰기는 허브가 미리 보여 주거나 되돌릴 수 없습니다." });
		if (scan.prompts) notes.createEl("li", { cls: "is-warn", text: "이 템플릿은 실행 중에 물어보는 창을 띄웁니다 — 노트마다 답해야 합니다." });

		const foot = el.createDiv({ cls: "a4p-hub-bulk-foot" });
		foot.createEl("button", { text: "닫기" }).addEventListener("click", () => this.close());
		startBtn = foot.createEl("button", { cls: "mod-cta", text: label() });
		startBtn.addEventListener("click", () => void this.start());
		const btn = startBtn;
		window.setTimeout(() => btn.focus(), 0);
	}

	// ── ② 제안 받기 ───────────────────────────────────────

	private async start(): Promise<void> {
		if (this.phase !== "confirm") return;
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
			const res = await this.plugin.runner.run(targets[i], this.template);
			this.results.push(res);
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
		if (v === undefined) return "(속성 없음)";
		if (key === this.plugin.settings.props.tags) {
			const tags = readTags({ v } as Frontmatter, "v");
			return tags.length > 0 ? tags.map((t) => `#${t}`).join(" ") : "(비어 있음)";
		}
		return describeProp(v);
	}

	private renderReview(): void {
		const el = this.contentEl;
		el.empty();
		const rows = this.rows();
		const changed = rows.filter((r) => r.changes.length > 0);
		const picked = changed.filter((r) => !this.unpicked.has(r.result.file.path));
		const failed = rows.filter((r) => !r.result.proposal).length;
		const dropped = rows.reduce((n, r) => n + (r.built?.dropped.length ?? 0), 0);

		const head = el.createDiv({ cls: "a4p-hub-bulk-head" });
		head.createEl("strong", { text: `템플릿 「${this.template.basename}」의 분류 제안` });
		const parts = [`노트 ${rows.length.toLocaleString()}개 중 바뀔 노트 ${changed.length.toLocaleString()}개`];
		if (failed > 0) parts.push(`제안을 못 받은 노트 ${failed.toLocaleString()}개`);
		if (dropped > 0) parts.push(`PKM 폴더에 없는 값 ${dropped.toLocaleString()}개는 뺌`);
		head.createDiv({ text: parts.join(" · ") });
		head.createDiv({ cls: "a4p-hub-bulk-note", text: "아직 쓰지 않았습니다. 속성(머리말)만 고치고 본문은 그대로이며, 적용한 뒤 「되돌리기」로 돌릴 수 있습니다." });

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
		check("빈 칸만 채우기", "값이 이미 있는 칸은 그대로 두고, 비어 있는 칸만 제안으로 채웁니다", this.options.fillOnly, (v) => (this.options.fillOnly = v));
		check(
			`${this.axisLabel("R")}도 바꾸기`,
			`끄면 ${this.axisLabel("R")}는 비어 있을 때만 채웁니다 — 분류 템플릿은 늘 처음 단계(입력)를 적기 때문에, 이미 진행된 노트의 단계가 되돌아가지 않게 합니다`,
			this.options.overwriteRoute,
			(v) => (this.options.overwriteRoute = v),
		);

		const list = el.createDiv({ cls: "a4p-hub-bulk-list" });
		for (const row of rows) this.renderRow(list, row);

		const foot = el.createDiv({ cls: "a4p-hub-bulk-foot" });
		foot.createEl("button", { text: picked.length > 0 ? "닫기 (쓰지 않음)" : "닫기" }).addEventListener("click", () => this.close());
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
				this.renderReview();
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
		const plan = this.plugin.writer.planEach(items, `템플릿 분류 — 노트 ${items.length.toLocaleString()}개`);
		this.close();
		const res = await this.plugin.writer.apply(plan);
		const parts = [`노트 ${res.written.toLocaleString()}개를 분류했습니다`];
		if (res.failed.length > 0) parts.push(`${res.failed.length}개는 쓰지 못했습니다`);
		this.plugin.notice(`${parts.join(" · ")} — 잘못됐으면 「되돌리기」`);
		this.plugin.touchUndo();
	}
}
