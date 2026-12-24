import { App, Component, MarkdownRenderer, Notice, Platform, setIcon, TFile } from "obsidian";
import { eolOf, joinNote, splitNote, withEol } from "./note-body";

/**
 * 오른쪽 미리보기 — 노트 줄을 누르면 창을 떠나지 않고 내용을 본다.
 * 미리보기 안 링크는 이어서 미리보기(← · Esc로 한 단계씩 복귀), [열기]는 새 탭.
 * 뼈대는 A4P 성경구절 「설교 성경 지도」의 미리보기에서 가져왔다(렌더 세대 번호 · 줄 위치 보정).
 */

export interface PreviewHost {
	app: App;
	/** is-previewing을 붙일 바깥 틀 */
	rootEl: HTMLElement;
	/** 왼쪽 목록의 스크롤 칸 — 창 모양이 바뀌어도 누른 줄이 같은 높이에 남게 맞춘다 */
	listEl: HTMLElement;
	previewEl: HTMLElement;
	/** 목록 줄 선택자 — data-path로 미리보기 중인 줄을 찾는다 */
	rowSelector: string;
	/** [열기] — 새 탭으로 열기(큰 창이면 창을 닫고) */
	openNote(file: TFile): void;
	/** 머리줄 아래 속성 칸 그리기 */
	renderProps?(el: HTMLElement, file: TFile): void;
	/** 열림 · 닫힘 · 다른 노트로 바뀜 */
	onChange?(): void;
	/** 본문 글자 크기 배율(1 = 옵시디언의 본문 크기) — 읽기 · 바꾸기. 없으면 크기 단추를 만들지 않는다 */
	getZoom?(): number;
	setZoom?(zoom: number): void;
	/** 이 노트를 허브에서 관리(이름 바꾸기 · 휴지통으로)할 수 있는가 — 값 노트 · 빼고 볼 폴더의 노트는 아니다 */
	canManage?(file: TFile): boolean;
	renameNote?(file: TFile): void;
	trashNote?(file: TFile): void;
	/** 목록의 앞(-1) · 뒤(1) 노트로 — 머리줄의 ▲ ▼. 터치 화면 · 좁은 창(미리보기가 목록을 가림)에서 ↑↓ 키를 대신한다 */
	step?(delta: number): void;
	canStep?(): boolean;
	/** 본문에서 찾는 낱말(소문자) — 미리보기 본문에서 칠하고 처음 나오는 곳으로 내려간다 */
	marks?(): string[];
	/** 지금은 본문을 고치면 안 되는 까닭(다른 쓰기가 도는 중 등) — 괜찮으면 null. 없으면 「고치기」를 만들지 않는다 */
	editBlocked?(): string | null;
}

const MOD = Platform.isMacOS ? "⌘" : "Ctrl";

/** 본문을 고치는 중의 상태 */
interface EditState {
	file: TFile;
	/** 고치기 시작할 때의 본문(파일 그대로) — 저장할 때 그새 바뀌었는지 견준다 */
	base: string;
	eol: "\r\n" | "\n";
	ta: HTMLTextAreaElement;
	boxEl: HTMLElement;
	/** 머리줄의 취소 · 저장 */
	barEl: HTMLElement;
	/** 묻는 줄(저장하지 않고 떠날 때 · 그새 바뀌었을 때) */
	askEl: HTMLElement;
	saveBtn: HTMLButtonElement;
	saving: boolean;
}

/** 줄바꿈만 다른 글은 같은 글로 본다 — 글상자는 줄바꿈을 모두 \n으로 돌려주므로, CRLF와 LF가 섞인 노트가 열자마자 「고친 글」로 잡히지 않게 */
function sameLines(a: string, b: string): boolean {
	return a === b || a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");
}

/** 스크롤 칸에서 지금 자리의 비율(0 ~ 1) — 미리보기와 글상자를 오갈 때 읽던 자리를 비슷하게 맞춘다 */
function scrollRatio(el: HTMLElement): number {
	const max = el.scrollHeight - el.clientHeight;
	return max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0;
}

