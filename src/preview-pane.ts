import { App, Component, MarkdownRenderer, setIcon, TFile } from "obsidian";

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

export class PreviewPane extends Component {
	private current: Shown | null = null;
	private stack: Shown[] = [];
	private renderChild: Component | null = null;
	/** 렌더 세대 — 렌더 중 다른 미리보기가 시작되면(연타 · 뒤로) 앞의 렌더는 버린다 */
	private renderToken = 0;
	private scrollBefore = 0;
	private propsEl: HTMLElement | null = null;
	private titleEl: HTMLElement | null = null;

	constructor(private host: PreviewHost) {
		super();
	}

	onunload(): void {
		this.renderToken++;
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
		this.stack = [];
		void this.show({ file, rowKey: file.path }, anchor);
	}

	/** 한 단계 뒤로 — 따라간 링크가 있으면 그 전 노트로, 없으면 닫는다 */
	back(): void {
		const prev = this.stack.pop();
		if (prev) void this.show(prev);
		else this.close();
	}

	close(): void {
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

	private async show(p: Shown, anchor: HTMLElement | null = null): Promise<void> {
		const { app, previewEl } = this.host;
		const token = ++this.renderToken;
		const wasOpen = this.current !== null;
		this.current = p;
		previewEl.empty();
		if (!wasOpen) this.setLayout(true, anchor);
		this.syncActive();

		const header = previewEl.createDiv({ cls: "a4p-hub-pv-head" });
		const backBtn = header.createEl("button", { cls: "a4p-hub-pv-btn", text: "←" });
		backBtn.title = this.stack.length > 0 ? "이전 미리보기로 (Esc)" : "미리보기 닫기 (Esc)";
		backBtn.tabIndex = -1;
		backBtn.addEventListener("click", () => this.back());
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
			if (this.host.renameNote) icon("pencil", "a4p-hub-pv-rename", "노트 이름 바꾸기 (F2)", () => this.host.renameNote?.(p.file));
			if (this.host.trashNote) icon("trash-2", "a4p-hub-pv-trash", "이 노트를 휴지통으로 (Delete) — 영구 삭제 아님", () => this.host.trashNote?.(p.file));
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
