#!/usr/bin/env node
// 앱 안 확인에 쓰는 시험 노트를 시험용 볼트에 심는다(이미 있으면 처음 모양으로 다시 쓴다).
//
//   A4P_HUB_VAULT=<볼트 폴더 경로> node scripts/seed-test-notes.mjs [--pkm]
//
// - 시험 노트: <볼트>/A4P WORD 허브 시험/확인용/  (이 폴더 안의 파일만 쓴다)
// - 시험용 분류 템플릿(AI를 부르지 않음): <볼트>/<A4P_HUB_TEMPLATE_DIR 기본 templater>/A4P 허브 시험용 분류 템플릿.md
//   Templater의 템플릿 폴더 안에 둬야 한다 — 밖에 두면 Templater의 「새 파일에 템플릿 실행」이 이 파일을 스스로 실행해 비운다.
// - --pkm: 시험에 쓰는 값 노트 8개를 <볼트>/A4P WORD 허브 시험/확인용 PKM/ 에 만든다(없을 때만).
//   플러그인 설정의 PKM 폴더를 이미 쓰고 있다면 필요 없다 — 그 폴더에 아래 값들이 있으면 된다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const vault = process.env.A4P_HUB_VAULT;
if (!vault || !existsSync(join(vault, ".obsidian"))) {
	console.error("A4P_HUB_VAULT에 시험용 볼트 폴더(.obsidian이 있는 곳)를 넣어 주세요.");
	process.exit(2);
}
const base = join(vault, "A4P WORD 허브 시험");
const dir = join(base, "확인용");
const L = (v) => `"[[${v}]]"`;
const W201 = "📩 201 청소년부 설교";
const W203 = "📩 203 대예배 설교";
const fm = `---\nworld: ${L(W201)}\nroute: ${L("📝입력")}\n---\n\n`;

const notes = {
	"분류 A 값 없음.md": "머리말이 없는 노트입니다. 분류 템플릿을 돌리면 네 축과 태그가 제안으로 나와야 합니다.\n\n본문 둘째 줄 — 이 줄은 적용 뒤에도 그대로여야 합니다.\n",
	"분류 B 값 있음.md": `---\ncreated: 2026-11-30\nworld: ${L(W203)}\noutcome:\nroute: ${L("📝완료")}\ndoctrine:\n  - ${L("🔖은혜")}\n  - ${L("🔖십자가")}\nauthor:\ntags:\n  - 옛태그\n---\n\n이미 분류된 노트입니다. Route는 완료 그대로 남아야 합니다.\n`,
	"분류 C 짧음.md": "짧다.\n",
	"휴지통 가.md": `${fm}휴지통으로 옮겨 볼 시험 노트입니다(가).\n`,
	"휴지통 나.md": `${fm}휴지통으로 옮겨 볼 시험 노트입니다(나). [[휴지통 가]]를 링크합니다.\n`,
	"휴지통 다.md": `${fm}휴지통으로 옮겨 볼 시험 노트입니다(다).\n`,
	"휴지통 남는 노트.md": `${fm}이 노트는 남습니다. [[휴지통 가]]와 [[휴지통 다]]를 링크합니다.\n`,
	"이름 시험 가.md": `${fm}허브에서 이름을 바꿔 볼 시험 노트입니다.\n`,
	"이름 시험 링크.md": `${fm}[[이름 시험 가]]를 링크합니다 — 이름을 바꾸면 이 링크도 따라 바뀌어야 합니다.\n`,
	"본문 시험 가.md": `---\nworld: ${L(W201)}\nroute: ${L("📝입력")}\ntags:\n  - 본문시험\n---\n\n# 첫 제목\n\n첫 문단입니다.\n\n- 하나\n- 둘\n`,
	"본문 시험 나.md": `${fm}본문 고치기 시험에서 옆 줄로 쓰는 노트입니다.\n`,
	"본문 시험 머리말 없음.md": "머리말 없이 시작하는 노트입니다.\n둘째 줄.\n",
	// 본문에서 찾기 — 볼트의 다른 노트에 없을 낱말(물푸레쪽지)을 본문에만 적어 둔다. 「나」는 구절이 줄바꿈으로 갈려 있다
	"찾기 시험 가.md": `${fm}앞부분은 다른 이야기입니다. 그러다가 물푸레쪽지 하나를 책갈피에서 찾았다는 대목이 나옵니다. 뒤에도 글이 이어집니다.\n`,
	"찾기 시험 나.md": `${fm}이 노트에도 물푸레쪽지가 있고, 둘째 낱말 은행나무편지도 있습니다.\n\n구절은 줄이 갈려 있습니다: 오래된\n은행나무편지 묶음.\n`,
	"찾기 시험 값 없음.md": "머리말이 없는 일반 노트입니다. 여기에도 물푸레쪽지가 적혀 있습니다.\n",
	// 이어진 노트 — 「나」 · 「다」가 「가」를 링크하고, 「나」는 주제와 (다른 노트에 없을) 태그가 겹친다
	"이어짐 가.md": `---\nworld: ${L(W201)}\nroute: ${L("📝입력")}\ndoctrine:\n  - ${L("🔖십자가")}\n  - ${L("🔖은혜")}\ntags:\n  - 이어짐확인용\n---\n\n이어진 노트 확인의 가운데 노트입니다.\n`,
	"이어짐 나.md": `---\nworld: ${L(W201)}\nroute: ${L("📝입력")}\ndoctrine:\n  - ${L("🔖십자가")}\ntags:\n  - 이어짐확인용\n---\n\n[[이어짐 가]]를 링크하고, 주제와 태그가 겹칩니다.\n`,
	"이어짐 다.md": `${fm}[[이어짐 가]]를 링크만 합니다(값은 겹치지 않습니다).\n`,
};

