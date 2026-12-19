// 즐겨찾기 다듬기(노트 수 · ⌥숫자 · 끌어서 차례 · 보기와 정렬 기억) · 목록의 줄을 왼쪽 값으로 끌어다 놓아 값 붙이기
// 고친 것은 되돌리기로 돌려 놓고 끝난다.
(async () => {
	const { plugin, check, note, waitFor, sleep, DIR } = H;
	if (!(await H.ready(["분류 A 값 없음", "분류 B 값 있음", "분류 C 짧음"]))) return H.done();
	const A = note("분류 A 값 없음");
	const C = note("분류 C 짧음");
	const saved = {
		filter: JSON.stringify(plugin.session.filter),
		open: Array.from(plugin.session.openGroups),
		expanded: Array.from(plugin.session.expanded),
		views: plugin.settings.savedViews,
		recent: plugin.settings.recentFilters,
		sort: plugin.session.sort,
		reverse: plugin.session.sortReverse,
		view: plugin.session.view,
	};
	const before = { A: await H.read(A), C: await H.read(C) };
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const rail = modal.querySelector(".a4p-hub-rail");
	const f = () => plugin.session.filter;
	const rec = (p) => plugin.store.index.get(p);
	const clear = (x) => {
		for (const a of ["W", "O", "R", "D"]) Object.assign(x.axes[a], { include: [], exclude: [], mode: a === "D" ? "all" : "any" });
		Object.assign(x, { tags: [], folders: [], years: [], text: "", issue: null, scope: null });
		return x;
	};
	const make = (edit) => {
		const x = clear(JSON.parse(JSON.stringify(f())));
		edit(x);
		return x;
	};
	const favs = () => Array.from(modal.querySelectorAll(".a4p-hub-favs .a4p-hub-fav:not(.is-add):not(.is-recent)"));
	const drag = (type, el, dt) => {
		const e = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
		el.dispatchEvent(e);
		return e;
	};
	const rowBy = (k) => Array.from(rail.querySelectorAll("[data-key]")).find((r) => r.dataset.key === k);
	const listRow = (p) => Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === p);
	let undos = 0;
	try {
		// ── 1. 즐겨찾기 ──
		const routes = plugin.store.taxonomy.entries.R.map((e) => e.value);
		const outcomes = plugin.store.taxonomy.entries.O.map((e) => e.value);
		const fa = make((x) => (x.axes.R.include = [routes[0]]));
		const fb = make((x) => (x.axes.O.include = [outcomes[0]]));
		const fc = make((x) => (x.axes.R.include = [routes[routes.length - 1]]));
		plugin.settings.savedViews = [{ name: "가", filter: fa }, { name: "나", filter: fb }, { name: "다", filter: fc }];
		plugin.settings.recentFilters = [];
		clear(f());
		plugin.session.view = "list";
		plugin.session.sort = "date";
		plugin.session.sortReverse = false;
		ui.reload();
		await sleep(600);
		const numOf = (chip) => Number(chip.querySelector(".a4p-hub-fav-n").textContent.replace(/,/g, ""));
		const shown = favs().map(numOf);
		check("별 단추마다 그 조합의 노트 수가 적혀 있다", favs().length === 3 && shown.every((n) => Number.isFinite(n)), shown);
		favs()[1].click();
		await sleep(450);
		check("누르면 나오는 노트 수가 단추에 적힌 수와 같다", ui.sorted.length === shown[1] && favs()[1].classList.contains("is-on"), [ui.sorted.length, shown[1]]);
		ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: "¡", code: "Digit1", altKey: true, bubbles: true, cancelable: true }));
		await sleep(450);
		check("⌥1 로 첫 즐겨찾기를 부른다", favs()[0].classList.contains("is-on") && ui.sorted.length === shown[0] && favs()[1].title.includes("+2"), favs()[1].title.split("\n")[1]);
		const d0 = JSON.stringify(f().axes);
		ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: "9", code: "Digit9", altKey: true, bubbles: true, cancelable: true }));
		await sleep(250);
		check("없는 차례의 ⌥숫자는 아무 일도 하지 않는다", JSON.stringify(f().axes) === d0);

		// 끌어서 차례 바꾸기 — 「가」를 「다」 자리로
		const dt = new DataTransfer();
		drag("dragstart", favs()[0], dt);
		const over = drag("dragover", favs()[2], dt);
		check("끌고 가면 놓을 자리가 표시된다", over.defaultPrevented && favs()[2].classList.contains("is-drop"));
		drag("drop", favs()[2], dt);
		await waitFor(() => plugin.settings.savedViews.map((v) => v.name).join("") === "나다가" && favs().map((c) => c.querySelector(".a4p-hub-fav-name").textContent).join("") === "나다가", 3000);
		check("놓으면 차례가 바뀐다(가 · 나 · 다 → 나 · 다 · 가)", plugin.settings.savedViews.map((v) => v.name).join("") === "나다가" && favs().map((c) => c.querySelector(".a4p-hub-fav-name").textContent).join("") === "나다가");

		// 보기 · 정렬도 함께 기억
		clear(f());
		f().axes.R.include = [routes[1] ?? routes[0]];
		plugin.session.sort = "name";
		plugin.session.sortReverse = true;
		ui.reload();
		await sleep(400);
		ui.setView("board");
		await sleep(300);
		modal.querySelector(".a4p-hub-favs .a4p-hub-fav.is-add")?.click();
		const nm = await waitFor(() => document.querySelector(".modal.a4p-hub-name"), 3000);
		if (check("흐름 보기 · 이름 거꾸로 정렬에서 「지금 조합 담기」", nm)) {
			const input = nm.querySelector("input");
			input.value = "흐름으로";
			input.dispatchEvent(new Event("input", { bubbles: true }));
			await sleep(60);
			nm.querySelector(".mod-cta").click();
			await waitFor(() => plugin.settings.savedViews.length === 4, 3000);
			const v = plugin.settings.savedViews[3];
			check("조합과 함께 보기 · 정렬이 담긴다", v?.view === "board" && v.sort === "name" && v.sortReverse === true, v && [v.view, v.sort, v.sortReverse]);
			favs()[0].click();
			await sleep(450);
			plugin.session.sort = "date";
			plugin.session.sortReverse = false;
			ui.setView("list");
			await sleep(200);
			favs()[3].click();
			await sleep(600);
			check("부르면 보기 · 정렬도 돌아온다", plugin.session.view === "board" && plugin.session.sort === "name" && plugin.session.sortReverse === true && modal.querySelector(".a4p-hub-sort").value === "name", [plugin.session.view, plugin.session.sort, plugin.session.sortReverse]);
			check("예전에 담은 것(보기 정보 없음)을 부르면 목록으로 온다", (favs()[0].click(), await sleep(500), plugin.session.view === "list"));
		}
		await H.closeModals();

		// ── 2. 끌어다 놓아 값 붙이기 ──
		clear(f());
		f().scope = { label: "확인용", folders: [DIR], files: [] };
		plugin.session.sort = "name";
		plugin.session.sortReverse = false;
		ui.setView("list");
		ui.reload();
		await waitFor(() => listRow(A) && listRow(C), 5000);
		check("목록의 줄은 끌 수 있다", listRow(A).draggable === true);
		// 지금 목록(확인용 폴더)에 있는 단계 값 가운데 하나에 놓는다
		const target = Array.from(rail.querySelectorAll(".a4p-hub-ax.is-R .a4p-hub-fv[data-key]:not(.is-none)")).map((r) => r.dataset.key)[0];
		const targetValue = target.split("|").slice(2).join("|");
		const dt2 = new DataTransfer();
		drag("dragstart", listRow(A).querySelector(".a4p-hub-title"), dt2);
		check("끄는 동안 화면에 표시가 든다(놓을 수 없는 줄은 흐려진다)", modal.querySelector(".a4p-hub").classList.contains("is-dragging-notes"));
		const g = rail.querySelector(".a4p-hub-ax.is-W .a4p-hub-fv.is-group");
		const none = rail.querySelector(".a4p-hub-fv.is-none");
		check("대분류(묶음) 줄 · 「값 없음」 줄에는 놓을 수 없다", !!g && !!none && !drag("dragover", g, dt2).defaultPrevented && !drag("dragover", none, dt2).defaultPrevented);
		const ov = drag("dragover", rowBy(target), dt2);
		check("값 줄 위에 가면 놓을 수 있다고 표시된다", ov.defaultPrevented && rowBy(target).classList.contains("is-drop"));
		drag("drop", rowBy(target), dt2);
		await waitFor(() => rec(A)?.values.R[0] === targetValue, 5000);
		undos++;
		check("놓으면 그 노트의 단계가 그 값으로 바뀐다(본문은 그대로)", rec(A)?.values.R[0] === targetValue && (await H.read(A)).includes("본문 둘째 줄"), rec(A)?.values.R);
		check("놓은 뒤 끌기 표시가 걷힌다", !modal.querySelector(".a4p-hub").classList.contains("is-dragging-notes") && !rail.querySelector(".is-drop"));

		// 고른 줄 가운데 하나를 끌면 고른 줄 모두 — 여럿이면 미리보기부터
		await waitFor(() => listRow(A) && listRow(C), 5000);
		ui.selected.add(A);
		ui.selected.add(C);
		ui.syncChecks();
		ui.renderSel();
		const dKey = Array.from(rail.querySelectorAll(".a4p-hub-ax.is-D .a4p-hub-fv[data-key]")).map((r) => r.dataset.key).find((k) => plugin.store.taxonomy.byValue.D.has(k.split("|").slice(2).join("|")));
		const dt3 = new DataTransfer();
		drag("dragstart", listRow(C).querySelector(".a4p-hub-title"), dt3);
		if (dKey) {
			drag("dragover", rowBy(dKey), dt3);
			drag("drop", rowBy(dKey), dt3);
			const bulk = await waitFor(() => document.querySelector(".modal.a4p-hub-bulk:not(.a4p-hub-multi)"), 3000);
			check("고른 줄 둘을 끌어다 놓으면 바로 쓰지 않고 바뀔 내용을 먼저 보여 준다", bulk && H.bulkRows().length === 2 && rec(C)?.values.D.length === 0, H.bulkRows().length);
		}
		await H.closeModals();
		ui.selected.clear();
		ui.renderSel();

		// 네모 칸에서 시작한 끌기는 「여러 줄 고르기」 — 값 붙이기가 아니다
		const cbDrag = drag("dragstart", listRow(C).querySelector(".a4p-hub-cb"), new DataTransfer());
		check("네모 칸에서 시작하면 끌어다 놓기가 시작되지 않는다", cbDrag.defaultPrevented && !modal.querySelector(".a4p-hub").classList.contains("is-dragging-notes"));
	} finally {
		await H.closeModals();
		await H.undo(undos);
		ui.selected.clear();
		plugin.settings.savedViews = saved.views;
		plugin.settings.recentFilters = saved.recent;
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.openGroups = new Set(saved.open);
		plugin.session.expanded = new Set(saved.expanded);
		plugin.session.sort = saved.sort;
		plugin.session.sortReverse = saved.reverse;
		plugin.session.view = saved.view;
		plugin.history.back = [];
		plugin.history.fwd = [];
		await plugin.saveSettings(false);
		H.closeHub();
	}
	const after = { A: await H.read(A), C: await H.read(C) };
	check("되돌린 뒤 시험 노트의 값이 처음과 같다", plugin.store.index.get(A)?.values.R.length === 0 && after.C === before.C, { A: after.A === before.A, C: after.C === before.C });
	return H.done();
})()
