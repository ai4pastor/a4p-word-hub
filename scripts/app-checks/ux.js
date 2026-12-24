// 0.6.0 사용성 — 도움말 · 값 칸 접기 · 미리보기의 ▲▼ · 여기까지 고르기 · 링크 복사 · 키 손질 · 즐겨찾기 정리 · 빠르게 다시 그리기
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	await plugin.store.ensureReady();
	const saved = {
		filter: JSON.stringify(plugin.session.filter),
		views: JSON.stringify(plugin.settings.savedViews),
		recent: JSON.stringify(plugin.settings.recentFilters),
		expanded: Array.from(plugin.session.expanded),
		openGroups: Array.from(plugin.session.openGroups),
		back: plugin.history.back.slice(),
		fwd: plugin.history.fwd.slice(),
		health: plugin.session.healthOpen,
	};
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const root = modal.querySelector(".a4p-hub");
	const f = () => plugin.session.filter;
	const key = (el, k, opts = {}) => {
		const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts });
		el.dispatchEvent(e);
		return e;
	};
	const rows = () => Array.from(modal.querySelectorAll(".a4p-hub-row"));
	const menuItems = () => Array.from(document.querySelectorAll(".menu .menu-item")).filter((m) => !m.classList.contains("is-disabled"));
	// 차림표는 Esc를 보내 닫지 않는다 — 그 키가 허브 창까지 닫는다. 바깥을 누른 것처럼 닫고, 남으면 걷어 낸다
	const closeMenu = () => {
		if (!document.querySelector(".menu")) return;
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		document.querySelector(".menu")?.remove();
	};
	const realWrite = navigator.clipboard.writeText.bind(navigator.clipboard);
	const copied = [];
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [] });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", titles: [], body: [], issue: null, scope: null });
		plugin.session.expanded.delete("rail-off");
		root.classList.remove("is-rail-off");
		plugin.session.healthOpen = false;
		plugin.settings.savedViews = [];
		plugin.history.back = [];
		plugin.history.fwd = [];
		ui.selected.clear();
		ui.inputEl.value = "";
		ui.reload();
		await sleep(500);
		if (!check("목록에 노트가 넉넉히 있다", ui.sorted.length > 200, ui.sorted.length)) return H.done();

		// ── 도움말 ──
		const helpBtn = modal.querySelector(".a4p-hub-helpbtn");
		check("위쪽에 도움말 단추(?)가 있다", !!helpBtn);
		helpBtn.click();
		await sleep(250);
		const help = document.querySelector(".modal.a4p-hub-help");
		const titles = help ? Array.from(help.querySelectorAll(".a4p-hub-help-title")).map((t) => t.textContent) : [];
		check("누르면 도움말 창이 뜬다 — 찾기 · 값 · 목록 · 분류 · 노트 관리", help && titles.length === 5 && titles[0] === "찾기" && titles[4] === "노트 관리", titles);
		check("도움말에 글쇠가 적혀 있다", help && help.querySelectorAll("kbd").length > 20 && help.textContent.includes("본문에서 찾기"));
		help?.querySelector(".a4p-hub-bulk-foot button")?.click();
		await sleep(200);
		check("닫기를 누르면 닫히고 허브는 그대로다", !document.querySelector(".modal.a4p-hub-help") && !!document.querySelector(".a4p-hub-modal"));
		ui.listEl.focus();
		const q = key(ui.listEl, "?");
		await sleep(250);
		check("목록에서 ? 를 눌러도 뜬다", q.defaultPrevented && !!document.querySelector(".modal.a4p-hub-help"));
		document.querySelector(".modal.a4p-hub-help .a4p-hub-bulk-foot button")?.click();
		await sleep(200);

		// ── 값 칸 접기 ──
		const railBtn = modal.querySelector(".a4p-hub-railbtn");
		const rail = modal.querySelector(".a4p-hub-rail");
		check("값 칸 여닫기 단추가 넓은 창에서도 보인다", getComputedStyle(railBtn).display !== "none" && getComputedStyle(rail).display !== "none");
		if (!root.classList.contains("is-compact")) {
			const listW = ui.listEl.clientWidth;
			railBtn.click();
			await sleep(150);
			check("누르면 값 칸이 접히고 목록이 넓어진다", getComputedStyle(rail).display === "none" && ui.listEl.clientWidth > listW && plugin.session.expanded.has("rail-off"), [listW, ui.listEl.clientWidth]);
			railBtn.click();
			await sleep(150);
			check("다시 누르면 펴진다", getComputedStyle(rail).display !== "none" && !plugin.session.expanded.has("rail-off"));
		}

		// ── 접고 펴기는 왼쪽 칸만 다시 그린다 ──
		const firstRow = rows()[0];
		const result = ui.result;
		const axHead = modal.querySelector(".a4p-hub-ax.is-O .a4p-hub-ax-head .a4p-hub-ax-name");
		axHead.click();
		await sleep(150);
		check("축을 접어도 목록의 줄은 다시 짓지 않는다(조회도 하지 않는다)", rows()[0] === firstRow && ui.result === result && modal.querySelector(".a4p-hub-ax.is-O").classList.contains("is-folded"));
		modal.querySelector(".a4p-hub-ax.is-O .a4p-hub-ax-head .a4p-hub-ax-name").click();
		await sleep(150);

		// ── 줄 다시 쓰기 · 처음에는 화면에 필요한 만큼만 ──
		check("처음에는 줄을 조금만 그린다(내리면 이어 그린다)", ui.rendered >= 60 && ui.rendered < ui.sorted.length, ui.rendered);
		const el0 = rows()[0];
		const path0 = el0.dataset.path;
		ui.refresh(true);
		check("노트가 그대로면 다시 그려도 같은 줄을 쓴다", rows()[0] === el0 && rows()[0].dataset.path === path0);
		ui.listEl.scrollTop = ui.listEl.scrollHeight;
		ui.listEl.dispatchEvent(new Event("scroll"));
		await sleep(200);
		check("아래로 내리면 이어서 그린다", ui.rendered > 60, ui.rendered);
		ui.listEl.scrollTop = 0;

		// ── 점검 요약은 노트가 그대로면 다시 세지 않는다 ──
		plugin.session.healthOpen = true;
		ui.renderHealth();
		const h1 = ui.healthCache?.h;
		ui.refresh(true);
		check("점검을 열어 둔 채 다시 그려도 볼트를 다시 훑지 않는다", h1 && ui.healthCache.h === h1);
		plugin.session.healthOpen = false;
		ui.renderHealth();

		// ── ↓ : 빈 찾기 칸에서 내려오면 목록으로 ──
		// 지난번에 가리키던 줄이 남아 있을 수 있다 — 비우고 시작한다
		ui.cursor = null;
		ui.syncCursor();
		ui.inputEl.focus();
		ui.inputEl.value = "";
		key(ui.inputEl, "ArrowDown");
		await sleep(250);
		check("빈 찾기 칸에서 ↓ 를 누르면 첫 줄을 가리키고 포커스가 목록으로 넘어간다", ui.cursor === ui.sorted[0].path && document.activeElement === ui.listEl);
		const slash = key(ui.listEl, "/");
		check("목록에서 / 를 누르면 찾기 칸으로", slash.defaultPrevented && document.activeElement === ui.inputEl);

		// ── 찾기 칸의 ⌘⌫ 는 노트를 옮기지 않는다 ──
		let trashed = 0;
		const realTrash = ui.trashPaths;
		ui.trashPaths = () => trashed++;
		ui.inputEl.focus();
		key(ui.inputEl, "Backspace", { metaKey: true });
		key(ui.inputEl, "Backspace", { ctrlKey: true });
		check("빈 찾기 칸에서 ⌘⌫ 를 눌러도 휴지통으로 가지 않는다", trashed === 0);
		ui.listEl.focus();
		key(ui.listEl, "Delete");
		check("목록에서 Delete는 그대로 휴지통으로", trashed === 1);
		ui.trashPaths = realTrash;

		// ── 미리보기의 ▲ ▼ ──
		rows()[0].querySelector(".a4p-hub-title").click();
		await waitFor(() => modal.querySelectorAll(".a4p-hub-pv-stepbtn").length === 2, 4000);
		const step = () => Array.from(modal.querySelectorAll(".a4p-hub-pv-stepbtn"));
		check("미리보기 머리줄에 ▲ ▼ 가 있다", step().length === 2 && step()[0].textContent === "▲" && step()[1].textContent === "▼");
		step()[1].click();
		await waitFor(() => ui.preview.file?.path === ui.sorted[1].path, 3000);
		check("▼ 를 누르면 목록의 다음 노트가 미리보기에 뜬다", ui.cursor === ui.sorted[1].path && ui.preview.file?.path === ui.sorted[1].path);
		step()[0].click();
		await waitFor(() => ui.preview.file?.path === ui.sorted[0].path, 3000);
		check("▲ 를 누르면 앞 노트로", ui.cursor === ui.sorted[0].path && ui.preview.file?.path === ui.sorted[0].path);
		ui.preview.close();
		await sleep(200);

		// ── 줄 차림표: 여기까지 모두 고르기 · 링크 복사 ──
		navigator.clipboard.writeText = async (t) => void copied.push(t);
		// 앞서 연 차림표가 닫히는 중일 수 있다 — 걷어 내고 새로 연다(안 그러면 옛 차림표의 항목이 잡힌다)
		const menuAt = (row) => {
			document.querySelectorAll(".menu").forEach((m) => m.remove());
			row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
		};
		ui.toggleCheck(ui.sorted[1].path, false);
		menuAt(rows()[4]);
		await sleep(200);
		const until = menuItems().find((m) => m.textContent.includes("여기까지 모두 고르기"));
		check("줄을 하나 고른 뒤 다른 줄의 차림표에 「여기까지 모두 고르기」가 있다", !!until, menuItems().map((m) => m.textContent));
		until?.click();
		await sleep(200);
		check("누르면 그 사이의 줄이 모두 골라진다", ui.selected.size === 4 && [1, 2, 3, 4].every((i) => ui.selected.has(ui.sorted[i].path)), ui.selected.size);
		menuAt(rows()[2]);
		await sleep(200);
		const copyMany = menuItems().find((m) => m.textContent.includes("링크 복사"));
		check("고른 줄의 차림표에는 「고른 4개의 링크 복사」", copyMany && copyMany.textContent.includes("4개"), copyMany?.textContent);
		copyMany?.click();
		await sleep(250);
		const lines = (copied[0] ?? "").split("\n");
		check("링크 목록이 클립보드에 간다(- [[이름]] 줄마다)", lines.length === 4 && lines.every((l) => /^- \[\[.+\]\]$/.test(l)) && lines[0].includes(ui.sorted[1].name), copied[0]);
		ui.clearChecks();
		menuAt(rows()[0]);
		await sleep(200);
		const copyOne = menuItems().find((m) => m.textContent === "링크 복사");
		copyOne?.click();
		await sleep(250);
		check("노트 하나는 [[이름]] 하나", /^\[\[.+\]\]$/.test(copied[1] ?? "") && (copied[1] ?? "").includes(ui.sorted[0].name), copied[1]);
		closeMenu();

		// ── 즐겨찾기 정리 창 ──
		plugin.settings.savedViews = [
			{ name: "확인 하나", filter: { ...JSON.parse(JSON.stringify(f())), tags: ["가"] } },
			{ name: "확인 둘", filter: { ...JSON.parse(JSON.stringify(f())), tags: ["나"] } },
		];
		ui.renderFav();
		ui.manageFavorites();
		await sleep(250);
		const fav = () => document.querySelector(".modal.a4p-hub-favmodal");
		const names = () => Array.from(fav()?.querySelectorAll(".a4p-hub-favrow-name") ?? []).map((n) => n.textContent);
		check("즐겨찾기 정리 창에 담아 둔 것이 차례로 보인다", JSON.stringify(names()) === JSON.stringify(["확인 하나", "확인 둘"]), names());
		fav()?.querySelectorAll(".a4p-hub-favrow")[1].querySelectorAll(".a4p-hub-favrow-btn")[0].click();
		await waitFor(() => names()[0] === "확인 둘", 3000);
		check("「위로」를 누르면 차례가 바뀐다", JSON.stringify(plugin.settings.savedViews.map((v) => v.name)) === JSON.stringify(["확인 둘", "확인 하나"]) && names()[0] === "확인 둘", names());
		fav()?.querySelectorAll(".a4p-hub-favrow")[0].querySelectorAll(".a4p-hub-favrow-btn")[3].click();
		await waitFor(() => names().length === 1, 3000);
		check("「빼기」를 누르면 그 즐겨찾기만 빠진다", JSON.stringify(plugin.settings.savedViews.map((v) => v.name)) === JSON.stringify(["확인 하나"]));
		fav()?.querySelector(".a4p-hub-bulk-foot button")?.click();
		await sleep(200);

		// ── 줄 끝 휴지통 아이콘은 마우스를 올릴 때 그린다 ──
		const lazy = rows()[5];
		const before = !!lazy?.querySelector(".a4p-hub-rowdel svg");
		lazy?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
		check("줄 끝 휴지통 아이콘은 마우스가 올라올 때 그린다", lazy && !before && !!lazy.querySelector(".a4p-hub-rowdel svg"), rows().length);
	} finally {
		navigator.clipboard.writeText = realWrite;
		closeMenu();
		for (const m of Array.from(document.querySelectorAll(".modal.a4p-hub-help, .modal.a4p-hub-favmodal"))) m.querySelector(".a4p-hub-bulk-foot button")?.click();
		ui.preview.close?.();
		ui.selected.clear();
		ui.inputEl.value = "";
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.settings.savedViews = JSON.parse(saved.views);
		plugin.settings.recentFilters = JSON.parse(saved.recent);
		plugin.session.expanded = new Set(saved.expanded);
		plugin.session.openGroups = new Set(saved.openGroups);
		plugin.session.healthOpen = saved.health;
		plugin.history.back = saved.back;
		plugin.history.fwd = saved.fwd;
		root.classList.toggle("is-rail-off", plugin.session.expanded.has("rail-off"));
		await plugin.saveSettings(false);
		ui.reload();
		await sleep(300);
	}
	return H.done();
})()
