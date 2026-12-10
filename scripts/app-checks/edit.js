// 미리보기 자리에서 본문 고치기 — 글상자 · 머리말은 그대로 · 저장 · 떠날 때 묻기 · 그새 바뀐 글 · 값 노트는 안 됨
// ※ 고친 노트는 끝에 원래 글로 되돌린다. 중간에 멈췄으면 scripts/seed-test-notes.mjs로 다시 심는다.
(async () => {
	const { plugin, check, note, waitFor, sleep } = H;
	const names = ["본문 시험 가", "본문 시험 나", "본문 시험 머리말 없음"];
	if (!(await H.ready(names))) return H.done();
	const A = note("본문 시험 가");
	const B = note("본문 시험 나");
	const N = note("본문 시험 머리말 없음");
	const original = {};
	for (const p of [A, B, N]) original[p] = await H.read(p);
	const savedFilter = JSON.stringify(plugin.session.filter);
	const head = original[A].slice(0, original[A].indexOf("# 첫 제목"));
	const body = original[A].slice(head.length);

	const ui = await H.openHub();
	const hub = Array.from(plugin.modals)[0];
	const modal = document.querySelector(".a4p-hub-modal");
	const pv = () => modal.querySelector(".a4p-hub-preview");
	const ta = () => modal.querySelector("textarea.a4p-hub-pv-edit");
	const ask = () => {
		const el = modal.querySelector(".a4p-hub-pv-ask");
		return el && el.style.display !== "none" ? el : null;
	};
	const askBtn = (text) => Array.from(ask()?.querySelectorAll("button") ?? []).find((b) => b.textContent === text);
	const rowOf = (path) => Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === path);
	const type = async (text) => {
		ta().value = text;
		ta().dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(40);
	};
	const pressSave = () => ta().dispatchEvent(new KeyboardEvent("keydown", { key: "s", code: "KeyS", metaKey: true, bubbles: true, cancelable: true }));
	const openRow = async (path) => {
		rowOf(path).querySelector(".a4p-hub-title").click();
		await waitFor(() => ui.preview.file?.path === path && modal.querySelector(".a4p-hub-pv-body"), 3000);
		await sleep(250);
	};
	const startEdit = async () => {
		modal.querySelector(".a4p-hub-pv-editbtn").click();
		return waitFor(() => ta(), 3000);
	};
	try {
		ui.clearChecks();
		ui.inputEl.value = "본문 시험";
		ui.mutate((f) => {
			for (const k of Object.keys(f.axes)) f.axes[k].include = [], (f.axes[k].exclude = []);
			f.tags = [];
			f.issue = null;
			f.scope = { label: "확인용", folders: [H.DIR], files: [] };
			f.text = "본문 시험";
		});
		await waitFor(() => ui.sorted.length === 3 && rowOf(A) && rowOf(B) && rowOf(N), 5000);
		if (!check("시험 노트 셋이 목록에 보인다", ui.sorted.length === 3, ui.sorted.map((r) => r.path))) return H.done();

		// ── 고치기 시작 ──
		await openRow(A);
		const editBtn = modal.querySelector(".a4p-hub-pv-editbtn");
		check("미리보기 머리줄에 「고치기」가 있다(이름 바꾸기 · 휴지통과 함께)", editBtn?.textContent === "고치기" && modal.querySelector(".a4p-hub-pv-rename svg") && modal.querySelector(".a4p-hub-pv-trash svg"));
		if (!check("「고치기」를 누르면 글상자가 뜬다", await startEdit())) return H.done();
		check("글상자에는 본문만 — 머리말도, 그 뒤 빈 줄도 없다", ta().value === body && ta().value.startsWith("# 첫 제목"), JSON.stringify(ta().value.slice(0, 40)));
		check("미리보기 본문과 보통 단추는 숨고, 취소 · 저장이 선다", getComputedStyle(modal.querySelector(".a4p-hub-pv-body")).display === "none" && getComputedStyle(modal.querySelector(".a4p-hub-pv-actions")).display === "none" && Array.from(modal.querySelectorAll(".a4p-hub-pv-editactions button")).map((b) => b.textContent).join("|") === "취소|저장");
		check("속성 칩은 그대로 위에 남는다", getComputedStyle(modal.querySelector(".a4p-hub-pv-props")).display !== "none" && modal.querySelectorAll(".a4p-hub-pv-props .a4p-hub-chip").length > 0);
		check("바꾼 것이 없으면 「저장」은 꺼져 있다", modal.querySelector(".a4p-hub-pv-editactions .mod-cta").disabled && ui.preview.isEditing && !ui.preview.isDirty);
		check("포커스는 글상자에", document.activeElement === ta());

		// ── 떠날 때 묻기 ──
		const mine = body.replace("첫 문단입니다.", "첫 문단을 고쳤습니다.") + "\n덧붙인 줄\n";
		await type(mine);
		check("글을 바꾸면 「저장」이 켜지고 고치는 중으로 표시된다", !modal.querySelector(".a4p-hub-pv-editactions .mod-cta").disabled && pv().classList.contains("is-dirty") && ui.preview.isDirty);
		check("Esc — 닫지 않고 묻는다", ui.handleEscape() === true && !!ask() && ask().textContent.includes("저장하지 않은 글"), ask()?.textContent);
		check("묻는 줄: 저장 · 버리기 · 계속 고치기", Array.from(ask().querySelectorAll("button")).map((b) => b.textContent).join("|") === "저장|버리기|계속 고치기");
		ui.handleEscape();
		await sleep(60);
		check("Esc를 한 번 더 누르면 「계속 고치기」 — 글을 잃지 않는다", !ask() && ui.preview.isEditing && ta().value === mine && document.activeElement === ta());
		rowOf(B).querySelector(".a4p-hub-title").click();
		await sleep(250);
		check("다른 줄을 눌러도 묻기만 하고 넘어가지 않는다", !!ask() && ui.preview.file?.path === A && ui.preview.isEditing);
		askBtn("계속 고치기").click();
		await sleep(60);
		ui.trashPaths([A]);
		await sleep(400);
		check("고치는 중인 노트는 휴지통으로 옮기지 않는다", !!H.file(A) && ui.preview.isEditing && !document.querySelector(".modal.a4p-hub-trash"));
		hub.close();
		await sleep(250);
		check("창을 닫으려 해도 먼저 묻는다(닫히지 않는다)", plugin.modals.size === 1 && !!document.querySelector(".a4p-hub-modal") && !!ask());
		askBtn("계속 고치기").click();
		await sleep(60);
		check("아직 파일은 그대로", (await H.read(A)) === original[A]);

		// ── 저장: 머리말은 글자까지 그대로, 본문만 바뀐다 ──
		pressSave();
		await waitFor(async () => !ui.preview.isEditing && (await H.read(A)) !== original[A], 5000);
		check("⌘S — 머리말은 글자까지 그대로, 본문만 바뀐다", (await H.read(A)) === head + mine, JSON.stringify((await H.read(A)).slice(0, 120)));
		await waitFor(() => modal.querySelector(".a4p-hub-pv-body")?.textContent.includes("첫 문단을 고쳤습니다."), 4000);
		check("저장하면 미리보기로 돌아와 고친 글이 보인다", !ta() && !pv().classList.contains("is-editing") && modal.querySelector(".a4p-hub-pv-body")?.textContent.includes("덧붙인 줄"));
		check("저장했다고 알린다", Array.from(document.querySelectorAll(".notice")).some((n) => n.textContent.includes("본문을 저장했습니다")));
		await sleep(500);
		check("색인의 값은 그대로(속성을 건드리지 않았다)", (plugin.store.index.get(A)?.values.W ?? []).length === 1 && (plugin.store.index.get(A)?.tags ?? []).includes("본문시험"));

		// ── 바꾼 것 없이 저장 → 쓰지 않는다 ──
		const mtime = H.file(A).stat.mtime;
		await startEdit();
		pressSave();
		await waitFor(() => !ui.preview.isEditing, 3000);
		await sleep(300);
		check("바꾼 것이 없으면 파일을 쓰지 않는다", H.file(A).stat.mtime === mtime && (await H.read(A)) === head + mine);

		// ── 고치는 동안 속성이 바뀌어도 지킨다 ──
		await startEdit();
		await type(body);
		await app.fileManager.processFrontMatter(H.file(A), (fm) => {
			fm.tags = [...(fm.tags ?? []), "그새더한태그"];
		});
		await sleep(600);
		pressSave();
		await waitFor(() => !ui.preview.isEditing, 5000);
		const afterProp = await H.read(A);
		check("고치는 동안 바뀐 속성은 그대로 두고 본문만 바꾼다", afterProp.includes("그새더한태그") && afterProp.endsWith(body) && !afterProp.includes("덧붙인 줄"), JSON.stringify(afterProp));

		// ── 그새 본문이 다른 곳에서 바뀌었으면 덮어쓰지 않는다 ──
		await startEdit();
		await type(body + "\n내가 고친 줄\n");
		const outside = afterProp + "\n밖에서 덧붙인 줄\n";
		await app.vault.modify(H.file(A), outside);
		await sleep(400);
		pressSave();
		await waitFor(() => ask(), 4000);
		check("그새 본문이 바뀌었으면 덮어쓰지 않고 묻는다", ask()?.textContent.includes("다른 곳에서 바뀌었습니다") && (await H.read(A)) === outside && ui.preview.isEditing, ask()?.textContent);
		check("묻는 줄: 계속 고치기 · 바뀐 글 불러오기 · 내 글로 덮어쓰기", ["계속 고치기", "바뀐 글 불러오기", "내 글로 덮어쓰기"].every((t) => askBtn(t)));
		askBtn("바뀐 글 불러오기").click();
		await waitFor(() => !ask() && ta()?.value.includes("밖에서 덧붙인 줄"), 3000);
		check("「바뀐 글 불러오기」 — 파일의 지금 본문이 글상자에 온다", ta().value === body + "\n밖에서 덧붙인 줄\n" && !ui.preview.isDirty, JSON.stringify(ta().value.slice(-40)));
		await type(body + "\n내가 다시 고친 줄\n");
		await app.vault.modify(H.file(A), outside + "한 번 더\n");
		await sleep(400);
		pressSave();
		await waitFor(() => ask(), 4000);
		askBtn("내 글로 덮어쓰기").click();
		await waitFor(() => !ui.preview.isEditing, 5000);
		const forced = await H.read(A);
		check("「내 글로 덮어쓰기」 — 본문은 내 글로, 머리말은 그대로", forced.endsWith(body + "\n내가 다시 고친 줄\n") && forced.includes("그새더한태그") && !forced.includes("한 번 더"), JSON.stringify(forced.slice(-80)));

		// ── 취소 → 버리기 ──
		await startEdit();
		await type("다 지우고 새로 쓴 글");
		Array.from(modal.querySelectorAll(".a4p-hub-pv-editactions button")).find((b) => b.textContent === "취소").click();
		await sleep(80);
		check("고친 채로 「취소」를 누르면 묻는다", !!ask());
		askBtn("버리기").click();
		await sleep(200);
		check("「버리기」 — 파일은 그대로, 미리보기로 돌아온다", !ui.preview.isEditing && (await H.read(A)) === forced && getComputedStyle(modal.querySelector(".a4p-hub-pv-body")).display !== "none");

		// ── E 키 · 머리말 없는 노트 ──
		await openRow(N);
		ui.listEl.focus();
		ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true, cancelable: true }));
		await waitFor(() => ta(), 3000);
		check("E를 누르면 고치기가 시작된다(머리말이 없으면 글 전체가 본문)", ta()?.value === original[N], JSON.stringify(ta()?.value));
		ui.inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: "e", code: "KeyE", bubbles: true, cancelable: true }));
		await type("머리말 없이 새로 쓴 글\n");
		pressSave();
		await waitFor(() => !ui.preview.isEditing, 5000);
		check("머리말 없는 노트도 글자 그대로 저장된다", (await H.read(N)) === "머리말 없이 새로 쓴 글\n");

		// ── 고치는 중이 아니면 Esc는 예전처럼 미리보기를 닫는다 ──
		await startEdit();
		ui.handleEscape();
		await sleep(100);
		check("바꾼 것 없이 Esc — 묻지 않고 미리보기로(한 단계)", !ui.preview.isEditing && ui.preview.isOpen && !ask());
		ui.handleEscape();
		await sleep(100);
		check("한 번 더 누르면 미리보기가 닫힌다", !ui.preview.isOpen);

		// ── 값 노트는 고치지 않는다 ──
		const valueNote = plugin.store.taxonomy.entries.R[0]?.path;
		if (valueNote && H.file(valueNote)) {
			ui.preview.open(H.file(valueNote));
			await waitFor(() => ui.preview.file?.path === valueNote && modal.querySelector(".a4p-hub-pv-body"), 3000);
			check("값 노트의 미리보기에는 「고치기」가 없다", !modal.querySelector(".a4p-hub-pv-editbtn"));
			await ui.preview.startEdit();
			await sleep(200);
			check("값 노트는 고치기를 시작하지 않는다", !ui.preview.isEditing && !ta());
			ui.preview.close();
		}
	} finally {
		for (let i = 0; i < 3 && ask(); i++) (askBtn("버리기") ?? askBtn("계속 고치기"))?.click();
		if (ui.preview.isEditing) {
			ta().value = "";
			ui.preview.endEdit(false);
		}
		await H.closeModals();
		for (const p of [A, B, N]) if (H.file(p) && (await H.read(p)) !== original[p]) await app.vault.modify(H.file(p), original[p]);
		document.querySelectorAll(".notice").forEach((n) => n.textContent.includes("본문을 저장했습니다") && n.remove());
		ui.clearChecks();
		ui.inputEl.value = "";
		Object.assign(plugin.session.filter, JSON.parse(savedFilter));
		H.closeHub();
	}
	await sleep(500);
	check("끝난 뒤 시험 노트가 원래 글로 돌아와 있다", (await H.read(A)) === original[A] && (await H.read(N)) === original[N]);
	return H.done();
})()