/** 본문 글자 크기 배율의 범위와 한 번에 바뀌는 폭 */
export const ZOOM_MIN = 0.7;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 0.1;

export function clampZoom(v: unknown): number {
	const n = typeof v === "number" && isFinite(v) ? v : 1;
	return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n)) * 10) / 10;
}

interface Shown {
	file: TFile;
	/** 목록에서 고른 줄의 경로(링크를 따라가도 처음 연 줄) */
	rowKey: string;
}

const STACK_MAX = 50;

/** 미리보기의 모습 — 따라 들어간 길(처음 연 노트부터 지금 노트까지) */
export interface PreviewSnapshot {
	rowKey: string;
	paths: string[];
}

export function stripFrontmatter(text: string): string {
	return text.replace(/^﻿/, "").replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
}

/** 한 노트에서 칠할 곳의 한도 — 흔한 낱말로 긴 노트가 굼떠지지 않게 */
const MARKS_MAX = 300;

/**
 * 그려 놓은 본문에서 낱말(소문자)이 나오는 곳을 `<mark>`로 감싼다. 처음 칠한 곳을 돌려준다(없으면 null).
 * 글자 마디(text node) 하나 안에서만 찾는다 — 굵은 글씨 등으로 마디가 갈린 구절은 칠하지 못한다(찾기 결과에는 든다).
 */
export function markWords(root: HTMLElement, words: string[]): HTMLElement | null {
	const list = words.filter(Boolean);
	if (list.length === 0) return null;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const nodes: Text[] = [];
	while (walker.nextNode()) nodes.push(walker.currentNode as Text);
	let first: HTMLElement | null = null;
	let count = 0;
	for (const node of nodes) {
		if (count >= MARKS_MAX) break;
		const text = node.nodeValue ?? "";
		const lower = text.toLowerCase();
		if (!text.trim() || lower.length !== text.length) continue;
		const hit = new Array<boolean>(text.length).fill(false);
		let any = false;
		for (const w of list) {
			for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + w.length)) {
				hit.fill(true, at, at + w.length);
				any = true;
			}
		}
		if (!any) continue;
		const frag = document.createDocumentFragment();
		let i = 0;
		while (i < text.length) {
			let j = i;
			while (j < text.length && hit[j] === hit[i]) j++;
			if (hit[i]) {
				const mark = document.createElement("mark");
				mark.className = "a4p-hub-hit";
				mark.textContent = text.slice(i, j);
				frag.appendChild(mark);
				first ??= mark;
				count++;
			} else frag.appendChild(document.createTextNode(text.slice(i, j)));
			i = j;
		}
		node.parentNode?.replaceChild(frag, node);
	}
	return first;
}

export class PreviewPane extends Component {
	private current: Shown | null = null;
	private stack: Shown[] = [];
	private renderChild: Component | null = null;
	/** 렌더 세대 — 렌더 중 다른 미리보기가 시작되면(연타 · 뒤로) 앞의 렌더는 버린다 */
	private renderToken = 0;
	private scrollBefore = 0;
	private propsEl: HTMLElement | null = null;
	private titleEl: HTMLElement | null = null;
	private edit: EditState | null = null;

	constructor(private host: PreviewHost) {
		super();
	}

	onunload(): void {
		this.renderToken++;
		this.edit = null;
		this.current = null;
		this.stack = [];
	}

	get isOpen(): boolean {
		return this.current !== null;
	}

	/** 지금 미리보기 중인 노트 */
	get file(): TFile | null {
		return this.current?.file ?? null;
	}

	/** 목록에서 고른 줄의 경로 */
	get rowKey(): string | null {
		return (this.stack[0] ?? this.current)?.rowKey ?? null;
	}

	snapshot(): PreviewSnapshot | null {
		if (!this.current) return null;
		return { rowKey: this.current.rowKey, paths: [...this.stack.map((s) => s.file.path), this.current.file.path] };
	}

