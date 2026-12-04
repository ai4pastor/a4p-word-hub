import { AbstractInputSuggest, App, TFile } from "obsidian";

/** 노트(.md) 경로 입력란 자동완성 — folder-suggest.ts와 같은 방식(빈 칸을 눌러도 목록이 뜬다). */
export class FileSuggest extends AbstractInputSuggest<TFile> {
	constructor(
		app: App,
		private inputEl: HTMLInputElement,
		private onSelectFile?: (file: TFile) => void,
		/** 빈 칸일 때 먼저 보일 노트를 가린다(예: 템플릿 폴더의 노트) */
		private prefer?: (file: TFile) => boolean,
	) {
		super(app, inputEl);
		inputEl.addEventListener("focus", () => {
			inputEl.dispatchEvent(new Event("input"));
		});
	}

	getSuggestions(query: string): TFile[] {
		const q = query.trim().toLowerCase().normalize("NFC");
		const files = this.app.vault.getMarkdownFiles();
		const hit = q ? files.filter((f) => f.path.toLowerCase().normalize("NFC").includes(q)) : files.slice();
		const rank = (f: TFile) => (this.prefer?.(f) ? 0 : 1);
		hit.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
		return hit.slice(0, 100);
	}

	renderSuggestion(file: TFile, el: HTMLElement): void {
		el.setText(file.path);
	}

	selectSuggestion(file: TFile): void {
		this.inputEl.value = file.path;
		this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		this.close();
		this.onSelectFile?.(file);
	}
}
