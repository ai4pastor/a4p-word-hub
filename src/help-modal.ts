import { App, Modal, Platform } from "obsidian";

/**
 * 도움말 — 키 · 마우스 · 손가락으로 할 수 있는 일을 한 장에 모은다.
 * 허브의 많은 동작이 말풍선(마우스를 올려야 보임)과 우클릭 뒤에 있어, 처음 쓰는 사람과 터치 화면에서는 있는 줄도 모른다.
 */

export interface HelpContext {
	/** D축의 이름(볼트마다 Doctrine / Discipline …) */
	dName: string;
	/** 단계 값의 이름들(1부터 숫자 키에 맞는다) */
	routes: string[];
	/** 값 만들기 · 이름 바꾸기가 잠겨 있는가 */
	locked: boolean;
}

interface HelpRow {
	/** 누르는 것 — 글쇠 · 마우스 동작. 여러 개면 「또는」 */
	keys: string[];
	text: string;
	/** 터치 화면에서 같은 일을 하는 길(없으면 줄을 그대로 보인다) */
	touch?: string;
}

interface HelpSection {
	title: string;
	rows: HelpRow[];
}

const K = Platform.isMacOS ? { mod: "⌘", alt: "⌥", shift: "⇧", del: "Delete(⌦) · ⌘⌫" } : { mod: "Ctrl", alt: "Alt", shift: "Shift", del: "Delete" };

export function helpSections(ctx: HelpContext): HelpSection[] {
	const routes = ctx.routes.slice(0, 9);
	return [
		{
			title: "찾기",
			rows: [
				{ keys: ["낱말 + Enter", "낱말 + Tab"], text: "제목 낱말로 걸기 — 또 치고 누르면 두 낱말이 모두 제목에 든 노트로 좁혀집니다(WORD 값이 없는 노트도 찾습니다)" },
				{ keys: [`낱말 + ${K.shift} Enter`, "b:낱말"], text: "본문에서 찾기 — 노트의 글 안에 그 낱말(구절)이 든 노트만. 찾기 칸 옆의 「제목」 단추를 눌러 「본문」으로 바꿔 두어도 됩니다", touch: "찾기 칸 옆 「제목 / 본문」 단추" },
				{ keys: ["↓ Enter"], text: "값 · 태그 이름의 일부를 치면 아래에 뜹니다 — 골라서 조건에 걸기", touch: "뜬 줄을 누르기" },
				{ keys: ["w:201 d:십자가 #태그"], text: "축 글자(w · o · r · d)와 #으로 값 · 태그를 바로 걸기 · 앞에 -를 붙이면 빼고 보기" },
				{ keys: ["빈 칸에서 ⌫"], text: "마지막으로 건 낱말 빼기" },
				{ keys: ["/"], text: "목록에서 찾기 칸으로" },
			],
		},
		{
			title: "값으로 좁히기(왼쪽)",
			rows: [
				{ keys: ["누르기"], text: "그 값을 가진 노트만 · 다시 누르면 풀기" },
				{ keys: [`${K.alt} + 누르기`], text: "그 값을 가진 노트는 빼고 보기", touch: "값 줄의 ⋯ → 빼고 보기" },
				{ keys: ["우클릭", "⋯"], text: ctx.locked ? "그 값으로 할 수 있는 일(빼고 보기 · 값 노트 보기)" : "그 값으로 할 수 있는 일(빼고 보기 · 이름 바꾸기 · 합치기 · 값 노트 보기)", touch: "값 줄의 ⋯" },
				{ keys: ["묶음 줄 두 번 누르기", "▸"], text: "영역 · 묶음을 펼치기 / 접기(한 번 누르면 그 묶음 전체)", touch: "▸ 누르기" },
				{ keys: ["모두 / 또는"], text: "한 축에서 여러 값을 골랐을 때 — 모두 가진 노트인지, 하나라도 가진 노트인지" },
				{ keys: [`${K.mod} + [`, `${K.mod} + ]`], text: "조건 뒤로 / 앞으로(잘못 눌렀을 때 한 걸음씩)", touch: "위쪽의 ← →" },
				{ keys: [`${K.alt} + 1 ~ 9`], text: "그 차례의 즐겨찾기 부르기", touch: "즐겨찾기 줄의 별 칩" },
			],
		},
		{
			title: "목록",
			rows: [
				{ keys: ["↑ ↓"], text: "줄 옮기기 — 미리보기가 따라옵니다", touch: "미리보기 머리줄의 ▲ ▼" },
				{ keys: ["Enter", `${K.mod} + 누르기`, "두 번 누르기"], text: "노트를 새 탭으로 열기", touch: "미리보기의 「열기」" },
				{ keys: ["스페이스", "네모 칸"], text: "줄 고르기 — 여러 노트를 한 번에 고칠 때" },
				{ keys: [`${K.shift} + 누르기`, "네모 칸 끌기"], text: "사이의 줄을 모두 고르기", touch: "줄을 길게 눌러 「여기까지 고르기」" },
				{ keys: [`${K.mod} + A`], text: "결과를 모두 고르기", touch: "목록 위의 「모두 고르기」" },
				{ keys: ["칸 이름 누르기"], text: "그 칸으로 줄 세우기 · 한 번 더 누르면 거꾸로" },
				{ keys: ["줄을 왼쪽 값으로 끌기"], text: "그 값 붙이기(고른 줄이 있으면 모두)", touch: "고른 줄 막대의 「값 더하기」" },
			],
		},
		{
			title: "분류 — 키 하나로",
			rows: [
				{ keys: ["W", "O", "R", "D", "T"], text: `가리키는 줄(고른 줄이 있으면 모두)에 World · Outcome · 단계 · ${ctx.dName} · 태그 붙이기 — 붙이면 바로 다음 줄로`, touch: "미리보기 속성 칸의 「+」" },
				...(routes.length > 0 ? [{ keys: [`1 ~ ${routes.length}`], text: `단계를 바로 정하기 — ${routes.map((r, i) => `${i + 1} ${r}`).join(" · ")}`, touch: "미리보기의 단계 칩" }] : []),
				{ keys: ["되돌리기 ↶"], text: "방금 고친 속성을 원래대로(여러 노트를 한 번에 고친 것도 한 번에)" },
			],
		},
		{
			title: "노트 관리",
			rows: [
				{ keys: ["E"], text: `미리보기 자리에서 본문 고치기 · ${K.mod}+S 저장 · Esc 취소`, touch: "미리보기의 「고치기」" },
				{ keys: ["「이어진 노트」 줄"], text: "미리보기 속성 칸 아래 — 이 노트를 링크한 노트 · 주제나 태그가 겹치는 노트. 누르면 이어서 미리보기(← 로 돌아옵니다)" },
				{ keys: ["F2", "제목 두 번 누르기"], text: "노트 이름 바꾸기(링크는 옵시디언이 따라 고칩니다)", touch: "미리보기 머리줄의 이름 바꾸기 단추" },
				{ keys: [K.del], text: "휴지통으로(영구 삭제 아님) — 위쪽의 「되살리기」로 되돌립니다", touch: "미리보기의 휴지통 단추 · 고른 줄 막대" },
				{ keys: ["Esc"], text: "한 단계씩 뒤로 — 미리보기에서 따라간 링크 → 미리보기 닫기 → 고른 줄 풀기 → 찾는 글자 지우기 → 창 닫기" },
				{ keys: ["?"], text: "이 도움말" },
			],
		},
	];
}

