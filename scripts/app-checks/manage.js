// 허브에서 노트 관리 — 줄 끝 휴지통 · Delete로 치우고 다음 줄로 · 위쪽 「되살리기」 · 줄 우클릭 · 이름 바꾸기(F2 · 미리보기)
// ※ 옮긴 노트는 되살리고, 바꾼 이름은 되돌리고 끝난다. 중간에 멈췄으면 scripts/seed-test-notes.mjs로 다시 심는다.
(async () => {
	const { plugin, check, note, waitFor, sleep } = H;
	const names = ["휴지통 가", "휴지통 나", "휴지통 다", "휴지통 남는 노트", "이름 시험 가", "이름 시험 링크"];
	if (!(await H.ready(names))) return H.done();
	const actions = plugin.actions;
	const savedQuick = plugin.settings.quickTrash;
	const savedFilter = JSON.stringify(plugin.session.filter);
	const renameFrom = note("이름 시험 가");
	const renameTo = note("이름 시험 가 (바꿈)");
	const linker = note("이름 시험 링크");
	const closeMenu = async () => {
		if (!document.querySelector(".menu")) return;
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 2, clientY: 2 }));
		await sleep(120);
		document.querySelector(".menu")?.remove();
	};
	plugin.settings.quickTrash = true;
	actions.trashLog.clear();
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const key = (k, opts = {}) => ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
	const show = async (text) => {
		ui.clearChecks();
		ui.inputEl.value = text;
		ui.mutate((f) => {
			for (const k of Object.keys(f.axes)) f.axes[k].include = [], (f.axes[k].exclude = []);
			f.tags = [];
			f.issue = null;
			// 시험 노트 폴더만 본다 — 볼트의 다른 노트가 이름으로 섞여 들지 않게
			f.scope = { label: "확인용", folders: [H.DIR], files: [] };
			f.text = text;
		});
		await waitFor(() => ui.sorted.length > 0 && ui.sorted.every((r) => r.name.includes(text)) && modal.querySelector(".a4p-hub-row"), 5000);
	};
	const rowOf = (path) => Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === path);
	try {
		await show("휴지통");
		const order = ui.sorted.map((r) => r.path);
		if (!check("시험 노트 넷이 목록에 보인다", order.length === 4 && order.every((p) => p.startsWith(H.DIR)), order)) return H.done();

		// ── 줄 끝 휴지통 아이콘 ──
		const first = rowOf(order[0]);
		check("줄마다 휴지통 자리가 있다(마우스를 올릴 때만 보인다)", first.querySelector(".a4p-hub-rowdel") && getComputedStyle(first.querySelector(".a4p-hub-rowdel")).display === "none");
		// 아이콘은 마우스가 그 줄에 올라올 때 그린다(줄마다 그려 두면 목록을 다시 그릴 때마다 느려진다)
		first.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		check("마우스를 올리면 휴지통 아이콘이 그려진다", !!first.querySelector(".a4p-hub-rowdel svg"));
		check("아이콘은 칸 나눔 밖에 떠 있다(칸이 밀리지 않는다)", getComputedStyle(first.querySelector(".a4p-hub-rowdel")).position === "absolute");

		// ── 미리보기를 연 채 Delete — 치우고 바로 아래 줄로 ──
		first.querySelector(".a4p-hub-title").click();
		await waitFor(() => ui.preview.file?.path === order[0], 3000);
		check("미리보기 머리줄에 이름 바꾸기 · 휴지통 단추가 있다", modal.querySelector(".a4p-hub-pv-rename svg") && modal.querySelector(".a4p-hub-pv-trash svg"));
		check("위쪽 「되살리기」는 옮긴 것이 없으면 안 보인다", getComputedStyle(modal.querySelector(".a4p-hub-restore")).display === "none");
		key("Delete");
		await waitFor(() => !H.file(order[0]) && ui.cursor === order[1] && ui.preview.file?.path === order[1], 6000);
		check("Delete — 가리키던 노트가 창 없이 휴지통으로 간다", !H.file(order[0]) && !document.querySelector(".modal.a4p-hub-trash"));
		check("가리키는 줄과 미리보기가 바로 아래 노트로 넘어간다", ui.cursor === order[1] && ui.preview.file?.path === order[1], [ui.cursor, ui.preview.file?.path]);
		await waitFor(() => !rowOf(order[0]) && rowOf(order[1])?.classList.contains("is-cursor"), 4000);
		check("목록에서 그 줄이 빠지고 다음 줄에 표시가 선다", !rowOf(order[0]) && rowOf(order[1])?.classList.contains("is-cursor") && rowOf(order[1])?.classList.contains("is-active"));
		const restoreBtn = modal.querySelector(".a4p-hub-restore");
		check("위쪽에 「되살리기 1」이 나타난다", getComputedStyle(restoreBtn).display !== "none" && restoreBtn.textContent.includes("되살리기 1"), restoreBtn.textContent);

		// ── 누르고 있을 때(반복 입력)는 한 번만 ──
		key("Delete", { repeat: true });
		await sleep(500);
		check("누르고 있는 Delete는 더 옮기지 않는다", !!H.file(order[1]));

		// ── 찾기 칸에 글자가 있으면 Delete는 글자 지우기 ──
		ui.inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
		await sleep(400);
		check("찾기 칸에 글자가 있을 때의 Delete는 노트를 옮기지 않는다", !!H.file(order[1]));

		// ── 되살리기 ──
		restoreBtn.click();
		await waitFor(() => H.file(order[0]) && plugin.store.index.get(order[0]) && rowOf(order[0]), 8000);
		check("「되살리기」를 누르면 제자리에 돌아오고 목록에 다시 보인다", !!H.file(order[0]) && !!rowOf(order[0]));
		await waitFor(() => ui.cursor === order[0], 3000);
		check("되살린 줄을 가리킨다", ui.cursor === order[0], ui.cursor);
		check("되살린 뒤 단추는 다시 숨는다", getComputedStyle(restoreBtn).display === "none");

		// ── 줄 끝 아이콘으로 하나 옮기기 → 되살리기 ──
		ui.handleEscape();
		await sleep(150);
		rowOf(order[2]).querySelector(".a4p-hub-rowdel").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
		await waitFor(() => !H.file(order[2]), 6000);
		check("줄 끝 아이콘을 누르면 그 줄 하나가 옮겨진다", !H.file(order[2]) && !!H.file(order[1]) && !!H.file(order[3]));
		check("미리보기를 닫아 둔 채면 다시 열리지 않는다", !ui.preview.isOpen);
		await actions.restoreTrashed();
		// 색인에 다시 잡힐 때까지 — 옛 줄이 아직 화면에 남아 있을 수 있어 줄만 보면 이르다
		await waitFor(() => H.file(order[2]) && plugin.store.index.get(order[2]), 8000);
		await sleep(400);
		await waitFor(() => rowOf(order[2]), 8000);

		// ── 고른 줄 + Delete: 여러 개면 먼저 보여 준다 ──
		ui.selected.add(order[1]);
		ui.selected.add(order[2]);
		ui.syncChecks();
		ui.renderSel();
		key("Delete");
		const tm = await waitFor(() => document.querySelector(".modal.a4p-hub-trash"), 3000);
		check("고른 줄이 둘이면 Delete는 확인 창을 띄운다", tm && tm.querySelectorAll(".a4p-hub-trash-row").length === 2);
		tm?.querySelector(".a4p-hub-bulk-foot button").click();
		await sleep(300);
		check("닫으면 그대로", !!H.file(order[1]) && !!H.file(order[2]));

		// ── 줄 우클릭 ──
		rowOf(order[1]).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
		let menu = await waitFor(() => document.querySelector(".menu"), 3000);
		let titles = menu ? Array.from(menu.querySelectorAll(".menu-item-title")).map((t) => t.textContent) : [];
		check("고른 줄을 우클릭하면 「고른 2개를 휴지통으로」", titles.some((t) => t.includes("고른 2개를 휴지통으로")) && titles.some((t) => t.includes("이름 바꾸기")) && titles.includes("고르기 풀기") && titles.includes("새 탭으로 열기"), titles);
		await closeMenu();
		ui.clearChecks();
		rowOf(order[3]).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
		menu = await waitFor(() => document.querySelector(".menu"), 3000);
		titles = menu ? Array.from(menu.querySelectorAll(".menu-item-title")).map((t) => t.textContent) : [];
		const last = menu ? Array.from(menu.querySelectorAll(".menu-item")).filter((i) => i.querySelector(".menu-item-title")).pop() : null;
		check("안 고른 줄의 차림표: 열기 · 이름 바꾸기 · 고르기 · 휴지통으로(경고 색 · 맨 아래)", titles.includes("고르기") && titles[titles.length - 1].startsWith("휴지통으로") && last?.classList.contains("is-warning"), titles);
		check("우클릭한 줄을 가리킨다", ui.cursor === order[3]);
		await closeMenu();

		// ── 이름 바꾸기: F2 ──
		await show("이름 시험");
		ui.cursor = renameFrom;
		ui.syncCursor();
		rowOf(renameFrom).querySelector(".a4p-hub-title").click();
		await waitFor(() => ui.preview.file?.path === renameFrom, 3000);
		ui.selected.add(renameFrom);
		key("F2");
		const nm = await waitFor(() => document.querySelector(".modal.a4p-hub-name"), 3000);
		if (check("F2를 누르면 이름 바꾸기 창이 뜬다", nm && nm.querySelector(".modal-title")?.textContent === "노트 이름 바꾸기")) {
			const input = nm.querySelector("input");
			const ok = nm.querySelector(".mod-cta");
			const status = nm.querySelector(".a4p-hub-name-status");
			const type = async (v) => {
				input.value = v;
				input.dispatchEvent(new Event("input", { bubbles: true }));
				await sleep(50);
			};
			check("지금 이름이 들어 있고, 링크하는 노트 수를 알린다", input.value === "이름 시험 가" && nm.textContent.includes("링크하는 노트 1개"), nm.textContent);
			await type("이름 시험 링크");
			check("같은 폴더의 다른 노트 이름은 막는다", ok.disabled && status.textContent.includes("같은 이름"), status.textContent);
			await type("이름/시험");
			check("쓸 수 없는 글자는 막는다", ok.disabled && status.textContent.includes("/"), status.textContent);
			await type("이름 시험 가 (바꿈)");
			check("괜찮은 이름이면 단추가 켜진다", !ok.disabled && status.textContent === "");
			ok.click();
			await waitFor(() => H.file(renameTo) && plugin.store.index.get(renameTo) && rowOf(renameTo), 8000);
			check("파일 이름이 바뀐다", !!H.file(renameTo) && !H.file(renameFrom));
			check("가리키는 줄 · 고른 줄 · 미리보기가 새 이름을 따라간다", ui.cursor === renameTo && ui.selected.has(renameTo) && !ui.selected.has(renameFrom) && ui.preview.file?.path === renameTo && ui.preview.rowKey === renameTo, [ui.cursor, Array.from(ui.selected), ui.preview.rowKey]);
			check("미리보기 머리줄의 이름도 바뀐다", modal.querySelector(".a4p-hub-pv-title")?.textContent === "이름 시험 가 (바꿈)", modal.querySelector(".a4p-hub-pv-title")?.textContent);
			await waitFor(() => rowOf(renameTo)?.classList.contains("is-active"), 3000);
			check("목록의 줄 이름이 바뀌고 미리보기 표시가 남는다", rowOf(renameTo)?.querySelector(".a4p-hub-title")?.textContent.includes("바꿈") && rowOf(renameTo)?.classList.contains("is-active"));
			const linked = await waitFor(async () => ((await H.read(linker)).includes("[[이름 시험 가 (바꿈)]]") ? true : null), 6000);
			check("이 노트를 가리키던 링크도 함께 바뀐다(옵시디언의 링크 자동 갱신)", linked, await H.read(linker));

			// ── 되돌려 놓기: 미리보기의 연필 단추로 ──
			modal.querySelector(".a4p-hub-pv-rename").click();
			const nm2 = await waitFor(() => document.querySelector(".modal.a4p-hub-name"), 3000);
			if (check("미리보기의 연필 단추로도 이름 바꾸기 창이 뜬다", nm2)) {
				const input2 = nm2.querySelector("input");
				input2.value = "이름 시험 가";
				input2.dispatchEvent(new Event("input", { bubbles: true }));
				await sleep(50);
				nm2.querySelector(".mod-cta").click();
				await waitFor(() => H.file(renameFrom) && plugin.store.index.get(renameFrom), 8000);
				check("이름을 되돌린다", !!H.file(renameFrom) && !H.file(renameTo));
			}
		}

		// ── 값 노트는 여기서 이름을 바꾸지 않는다 ──
		const valueNote = plugin.store.taxonomy.entries.R[0]?.path;
		if (valueNote) {
			actions.renameNote(valueNote);
			await sleep(300);
			check("값 노트는 이름 바꾸기 창을 띄우지 않는다", !document.querySelector(".modal.a4p-hub-name"));
		}
	} finally {
		plugin.settings.quickTrash = savedQuick;
		await closeMenu();
		await H.closeModals();
		for (let i = 0; i < 6 && actions.restorable > 0; i++) await actions.restoreTrashed();
		if (H.file(renameTo) && !H.file(renameFrom)) await app.fileManager.renameFile(H.file(renameTo), renameFrom);
		document.querySelectorAll(".notice").forEach((n) => n.querySelector(".a4p-hub-notice-btn") && n.remove());
		ui.clearChecks();
		ui.inputEl.value = "";
		Object.assign(plugin.session.filter, JSON.parse(savedFilter));
		H.closeHub();
	}
	await sleep(500);
	check("끝난 뒤 시험 노트가 모두 제자리에 있다", names.every((n) => H.file(note(n))), names.filter((n) => !H.file(note(n))));
	return H.done();
})()
