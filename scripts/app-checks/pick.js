// 고르기 창 — 값을 더하고 · 빼고 · 바꾸는 창에서 값이 WORD 축별로(World는 대분류별로) 모여 보이는가
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	await plugin.store.ensureReady();
	const savedFilter = JSON.stringify(plugin.session.filter);
	const ui = await H.openHub();
	const AX = ["W", "O", "R", "D"];
	const axisOf = (el) => AX.find((a) => el.classList.contains(`is-${a}`)) ?? (el.textContent.includes("태그") ? "tag" : "?");
	const closePrompt = async () => {
		for (let i = 0; i < 4 && document.querySelector(".prompt"); i++) {
			document.querySelector(".prompt input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
			await sleep(120);
			document.querySelector(".prompt")?.closest(".modal-container")?.querySelector(".modal-bg")?.click();
			await sleep(120);
		}
	};
	try {
		const f = plugin.session.filter;
		for (const a of AX) Object.assign(f.axes[a], { include: [], exclude: [] });
		Object.assign(f, { tags: [], folders: [], years: [], text: "", issue: null, scope: null });
		ui.reload();
		await sleep(500);
		// 네 축의 값을 고루 가진 노트들
		const full = ui.sorted.filter((r) => AX.every((a) => r.values[a].length > 0)).slice(0, 60);
		if (!check("네 축의 값을 모두 가진 노트가 있다", full.length >= 5, full.length)) return H.done();
		const records = full;

		// ── 값 바꾸기(하나 고르기 창) ──
		plugin.actions.bulkReplace(records);
		const prompt = await waitFor(() => document.querySelector(".prompt .suggestion-item") && document.querySelector(".prompt"), 3000);
		if (check("「값 바꾸기」 창이 뜬다", prompt)) {
			const secs = Array.from(prompt.querySelectorAll(".a4p-hub-pick-sec"));
			check("축마다 머리글이 있고 W · O · R · D 차례다", JSON.stringify(secs.map(axisOf)) === JSON.stringify(AX), secs.map((s) => s.textContent));
			check("머리글에 축 이름과 우리말 이름이 함께 보인다", secs[0].textContent.includes("World") && secs[0].textContent.includes("영역"), secs[0].textContent);
			const subs = Array.from(prompt.querySelectorAll(".a4p-hub-pick-sub")).map((s) => s.textContent);
			check("World 값은 대분류 머리글 아래에 모인다", subs.length > 0 && subs.some((t) => /\d00/.test(t)), subs.slice(0, 5));
			// 머리글과 값 줄의 차례: 축 머리글이 한 번씩만, 그 축의 값들이 뒤따른다
			const flow = [];
			for (const item of Array.from(prompt.querySelectorAll(".suggestion-item"))) {
				for (const child of Array.from(item.children)) {
					if (child.classList.contains("a4p-hub-pick-sec")) flow.push(`[${axisOf(child)}]`);
					else if (child.classList.contains("a4p-hub-pick")) flow.push("·");
				}
			}
			check("머리글 다음에 그 축의 값이 이어진다(머리글만 있는 축은 없다)", flow.join("").split("[").filter(Boolean).every((part) => part.includes("·")), flow.join("").slice(0, 60));
			const hints = Array.from(prompt.querySelectorAll(".a4p-hub-pick-hint")).map((h) => h.textContent);
			check("값 옆에는 노트 수만 적힌다(축 이름은 머리글에)", hints.length > 0 && hints.every((t) => /^노트 [\d,]+개$/.test(t)), hints.slice(0, 3));
			const dRows = Array.from(prompt.querySelectorAll(".suggestion-item")).filter((it) => !it.querySelector(".a4p-hub-pick-sec") || true);
			check("가리키는 바탕은 값 줄에만 든다(머리글에는 안 칠해진다)", getComputedStyle(prompt.querySelector(".suggestion-item.is-selected")).backgroundColor === "rgba(0, 0, 0, 0)" && getComputedStyle(prompt.querySelector(".suggestion-item.is-selected > .a4p-hub-pick")).backgroundColor !== "rgba(0, 0, 0, 0)", dRows.length);

			// 글자를 쳐서 좁혀도 묶음 차례가 남는다
			const input = prompt.querySelector("input");
			const someD = records[0].values.D[0].replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 2);
			input.value = someD;
			input.dispatchEvent(new Event("input", { bubbles: true }));
			await sleep(300);
			const secs2 = Array.from(prompt.querySelectorAll(".a4p-hub-pick-sec")).map(axisOf);
			check("글자를 쳐서 좁혀도 축 머리글이 남고 차례가 같다", secs2.length >= 1 && secs2.includes("D") && JSON.stringify(secs2) === JSON.stringify(AX.filter((a) => secs2.includes(a))), [someD, secs2]);

			// 머리글을 눌러도 고르지 않는다
			prompt.querySelector(".a4p-hub-pick-sec").click();
			await sleep(200);
			check("머리글을 눌러도 창이 그대로다(아무것도 고르지 않는다)", !!document.querySelector(".prompt") && !document.querySelector(".modal.a4p-hub-bulk"));
		}
		await closePrompt();

		// ── 값 빼기(여러 개 고르기 창) ──
		plugin.actions.bulkRemove(records);
		const mp = await waitFor(() => document.querySelector(".modal.a4p-hub-multi .a4p-hub-mp-row") && document.querySelector(".modal.a4p-hub-multi"), 3000);
		if (check("「값 빼기」 창이 뜬다", mp)) {
			const list = mp.querySelector(".a4p-hub-mp-list");
			const secs = Array.from(list.querySelectorAll(".a4p-hub-pick-sec"));
			const kinds = secs.map(axisOf);
			check("축마다 머리글 — W · O · R · D, 태그는 맨 끝", JSON.stringify(kinds.filter((k) => k !== "tag")) === JSON.stringify(AX) && (!kinds.includes("tag") || kinds[kinds.length - 1] === "tag"), secs.map((s) => s.textContent));
			check("World 대분류 머리글이 있다", Array.from(list.querySelectorAll(".a4p-hub-pick-sub")).some((s) => /\d00/.test(s.textContent)));
			check("머리글은 스크롤해도 위에 붙어 있다", getComputedStyle(secs[0]).position === "sticky");
			const firstRow = list.querySelector(".a4p-hub-mp-row");
			check("맨 위 값 줄은 World 값이다(머리글 바로 아래)", list.firstElementChild === secs[0] && firstRow.previousElementSibling?.classList.contains("a4p-hub-pick-sub"));
		}
		await H.closeModals();

		// ── 값 더하기(여러 개 고르기 창 — PKM 폴더의 모든 값) ──
		plugin.actions.bulkAdd(records.slice(0, 2));
		const add = await waitFor(() => document.querySelector(".modal.a4p-hub-multi .a4p-hub-mp-row") && document.querySelector(".modal.a4p-hub-multi"), 3000);
		if (check("「값 더하기」 창이 뜬다", add)) {
			const list = add.querySelector(".a4p-hub-mp-list");
			const kinds = Array.from(list.querySelectorAll(".a4p-hub-pick-sec")).map(axisOf);
			check("World · Outcome · D · 태그 차례로 모인다(단계는 따로 옮긴다)", JSON.stringify(kinds) === JSON.stringify(["W", "O", "D", "tag"]), kinds);
			const subs = Array.from(list.querySelectorAll(".a4p-hub-pick-sub")).map((s) => s.textContent);
			const codes = subs.map((t) => (t.match(/\d00/) ?? [""])[0]).filter(Boolean);
			check("World 대분류가 번호순으로 모두 나온다", codes.length >= 5 && JSON.stringify(codes) === JSON.stringify(codes.slice().sort()), codes);
			const dCount = Array.from(list.children).filter((c) => c.classList.contains("a4p-hub-mp-row")).length;
			check("값이 많아도 주제(D)까지 다 나온다(200개에서 잘리지 않는다)", dCount > plugin.store.taxonomy.entries.W.length + plugin.store.taxonomy.entries.D.length - 5, dCount);
		}
		await H.closeModals();

		// ── 바꿀 값의 대상 고르기 — 가까운 값이 위에, 나머지는 대분류 그대로 ──
		// 이름이 가까운 값이 있는 것으로 고른다(201 청소년부 설교 ↔ 202 어린이부 설교 · 203 대예배 설교)
		const w = plugin.store.taxonomy.byValue.W.has("📩 201 청소년부 설교") ? "📩 201 청소년부 설교" : records[0].values.W[0];
		plugin.actions.pickTarget("W", w, [records[0].path]);
		const tp = await waitFor(() => document.querySelector(".prompt .suggestion-item") && document.querySelector(".prompt"), 3000);
		if (check("「무엇으로 바꿀까요」 창이 뜬다", tp)) {
			const subs = Array.from(tp.querySelectorAll(".a4p-hub-pick-sub")).map((s) => s.textContent);
			check("이름이 가까운 값이 맨 위 묶음, 그 아래는 대분류별", subs[0] === "이름이 가까운 값" && subs.slice(1).some((t) => /\d00/.test(t)), subs.slice(0, 4));
			check("바꾸기 전의 값은 목록에 없다", !Array.from(tp.querySelectorAll(".a4p-hub-pick > span:first-child")).some((s) => s.textContent.replace(/\s/g, "") === w.replace(/\s/g, "")));
		}
		await closePrompt();
	} finally {
		await closePrompt();
		await H.closeModals();
		plugin.session.filter = JSON.parse(savedFilter);
		H.closeHub();
	}
	return H.done();
})()