export class HelpModal extends Modal {
	constructor(
		app: App,
		private ctx: HelpContext,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("a4p-hub-help");
		this.titleEl.setText("WORD 허브 — 이렇게 씁니다");
		const touch = Platform.isMobile;
		contentEl.createEl("p", {
			cls: "a4p-hub-help-lead",
			text: touch
				? "값을 눌러 노트를 좁히고, 줄을 눌러 내용을 보고, 그 자리에서 값을 고칩니다. 길게 누르면 그 줄로 할 수 있는 일이 뜹니다."
				: "값을 눌러 노트를 좁히고, 줄을 눌러 내용을 보고, 그 자리에서 값을 고칩니다. 아래는 손이 빨라지는 길입니다.",
		});
		const grid = contentEl.createDiv({ cls: "a4p-hub-help-grid" });
		for (const sec of helpSections(this.ctx)) {
			const box = grid.createDiv({ cls: "a4p-hub-help-sec" });
			box.createDiv({ cls: "a4p-hub-help-title", text: sec.title });
			for (const row of sec.rows) {
				const line = box.createDiv({ cls: "a4p-hub-help-row" });
				const keys = line.createDiv({ cls: "a4p-hub-help-keys" });
				if (touch && row.touch) keys.createSpan({ cls: "a4p-hub-help-touch", text: row.touch });
				else row.keys.forEach((k, i) => {
					if (i > 0) keys.createSpan({ cls: "a4p-hub-help-or", text: "·" });
					keys.createEl("kbd", { text: k });
				});
				const text = line.createDiv({ cls: "a4p-hub-help-text", text: row.text });
				if (!touch && row.touch) text.createDiv({ cls: "a4p-hub-help-alt", text: `터치 화면: ${row.touch}` });
			}
		}
		const foot = contentEl.createDiv({ cls: "a4p-hub-bulk-foot" });
		const close = foot.createEl("button", { cls: "mod-cta", text: "닫기" });
		close.addEventListener("click", () => this.close());
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