	/** 적어 둔 모습대로 다시 연다 — 따라 들어간 길도 되살려, Esc로 한 단계씩 나올 수 있다 */
	restore(snap: PreviewSnapshot): void {
		const files = snap.paths.map((p) => this.host.app.vault.getAbstractFileByPath(p)).filter((f): f is TFile => f instanceof TFile);
		const last = files.pop();
		if (!last) return;
		this.stack = files.map((file) => ({ file, rowKey: snap.rowKey }));
		void this.show({ file: last, rowKey: snap.rowKey });
	}

	/** 목록 줄을 눌렀을 때 — 따라간 링크 기록은 비운다 */
	open(file: TFile, anchor: HTMLElement | null = null): void {
		this.leave(() => {
			this.stack = [];
			void this.show({ file, rowKey: file.path }, anchor);
		});
	}

	/**
	 * 지금 보던 노트에서 다른 노트로 이어서 들어간다(미리보기 안의 링크를 누른 것과 같다) — ← · Esc로 돌아온다.
	 * 미리보기가 닫혀 있으면 그냥 연다.
	 */
	follow(file: TFile): void {
		const cur = this.current;
		if (!cur) {
			this.open(file);
			return;
		}
		if (cur.file.path === file.path) return;
		this.leave(() => {
			this.stack.push(cur);
			if (this.stack.length > STACK_MAX) this.stack.shift();
			void this.show({ file, rowKey: cur.rowKey });
		});
	}

	/** 한 단계 뒤로 — 고치는 중이면 미리보기로, 따라간 링크가 있으면 그 전 노트로, 없으면 닫는다 */
	back(): void {
		if (this.edit) {
			this.leave(() => undefined);
			return;
		}
		const prev = this.stack.pop();
		if (prev) void this.show(prev);
		else this.close();
	}

	close(): void {
		this.leave(() => this.shut());
	}

	private shut(): void {
		if (!this.current) return;
		const anchor = this.activeRow();
		this.renderToken++;
		this.current = null;
		this.stack = [];
		this.propsEl = null;
		this.titleEl = null;
		if (this.renderChild) {
			this.removeChild(this.renderChild);
			this.renderChild = null;
		}
		this.host.previewEl.empty();
		this.setLayout(false, anchor);
		this.syncActive();
		this.host.onChange?.();
	}

	/**
	 * 본문 글자 키우기 · 줄이기 — 가− · 100% · 가+. 가운데 숫자를 누르면 원래 크기로.
	 * 크기는 CSS 변수 하나로 바꾼다(본문을 다시 그리지 않아 읽던 자리가 그대로 남는다).
	 */
	private zoomButtons(parent: HTMLElement): void {
		const { getZoom, setZoom, previewEl } = this.host;
		if (!getZoom || !setZoom) return;
		const box = parent.createDiv({ cls: "a4p-hub-pv-zoom" });
		const minus = box.createEl("button", { cls: "a4p-hub-pv-btn a4p-hub-pv-zoombtn", text: "가−" });
		const label = box.createEl("button", { cls: "a4p-hub-pv-btn a4p-hub-pv-zoomnow" });
		const plus = box.createEl("button", { cls: "a4p-hub-pv-btn a4p-hub-pv-zoombtn", text: "가+" });
		minus.title = "본문 글자 줄이기";
		plus.title = "본문 글자 키우기";
		label.title = "원래 크기로";
		for (const b of [minus, label, plus]) b.tabIndex = -1;
		const apply = (zoom: number, save: boolean) => {
			const z = clampZoom(zoom);
			previewEl.style.setProperty("--hub-pv-zoom", String(z));
			label.setText(`${Math.round(z * 100)}%`);
			minus.disabled = z <= ZOOM_MIN;
			plus.disabled = z >= ZOOM_MAX;
			if (save) setZoom(z);
		};
		minus.addEventListener("click", () => apply(clampZoom(getZoom()) - ZOOM_STEP, true));
		plus.addEventListener("click", () => apply(clampZoom(getZoom()) + ZOOM_STEP, true));
		label.addEventListener("click", () => apply(1, true));
		apply(getZoom(), false);
	}

