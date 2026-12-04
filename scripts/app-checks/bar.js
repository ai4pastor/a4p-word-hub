// 고른 줄 막대(넷 + 더 보기) · 값 줄 우클릭 차림표 · 스페이스로 줄 고르기 · 큰 창 밖 창의 축 색
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	if (!(await H.ready(["분류 B 값 있음"]))) return H.done();
	const saved = plugin.settings.classifyTemplate;
	const tpl = H.mockTemplate();
	if (tpl) plugin.settings.classifyTemplate = tpl;
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	// 차림표는 바깥을 눌러 닫는다 — Esc를 보내면 허브가 「고른 줄 풀기」로 받아들인다
	const closeMenu = async () => {
		if (!document.querySelector(".menu")) return;
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 2, clientY: 2 }));
		await sleep(120);
		document.querySelector(".menu")?.remove();
	};
	try {
		await waitFor(() => ui.sorted.length >= 2 && modal.querySelector(".a4p-hub-row"));
		const two = ui.sorted.slice(0, 2).map((r) => r.path);
		for (const p of two) ui.selected.add(p);
		ui.syncChecks();
		ui.renderSel();
		await sleep(100);
		const bar = modal.querySelector(".a4p-hub-selbar");
		const buttons = Array.from(bar.querySelectorAll("button")).map((b) => b.textContent);
		check("막대에는 늘 쓰는 넷과 「더 보기」만", JSON.stringify(buttons) === JSON.stringify(["값 더하기", "값 빼기", "값 바꾸기", "단계 옮기기", "더 보기 ▾"]), buttons);
		check("막대에 휴지통 단추가 없다", !bar.textContent.includes("휴지통"), bar.textContent);

		bar.querySelector(".a4p-hub-selmore").click();
		const menu = await waitFor(() => document.querySelector(".menu"), 3000);
		if (check("「더 보기」를 누르면 차림표가 뜬다", menu)) {
			const items = Array.from(menu.querySelectorAll(".menu-item:not(.is-label)")).filter((i) => i.querySelector(".menu-item-title"));
			const titles = items.map((i) => i.querySelector(".menu-item-title").textContent);
			check("차림표: 분류 · 값 입히기 · 속성 고치기 · 휴지통", ["템플릿으로 분류", "값 입히기", "속성 고치기", "휴지통으로"].every((t) => titles.some((x) => x.includes(t))), titles);
			check("휴지통은 맨 아래", titles[titles.length - 1].includes("휴지통으로"), titles);
			check("휴지통 항목은 경고 색", items[items.length - 1].classList.contains("is-warning"), items[items.length - 1].className);
			check("휴지통 항목 앞에 구분선", !!menu.querySelector(".menu-separator"));
		}
		await closeMenu();

		// 풀기 — 막대의 「풀기」도 마지막으로 고른 줄을 잊는다(⇧+클릭 범위가 엉뚱한 줄에서 시작하지 않게)
		ui.lastChecked = two[0];
		Array.from(bar.querySelectorAll(".a4p-hub-clear")).find((x) => x.textContent === "풀기").click();
		await sleep(100);
		check("「풀기」를 누르면 고른 줄과 마지막 고른 줄이 모두 풀린다", ui.selected.size === 0 && ui.lastChecked === null);

		// 스페이스 = 지금 줄 고르기
		ui.cursor = two[0];
		ui.syncCursor();
		const key = (k, opts = {}) => ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
		key(" ");
		await sleep(80);
		check("스페이스로 지금 줄을 고른다", ui.selected.has(two[0]) && ui.selected.size === 1, Array.from(ui.selected));
		key(" ");
		await sleep(80);
		check("한 번 더 누르면 풀린다", ui.selected.size === 0);

		// 값 줄 우클릭 = 차림표(예전에는 바로 「빼고 보기」가 걸렸다)
		const before = JSON.stringify(plugin.session.filter.axes);
		const row = modal.querySelector(".a4p-hub-fv:not(.is-unknown)");
		if (check("왼쪽에 값 줄이 있다", row)) {
			row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 300 }));
			const vmenu = await waitFor(() => document.querySelector(".menu"), 3000);
			const titles = vmenu ? Array.from(vmenu.querySelectorAll(".menu-item-title")).map((t) => t.textContent) : [];
			check("값 줄을 우클릭하면 차림표가 뜬다(빼고 보기도 그 안에)", titles.includes("빼고 보기") && titles.includes("이 값만 보기"), titles);
			check("우클릭만으로는 조건이 바뀌지 않는다", JSON.stringify(plugin.session.filter.axes) === before);
			await closeMenu();
		}

		// 큰 창 밖에 뜨는 창에서도 축 색이 닿는다
		const ink = getComputedStyle(document.body).getPropertyValue("--hub-w-ink").trim();
		check("축 색 변수가 body에 있다(큰 창 밖 창에서도 닿는다)", ink.length > 0 && getComputedStyle(document.body).getPropertyValue("--hub-w").trim().length > 0, ink);
		const probe = document.body.createDiv({ cls: "a4p-hub-chip is-W" });
		const bg = getComputedStyle(probe).backgroundColor;
		probe.remove();
		check("큰 창 밖의 축 칩에도 바탕색이 든다", bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent", bg);
		const onRow = document.body.createDiv({ cls: "a4p-hub-fv is-on" });
		const onBg = getComputedStyle(onRow).backgroundColor;
		onRow.remove();
		check("켠 값 줄의 바탕이 테마 강조색을 따른다(색 변수가 살아 있다)", onBg && onBg !== "rgba(0, 0, 0, 0)", onBg);
	} finally {
		ui.selected.clear();
		ui.renderSel();
		plugin.settings.classifyTemplate = saved;
		await closeMenu();
		await H.closeModals();
		H.closeHub();
	}
	return H.done();
})()
