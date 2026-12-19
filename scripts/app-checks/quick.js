// 키 하나로 분류 — 가리키는 줄에 W · O · R · D · T 키로 값을 붙이고 다음 줄로 · 숫자 키로 단계 바로 정하기 · 「방금 쓴 값」
// 고친 것은 되돌리기로 돌려 놓고 끝난다.
(async () => {
	const { plugin, check, note, waitFor, sleep, DIR } = H;
	if (!(await H.ready(["분류 A 값 없음", "분류 B 값 있음", "분류 C 짧음"]))) return H.done();
	const A = note("분류 A 값 없음");
	const B = note("분류 B 값 있음");
	const C = note("분류 C 짧음");
	const savedFilter = JSON.stringify(plugin.session.filter);
	const savedSort = plugin.session.sort;
	const before = { A: await H.read(A), B: await H.read(B), C: await H.read(C) };
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const rec = (p) => plugin.store.index.get(p);
	const key = (code, k, opts = {}) => ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true, ...opts }));
	const prompt = () => document.querySelector(".prompt");
	const closePrompt = async () => {
		for (let i = 0; i < 4 && prompt(); i++) {
			prompt().closest(".modal-container")?.querySelector(".modal-bg")?.click();
			await sleep(150);
		}
	};
	const point = async (path) => {
		ui.selected.clear();
		ui.cursor = path;
		ui.syncCursor();
		ui.syncChecks();
		ui.renderSel();
		ui.listEl.focus();
		await sleep(80);
	};
	let undos = 0;
	// 앞선 실행이 남긴 「방금 쓴 값」을 비우고 시작한다
	plugin.actions.recent = { W: [], O: [], R: [], D: [] };
	try {
		const f = plugin.session.filter;
		for (const a of ["W", "O", "R", "D"]) Object.assign(f.axes[a], { include: [], exclude: [] });
		Object.assign(f, { tags: [], folders: [], years: [], text: "", issue: null });
		f.scope = { label: "확인용", folders: [DIR], files: [] };
		plugin.session.sort = "name";
		ui.reload();
		await waitFor(() => ui.sorted.some((r) => r.path === A) && modal.querySelector(".a4p-hub-row"), 5000);
		if (ui.preview.isOpen) ui.preview.close?.();
		const order = ui.sorted.map((r) => r.path);
		const nextOfA = order[order.indexOf(A) + 1];
		check("시험 노트 셋이 목록에 있다", [A, B, C].every((p) => order.includes(p)) && !!nextOfA);

		// ── 안내 글 ──
		const hint = modal.querySelector(".a4p-hub-listhead-hint");
		check("목록 위 안내에 키가 적혀 있고, 올리면 전체 목록이 나온다", hint && hint.textContent.includes("W O R D T") && hint.title.includes("숫자") && hint.title.includes("1 입력"), hint?.textContent);

		// ── W: World 값 없는 노트에 값 붙이기 → 다음 줄로 ──
		await point(A);
		key("KeyW", "ㅈ");
		const p1 = await waitFor(() => prompt()?.querySelector(".suggestion-item") && prompt(), 3000);
		if (check("W를 누르면(한글 자판이어도) World 고르기 창이 뜬다", p1 && p1.querySelector("input").placeholder.includes("World"), p1?.querySelector("input").placeholder)) {
			check("값이 대분류 아래에 모여 있다", !!p1.querySelector(".a4p-hub-pick-sec.is-W") && p1.querySelectorAll(".a4p-hub-pick-sub").length > 1 && !Array.from(p1.querySelectorAll(".a4p-hub-pick-sub")).some((s) => s.textContent === "방금 쓴 값"));
			const first = p1.querySelector(".suggestion-item .a4p-hub-pick");
			const picked = first.querySelector("span").textContent;
			first.click();
			await waitFor(() => rec(A)?.values.W.length === 1, 5000);
			undos++;
			check("고른 값이 그 노트에 붙는다(본문은 그대로)", rec(A)?.values.W.length === 1 && (await H.read(A)).includes("본문 둘째 줄"), [picked, rec(A)?.values.W]);
			await sleep(500);
			check("붙인 뒤 바로 아래 줄을 가리킨다", ui.cursor === nextOfA, [ui.cursor, nextOfA]);

			// ── 방금 쓴 값 ──
			await point(C);
			key("KeyW", "w");
			const p2 = await waitFor(() => prompt()?.querySelector(".suggestion-item") && prompt(), 3000);
			const subs = p2 ? Array.from(p2.querySelectorAll(".a4p-hub-pick-sub")).map((s) => s.textContent) : [];
			check("다음 노트에서 W를 누르면 맨 위에 「방금 쓴 값」", subs[0] === "방금 쓴 값" && p2.querySelector(".suggestion-item .a4p-hub-pick span").textContent === picked, subs.slice(0, 2));
			p2?.querySelector(".suggestion-item .a4p-hub-pick")?.click();
			await waitFor(() => rec(C)?.values.W.length === 1, 5000);
			undos++;
			check("Enter 한 번 거리로 같은 값을 붙인다", rec(C)?.values.W[0] === rec(A)?.values.W[0], rec(C)?.values.W);
			await sleep(400);
		}
		await closePrompt();

		// ── 숫자: 단계를 바로 ──
		const routes = plugin.store.taxonomy.entries.R.map((e) => e.value);
		await point(B);
		const nextOfB = ui.sorted[ui.sorted.findIndex((r) => r.path === B) + 1]?.path ?? null;
		key("Digit1", "1");
		await waitFor(() => rec(B)?.values.R[0] === routes[0], 5000);
		undos++;
		check("1을 누르면 창 없이 단계가 첫 단계로 바뀐다", rec(B)?.values.R[0] === routes[0] && !prompt(), rec(B)?.values.R);
		check("다른 속성은 그대로다", rec(B)?.values.D.length === 2 && (await H.read(B)).includes("옛태그"));
		await sleep(500);
		check("바꾼 뒤 바로 아래 줄을 가리킨다", ui.cursor === nextOfB, [ui.cursor, nextOfB]);
		await point(B);
		const text1 = await H.read(B);
		key("Digit1", "1");
		await sleep(500);
		check("이미 그 단계면 쓰지 않는다", (await H.read(B)) === text1);
		const many = plugin.store.taxonomy.entries.R.length;
		await point(B);
		key(`Digit${many + 1}`, String(many + 1));
		await sleep(300);
		check("단계 수를 넘는 숫자는 아무 일도 하지 않는다", (await H.read(B)) === text1 && !prompt());

		// ── 누르고 있기 · 찾기 칸 · 조합 키 ──
		await point(A);
		key("KeyD", "d", { repeat: true });
		await sleep(200);
		check("누르고 있는 동안에는 창이 뜨지 않는다", !prompt());
		ui.inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: "w", code: "KeyW", bubbles: true, cancelable: true }));
		await sleep(200);
		check("찾기 칸에서 치는 글자는 그대로 글자다", !prompt());
		key("KeyW", "w", { metaKey: true });
		await sleep(200);
		check("⌘ · Ctrl과 함께면 받지 않는다", !prompt());

		// ── 고른 줄이 여럿이면 미리보기 창을 거친다 ──
		ui.selected.add(A);
		ui.selected.add(C);
		ui.syncChecks();
		ui.renderSel();
		key("KeyD", "ㅇ");
		const p3 = await waitFor(() => prompt()?.querySelector(".suggestion-item") && prompt(), 3000);
		if (check("줄을 여럿 고르고 D를 누르면 「노트 2개에 더할 값」 창", p3 && p3.querySelector("input").placeholder.includes("노트 2개"), p3?.querySelector("input").placeholder)) {
			p3.querySelector(".suggestion-item .a4p-hub-pick").click();
			const bulk = await waitFor(() => document.querySelector(".modal.a4p-hub-bulk:not(.a4p-hub-multi)"), 3000);
			check("바로 쓰지 않고 바뀔 내용을 먼저 보여 준다", bulk && H.bulkRows().length === 2 && rec(A)?.values.D.length === 0, H.bulkRows().length);
		}
		await H.closeModals();
		await closePrompt();
		ui.selected.clear();
		ui.renderSel();

		// ── T: 태그 ──
		await point(C);
		key("KeyT", "t");
		const p4 = await waitFor(() => prompt()?.querySelector("input") && prompt(), 3000);
		check("T를 누르면 태그 고르기 창", p4 && p4.querySelector("input").placeholder.includes("태그"), p4?.querySelector("input").placeholder);
		await closePrompt();
	} finally {
		await closePrompt();
		await H.closeModals();
		await H.undo(undos);
		ui.selected.clear();
		plugin.session.filter = JSON.parse(savedFilter);
		plugin.session.sort = savedSort;
		H.closeHub();
	}
	const after = { A: await H.read(A), B: await H.read(B), C: await H.read(C) };
	check("되돌린 뒤 시험 노트의 속성 값이 처음과 같다", plugin.store.index.get(A)?.values.W.length === 0 && plugin.store.index.get(C)?.values.W.length === 0 && after.B === before.B, { A: after.A === before.A, B: after.B === before.B, C: after.C === before.C });
	return H.done();
})()