	/**
	 * 노트 이름이 바뀌었을 때 — 들고 있던 줄 경로를 새 경로로 맞추고 머리줄의 이름을 다시 적는다
	 * (본문은 다시 그리지 않는다 — 읽던 자리가 남게).
	 */
	renamed(oldPath: string, newPath: string): void {
		const fix = (s: Shown) => {
			if (s.rowKey.normalize("NFC") === oldPath) s.rowKey = newPath;
		};
		this.stack.forEach(fix);
		if (!this.current) return;
		fix(this.current);
		if (this.titleEl && this.current.file.path.normalize("NFC") === newPath) {
			this.titleEl.setText(this.current.file.basename);
			this.titleEl.title = this.titleEl.hasClass("is-renamable") ? `${this.current.file.path}\n두 번 누르면 이름 바꾸기 (F2)` : this.current.file.path;
		}
		this.syncActive();
	}

	/**
	 * 없어진 노트(휴지통으로 옮긴 것)를 따라온 길에서 걷어 낸다.
	 * 지금 보던 노트가 없어졌으면 그 전 노트로 물러나고, 물러날 곳이 없으면 닫는다.
	 */
	forget(gone: ReadonlySet<string>): void {
		if (!this.current) return;
		if (this.edit && gone.has(this.edit.file.path)) this.endEdit(false);
		this.stack = this.stack.filter((s) => !gone.has(s.file.path));
		if (gone.has(this.current.file.path)) this.back();
	}

	/** 속성만 바뀌었을 때 — 본문은 그대로 두고 속성 칸만 다시 그린다 */
	refreshProps(): void {
		if (!this.current || !this.propsEl) return;
		this.propsEl.empty();
		this.host.renderProps?.(this.propsEl, this.current.file);
	}

	/** 목록을 다시 그린 뒤 — 미리보기 중인 줄 표시를 되살린다 */
	syncActive(): void {
		const key = this.rowKey;
		this.host.listEl
			.querySelectorAll<HTMLElement>(this.host.rowSelector)
			.forEach((row) => row.toggleClass("is-active", !!key && row.dataset.path === key));
	}