const template = `<%_*
// A4P 허브 시험용 — AI를 부르지 않고 정해진 값을 적는다. 진짜 분류 템플릿과 같은 방식(대상 노트의 속성을 processFrontMatter로 쓴다).
const file = tp.config.target_file;
new Notice("🤖 (시험) 분류를 시작합니다...", 3000);
const content = tp.file.content;
if (!content || content.trim().length < 20) { new Notice("⚠️ 내용이 부족합니다 (20자 미만). 본문을 먼저 작성해주세요.", 5000); return; }
await new Promise((r) => setTimeout(r, 200));
await tp.app.fileManager.processFrontMatter(file, (fm) => {
	fm.world = ["[[${W201}]]"];
	fm.outcome = ["[[🏷️ 설교]]"];
	fm.route = ["[[📝입력]]"];
	fm.doctrine = ["[[🔖십자가]]", "[[🔖부활]]", "[[🔖없는시험값]]"];
	fm.tags = ["시험태그", "분류시험"];
});
new Notice("✅ (시험) WORD 분류 완료", 6000);
_%>
`;

function put(path, text) {
	const had = existsSync(path);
	if (had && readFileSync(path, "utf8") === text) return "그대로";
	writeFileSync(path, text);
	return had ? "다시 씀" : "만듦";
}

mkdirSync(dir, { recursive: true });
for (const [name, text] of Object.entries(notes)) console.log(`${put(join(dir, name), text)}: 확인용/${name}`);

const tdir = join(vault, process.env.A4P_HUB_TEMPLATE_DIR || "templater");
if (!existsSync(tdir)) {
	console.error(`템플릿 폴더가 없습니다: ${tdir} — A4P_HUB_TEMPLATE_DIR에 Templater의 템플릿 폴더(볼트 기준)를 넣어 주세요.`);
	process.exit(2);
}
console.log(`${put(join(tdir, "A4P 허브 시험용 분류 템플릿.md"), template)}: 시험용 분류 템플릿`);

if (process.argv.includes("--pkm")) {
	const pkm = join(base, "확인용 PKM");
	mkdirSync(pkm, { recursive: true });
	for (const name of [W201, W203, "🏷️ 설교", "📝입력", "📝완료", "🔖십자가", "🔖부활", "🔖은혜"]) {
		const p = join(pkm, `${name}.md`);
		if (!existsSync(p)) writeFileSync(p, "");
	}
	console.log("값 노트 8개: A4P WORD 허브 시험/확인용 PKM (플러그인 설정의 PKM 폴더로 고르면 됩니다)");
}