	private async show(p: Shown, anchor: HTMLElement | null = null, scrollTo = 0): Promise<void> {
		const { app, previewEl } = this.host;
		const token = ++this.renderToken;
		const wasOpen = this.current !== null;
		this.current = p;
		this.edit = null;
		previewEl.removeClass("is-editing", "is-dirty");
		previewEl.empty();
		if (!wasOpen) this.setLayout(true, anchor);
		this.syncActive();

		const header = previewEl.createDiv({ cls: "a4p-hub-pv-head" });
		const backBtn = header.createEl("button", { cls: "a4p-hub-pv-btn", text: "←" });
		backBtn.title = this.stack.length > 0 ? "이전 미리보기로 (Esc)" : "미리보기 닫기 (Esc)";
		backBtn.tabIndex = -1;
		backBtn.addEventListener("click", () => this.back());
		// 목록의 앞 · 뒤 노트로 — 따라 들어간 링크가 아니라 목록에서 연 노트일 때만(따라 들어간 길에서는 ←가 먼저다)
		if (this.host.step && this.stack.length === 0 && this.host.canStep?.() !== false) {
			const nav = header.createDiv({ cls: "a4p-hub-pv-step" });
			const stepBtn = (text: string, delta: number, title: string) => {
				const b = nav.createEl("button", { cls: "a4p-hub-pv-btn a4p-hub-pv-stepbtn", text });
				b.title = title;
				b.setAttribute("aria-label", title);
				b.tabIndex = -1;
				b.addEventListener("click", () => this.host.step?.(delta));
			};
			stepBtn("▲", -1, "목록의 앞 노트 (↑)");
			stepBtn("▼", 1, "목록의 다음 노트 (↓)");
		}
		const manage = !!this.host.canManage?.(p.file);
		const titleEl = (this.titleEl = header.createSpan({ cls: "a4p-hub-pv-title", text: p.file.basename }));
		titleEl.title = p.file.path;
		if (manage && this.host.renameNote) {
			// 제목을 두 번 누르면 이름 바꾸기 — 한 번 누르는 것은 글자를 긁을 때와 헷갈린다
			titleEl.addClass("is-renamable");
			titleEl.title = `${p.file.path}\n두 번 누르면 이름 바꾸기 (F2)`;
			titleEl.addEventListener("dblclick", () => this.host.renameNote?.(p.file));
		}
		const actions = header.createDiv({ cls: "a4p-hub-pv-actions" });
		this.zoomButtons(actions);
		if (manage) {
			const icon = (name: string, cls: string, title: string, onClick: () => void) => {
				const b = actions.createEl("button", { cls: `a4p-hub-pv-btn a4p-hub-pv-iconbtn ${cls}` });
				setIcon(b, name);
				b.title = title;
				b.setAttribute("aria-label", title);
				b.tabIndex = -1;
				b.addEventListener("click", onClick);
			};
			if (this.host.renameNote) icon("text-cursor-input", "a4p-hub-pv-rename", "노트 이름 바꾸기 (F2)", () => this.host.renameNote?.(p.file));
			if (this.host.trashNote) icon("trash-2", "a4p-hub-pv-trash", "이 노트를 휴지통으로 (Delete) — 영구 삭제 아님", () => this.host.trashNote?.(p.file));
			if (this.host.editBlocked) {
				const editBtn = actions.createEl("button", { cls: "a4p-hub-pv-btn a4p-hub-pv-editbtn", text: "고치기" });
				editBtn.title = "본문을 이 자리에서 고칩니다 (E) — 속성은 아래 칩에서";
				editBtn.tabIndex = -1;
				editBtn.addEventListener("click", () => void this.startEdit());
			}
		}
		const openBtn = actions.createEl("button", { cls: "a4p-hub-pv-btn mod-cta", text: "열기" });
		openBtn.title = "새 탭으로 열기 (Enter)";
		openBtn.addEventListener("click", () => this.host.openNote(p.file));
		const closeBtn = actions.createEl("button", { cls: "a4p-hub-pv-btn", text: "✕" });
		closeBtn.title = "미리보기 닫기";
		closeBtn.addEventListener("click", () => this.close());

		this.propsEl = previewEl.createDiv({ cls: "a4p-hub-pv-props" });
		this.host.renderProps?.(this.propsEl, p.file);
		const body = previewEl.createDiv({ cls: "a4p-hub-pv-body markdown-rendered" });
		this.host.onChange?.();

		let md: string;
		try {
			md = stripFrontmatter(await app.vault.cachedRead(p.file));
		} catch {
			if (token === this.renderToken) body.createDiv({ cls: "a4p-hub-empty", text: "노트를 읽지 못했습니다." });
			return;
		}
		if (token !== this.renderToken) return;
		if (this.renderChild) this.removeChild(this.renderChild);
		const child = (this.renderChild = this.addChild(new Component()));
		if (!md.trim()) body.createDiv({ cls: "a4p-hub-empty", text: "본문이 비어 있습니다." });
		else await MarkdownRenderer.render(app, md, body, p.file.path, child);
		if (token !== this.renderToken) return;
		// 본문에서 찾아 들어온 노트 — 찾는 낱말을 칠하고 처음 나오는 대목이 보이게 한다
		const first = markWords(body, this.host.marks?.() ?? []);
		if (scrollTo > 0) body.scrollTop = scrollTo * Math.max(0, body.scrollHeight - body.clientHeight);
		else if (first) body.scrollTop = Math.max(0, first.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - body.clientHeight / 3);

		// 미리보기 안의 링크 → 그 노트를 이어서 미리보기 (창을 떠나지 않음, ←로 복귀)
		body.addEventListener("click", (e) => {
			const link = (e.target as HTMLElement).closest("a.internal-link");
			if (!link) return;
			e.preventDefault();
			e.stopPropagation();
			const href = link.getAttribute("data-href") ?? link.getAttribute("href");
			if (!href) return;
			const target = app.metadataCache.getFirstLinkpathDest(href.split("#")[0], p.file.path);
			if (!target || target.extension !== "md") return;
			if ((e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey) {
				this.host.openNote(target);
				return;
			}
			this.stack.push(p);
			if (this.stack.length > STACK_MAX) this.stack.shift();
			void this.show({ file: target, rowKey: p.rowKey });
		});
	}


	// ── 본문 고치기 ────────────────────────────────────────

	get isEditing(): boolean {
		return this.edit !== null;
	}

	/** 글상자의 글이 고치기 시작할 때와 다른가 */
	get isDirty(): boolean {
		const ed = this.edit;
		return !!ed && !sameLines(ed.ta.value, ed.base);
	}

	/**
	 * 본문 고치기 시작 — 미리보기 자리가 마크다운 원문 글상자로 바뀐다.
	 * 머리말(속성)은 글상자에 넣지 않는다: 저장할 때 그 순간의 파일에서 머리를 다시 떼어 그대로 두고 본문만 바꾼다.
	 */
	async startEdit(): Promise<void> {
		const cur = this.current;
		if (!cur || this.edit) return;
		if (!this.host.canManage?.(cur.file)) {
			new Notice("PKM 폴더의 값 노트와 빼고 보는 폴더의 노트는 허브에서 고치지 않습니다.", 5000);
			return;
		}
		const why = this.host.editBlocked?.();
		if (why) {
			new Notice(why, 5000);
			return;
		}
		const token = this.renderToken;
		let text: string;
		try {
			// 화면에 보이던 글(캐시)이 아니라 파일에서 다시 읽는다 — 저장할 때 견줄 기준이 된다
			text = await this.host.app.vault.read(cur.file);
		} catch {
			new Notice("노트를 읽지 못했습니다.", 5000);
			return;
		}
		if (token !== this.renderToken || this.current !== cur || this.edit) return;
		const { previewEl } = this.host;
		const header = previewEl.querySelector<HTMLElement>(".a4p-hub-pv-head");
		const bodyEl = previewEl.querySelector<HTMLElement>(".a4p-hub-pv-body");
		if (!header || !bodyEl) return;
		const { body } = splitNote(text);
		const ratio = scrollRatio(bodyEl);

		previewEl.addClass("is-editing");
		const barEl = header.createDiv({ cls: "a4p-hub-pv-editactions" });
		const cancelBtn = barEl.createEl("button", { cls: "a4p-hub-pv-btn", text: "취소" });
		cancelBtn.title = "고친 것을 두고 미리보기로 (Esc)";
		const saveBtn = barEl.createEl("button", { cls: "a4p-hub-pv-btn mod-cta", text: "저장" });
		saveBtn.title = `저장하고 미리보기로 (${MOD}+S)`;

		const boxEl = previewEl.createDiv({ cls: "a4p-hub-pv-editbox" });
		const askEl = boxEl.createDiv({ cls: "a4p-hub-pv-ask" });
		askEl.hide();
		const ta = boxEl.createEl("textarea", { cls: "a4p-hub-pv-edit" });
		ta.spellcheck = false;
		ta.value = body;
		ta.setAttribute("aria-label", "노트 본문(마크다운 원문)");
		boxEl.createDiv({ cls: "a4p-hub-pv-edithint", text: `마크다운 원문입니다 · 속성은 위의 칩에서 고칩니다 · ${MOD}+S 저장 · Esc 취소` });

		const ed: EditState = { file: cur.file, base: body, eol: eolOf(body), ta, boxEl, barEl, askEl, saveBtn, saving: false };
		this.edit = ed;
		const sync = () => {
			const dirty = this.isDirty;
			saveBtn.disabled = !dirty;
			previewEl.toggleClass("is-dirty", dirty);
		};
		ta.addEventListener("input", sync);
		ta.addEventListener("keydown", (e) => {
			if (e.isComposing) return;
			if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.code === "KeyS" || e.key === "Enter")) {
				e.preventDefault();
				e.stopPropagation();
				void this.save();
				return;
			}
			// Tab은 들여쓰기 — 목록을 고칠 때 포커스가 글상자 밖으로 나가지 않게(나가려면 Esc)
			if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
				e.preventDefault();
				if (!document.execCommand("insertText", false, "\t")) ta.setRangeText("\t", ta.selectionStart, ta.selectionEnd, "end");
				sync();
			}
		});
		cancelBtn.addEventListener("click", () => this.leave(() => undefined));
		saveBtn.addEventListener("click", () => void this.save());
		sync();
		ta.focus({ preventScroll: true });
		ta.setSelectionRange(0, 0);
		ta.scrollTop = ratio * Math.max(0, ta.scrollHeight - ta.clientHeight);
		this.host.onChange?.();
	}

	/**
	 * 저장 — 파일의 머리(머리말 · 그 뒤 빈 줄)는 그대로 두고 본문만 바꾼다.
	 * 고치는 동안 본문이 다른 곳에서 바뀌었으면(동기화 · 다른 창) 덮어쓰지 않고 묻는다. 저장했으면 true.
	 */
	async save(force = false, then?: () => void): Promise<boolean> {
		const ed = this.edit;
		if (!ed || ed.saving) return false;
		const text = withEol(ed.ta.value, ed.eol);
		if (sameLines(text, ed.base)) {
			this.endEdit(false);
			then?.();
			return true;
		}
		const why = this.host.editBlocked?.();
		if (why) {
			new Notice(why, 5000);
			return false;
		}
		ed.saving = true;
		let conflict = false;
		try {
			const vault = this.host.app.vault;
			if (!force && splitNote(await vault.read(ed.file)).body !== ed.base) conflict = true;
			else {
				await vault.process(ed.file, (data) => {
					const cur = splitNote(data);
					if (!force && cur.body !== ed.base) {
						conflict = true;
						return data;
					}
					return joinNote(cur.head, text, ed.eol);
				});
			}
		} catch (e) {
			console.error("A4P WORD 허브: 본문을 저장하지 못했습니다", ed.file.path, e);
			new Notice("저장하지 못했습니다 — 고친 글은 그대로 두었습니다. 다시 저장해 보세요.", 6000);
			ed.saving = false;
			return false;
		}
		ed.saving = false;
		if (this.edit !== ed) return false;
		if (conflict) {
			this.ask("conflict", then);
			return false;
		}
		this.endEdit(true);
		new Notice("본문을 저장했습니다.", 2500);
		then?.();
		return true;
	}

	/**
	 * 고치던 글을 두고 떠나려 할 때 — 바뀐 것이 없으면 바로, 있으면 한 번 묻는다.
	 * 이미 묻고 있는데 또 떠나려 하면(Esc 한 번 더) 「계속 고치기」로 본다 — 두 번 눌러 글을 잃지 않게.
	 */
	private leave(then: () => void): void {
		const ed = this.edit;
		if (!ed) {
			then();
			return;
		}
		if (!this.isDirty) {
			this.endEdit(false);
			then();
			return;
		}
		if (ed.askEl.isShown()) {
			ed.askEl.hide();
			ed.ta.focus();
			return;
		}
		this.ask("leave", then);
	}

	/** 큰 창을 닫기 전에 — 저장하지 않은 글이 있으면 묻고 true(닫기를 잠시 멈춘다) */
	holdLeave(then: () => void): boolean {
		if (!this.edit || !this.isDirty) return false;
		if (!this.edit.askEl.isShown()) this.ask("leave", then);
		return true;
	}

	private ask(kind: "leave" | "conflict", then?: () => void): void {
		const ed = this.edit;
		if (!ed) return;
		const el = ed.askEl;
		el.empty();
		el.show();
		const btn = (text: string, cls: string, title: string, onClick: () => void): HTMLButtonElement => {
			const b = el.createEl("button", { cls: `a4p-hub-pv-btn ${cls}`, text });
			b.title = title;
			b.addEventListener("click", onClick);
			return b;
		};
		const keep = () => {
			el.hide();
			ed.ta.focus();
		};
		const drop = () => {
			this.endEdit(false);
			then?.();
		};
		if (kind === "leave") {
			el.createSpan({ cls: "a4p-hub-pv-ask-text", text: "저장하지 않은 글이 있습니다." });
			const save = btn("저장", "mod-cta", "저장하고 나갑니다", () => void this.save(false, then));
			btn("버리기", "mod-warning", "고친 글을 버리고 나갑니다", drop);
			btn("계속 고치기", "", "글상자로 돌아갑니다 (Esc)", keep);
			save.focus();
			return;
		}
		el.createSpan({ cls: "a4p-hub-pv-ask-text", text: "고치는 동안 이 노트의 본문이 다른 곳에서 바뀌었습니다 — 덮어쓰지 않았습니다." });
		const again = btn("계속 고치기", "", "글상자로 돌아갑니다 — 고친 글을 다른 곳에 복사해 둘 수 있습니다", keep);
		btn("바뀐 글 불러오기", "", "파일의 지금 본문을 글상자에 불러옵니다(여기서 고친 글은 버립니다)", () => void this.reloadEdit());
		btn("내 글로 덮어쓰기", "mod-warning", "다른 곳에서 바뀐 본문을 여기서 고친 글로 바꿉니다", () => void this.save(true, then));
		again.focus();
	}

	/** 파일의 지금 본문을 글상자에 다시 불러온다(여기서 고친 글은 버린다) */
	private async reloadEdit(): Promise<void> {
		const ed = this.edit;
		if (!ed) return;
		try {
			const { body } = splitNote(await this.host.app.vault.read(ed.file));
			if (this.edit !== ed) return;
			ed.base = body;
			ed.eol = eolOf(body);
			ed.ta.value = body;
			ed.ta.dispatchEvent(new Event("input"));
			ed.askEl.hide();
			ed.ta.focus();
		} catch {
			new Notice("노트를 읽지 못했습니다.", 5000);
		}
	}

	/** 고치기를 끝내고 미리보기로 — rerender면 본문을 파일에서 다시 읽어 그린다(읽던 자리는 비슷하게 맞춘다) */
	private endEdit(rerender: boolean): void {
		const ed = this.edit;
		if (!ed) return;
		this.edit = null;
		const ratio = scrollRatio(ed.ta);
		ed.boxEl.remove();
		ed.barEl.remove();
		this.host.previewEl.removeClass("is-editing", "is-dirty");
		if (rerender && this.current) void this.show(this.current, null, ratio);
		else this.host.onChange?.();
	}

	/**
	 * 미리보기를 열고 닫으며 창 모양을 바꾼다(넓으면 좌우 나눔, 좁으면 미리보기가 목록을 가림).
	 * 모양이 바뀌어도 기준 줄이 목록에서 같은 높이에 남도록 스크롤을 맞춘다.
	 */
	private setLayout(open: boolean, anchor: HTMLElement | null): void {
		const list = this.host.listEl;
		const shown = (el: HTMLElement | null): boolean => !!el && el.isConnected && el.getClientRects().length > 0;
		const offset = (el: HTMLElement) => el.getBoundingClientRect().top - list.getBoundingClientRect().top;
		const before = anchor && shown(anchor) ? offset(anchor) : null;
		const listWasHidden = !shown(list);
		if (open) this.scrollBefore = list.scrollTop;
		this.host.rootEl.toggleClass("is-previewing", open);
		if (anchor && before !== null && shown(anchor)) list.scrollTop += offset(anchor) - before;
		else if (!open && listWasHidden) list.scrollTop = this.scrollBefore;
	}

	private activeRow(): HTMLElement | null {
		const key = this.rowKey;
		if (!key) return null;
		return Array.from(this.host.listEl.querySelectorAll<HTMLElement>(this.host.rowSelector)).find((row) => row.dataset.path === key) ?? null;
	}
}
