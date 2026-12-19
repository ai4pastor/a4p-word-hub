// 조건 뒤로 / 앞으로 · 최근 조합 · 축 통째로 접기 · 칸 이름을 눌러 줄 세우기
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	await plugin.store.ensureReady();
	const saved = {
		filter: JSON.stringify(plugin.session.filter),
		open: Array.from(plugin.session.openGroups),
		expanded: Array.from(plugin.session.expanded),
		views: plugin.settings.savedViews,
		recent: plugin.settings.recentFilters,
		sort: plugin.session.sort,
		reverse: plugin.session.sortReverse,
		detail: plugin.session.detail,
	};
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const rail = modal.querySelector(".a4p-hub-rail");
	const f = () => plugin.session.filter;
	const key = () => JSON.stringify(f().axes) + f().text;
	const rowBy = (k) => Array.from(rail.querySelectorAll("[data-key]")).find((r) => r.dataset.key === k);
	const click = async (el) => {
		el.click();
		await sleep(380);
	};
	const nav = () => Array.from(modal.querySelectorAll(".a4p-hub-top .a4p-hub-nav"));
	const closeMenu = async () => {
		if (!document.querySelector(".menu")) return;
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 2, clientY: 2 }));
		await sleep(120);
		document.querySelector(".menu")?.remove();
	};
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [], mode: a === "D" ? "all" : "any" });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", issue: null, scope: null });
		plugin.session.openGroups.clear();
		plugin.session.expanded.clear();
		plugin.session.sort = "date";
		plugin.session.sortReverse = false;
		plugin.session.detail = true;
		plugin.settings.savedViews = [];
		plugin.settings.recentFilters = [];
		plugin.history.back = [];
		plugin.history.fwd = [];
		ui.reload();
		await sleep(600);

		// ── 1. 조건 뒤로 / 앞으로 ──
		const [back, fwd] = nav();
		check("위쪽에 ← → 단추가 있고 처음에는 둘 다 꺼져 있다", back && fwd && back.disabled && fwd.disabled);
		const k0 = key();
		const oRows = Array.from(rail.querySelectorAll(".a4p-hub-ax.is-O .a4p-hub-fv:not(.is-none)")).filter((r) => !r.classList.contains("is-zero"));
		await click(oRows[0]);
		const k1 = key();
		const rRow = Array.from(rail.querySelectorAll(".a4p-hub-ax.is-R .a4p-hub-fv:not(.is-none):not(.is-zero)"))[0];
		await click(rRow);
		const k2 = key();
		check("값을 고르면 ←가 켜지고, 올리면 돌아갈 조건이 적혀 있다", !nav()[0].disabled && nav()[1].disabled && nav()[0].title.includes("조건 뒤로") && k0 !== k1 && k1 !== k2, nav()[0].title);
		await click(nav()[0]);
		check("←를 누르면 한 걸음 전 조건으로", key() === k1 && !nav()[1].disabled, [key() === k1]);
		ui.listEl.dispatchEvent(new KeyboardEvent("keydown", { key: "[", code: "BracketLeft", metaKey: true, bubbles: true, cancelable: true }));
		await sleep(380);
		check("⌘[ 로도 뒤로 — 처음 조건까지 가면 ←가 꺼진다", key() === k0 && nav()[0].disabled);
		await click(nav()[1]);
		await click(nav()[1]);
		check("→를 누르면 다시 앞으로", key() === k2 && nav()[1].disabled);
		await click(nav()[0]);
		await click(Array.from(rail.querySelectorAll(".a4p-hub-ax.is-R .a4p-hub-fv:not(.is-none):not(.is-zero)"))[1] ?? rRow);
		check("뒤로 간 뒤 다른 값을 고르면 앞으로 갈 곳은 지워진다", nav()[1].disabled && !nav()[0].disabled);

		// 찾기 칸에 글자를 치는 동안은 한 번만 쌓인다
		const depth = plugin.history.back.length;
		for (const t of ["ㄱ", "기", "기도"]) {
			ui.inputEl.value = t;
			ui.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
			await sleep(260);
		}
		check("찾기 칸에 글자를 치는 동안은 한 번만 쌓인다", f().text === "기도" && plugin.history.back.length === depth + 1, [plugin.history.back.length, depth]);
		await click(nav()[0]);
		check("←를 누르면 찾기 칸의 글자도 함께 돌아온다", f().text === "" && ui.inputEl.value === "");

		// 대분류 두 번 누르기는 조건을 바꾼 것이 아니다
		const g = rail.querySelector(".a4p-hub-ax.is-W .a4p-hub-fv.is-group");
		const gKey = g.dataset.key;
		const d0 = plugin.history.back.length;
		g.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
		await sleep(120);
		rowBy(gKey).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
		await sleep(380);
		check("대분류를 두 번 눌러 펼친 것은 「뒤로」에 쌓이지 않는다", plugin.history.back.length === d0, [plugin.history.back.length, d0]);

		// ── 2. 최근 조합 ──
		check("노트를 들여다보기 전에는 「최근」이 없다", plugin.settings.recentFilters.length === 0 && !modal.querySelector(".a4p-hub-fav.is-recent"));
		const combo = key();
		modal.querySelector(".a4p-hub-row .a4p-hub-title").click();
		await waitFor(() => modal.querySelector(".a4p-hub-fav.is-recent"), 3000);
		const recent = () => Array.from(modal.querySelectorAll(".a4p-hub-favs .a4p-hub-fav.is-recent"));
		check("줄을 눌러 노트를 보면 그 조합이 「최근」에 남는다(지금 조합이라 켜진 모양)", recent().length === 1 && recent()[0].classList.contains("is-on") && modal.querySelector(".a4p-hub-fav-sep")?.textContent === "최근", recent().map((r) => r.textContent));
		ui.preview.close?.();
		await click(nav()[0]);
		check("조건이 달라지면 「최근」 칩은 남고 꺼진 모양", recent().length === 1 && !recent()[0].classList.contains("is-on") && key() !== combo);
		await click(recent()[0]);
		check("「최근」 칩을 누르면 그 조합이 한 번에 걸린다", key() === combo && recent()[0].classList.contains("is-on"));
		recent()[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }));
		const menu = await waitFor(() => document.querySelector(".menu"), 3000);
		const titles = menu ? Array.from(menu.querySelectorAll(".menu-item-title")).map((t) => t.textContent) : [];
		check("우클릭하면 즐겨찾기에 담기 · 최근에서 빼기", titles.includes("즐겨찾기에 담기…") && titles.includes("최근에서 빼기"), titles);
		Array.from(menu?.querySelectorAll(".menu-item") ?? []).find((i) => i.textContent.includes("즐겨찾기에 담기"))?.click();
		const nm = await waitFor(() => document.querySelector(".modal.a4p-hub-name"), 3000);
		if (check("「즐겨찾기에 담기」를 누르면 이름을 묻는다", nm)) {
			const input = nm.querySelector("input");
			input.value = "확인용 최근";
			input.dispatchEvent(new Event("input", { bubbles: true }));
			await sleep(60);
			nm.querySelector(".mod-cta").click();
			await waitFor(() => plugin.settings.savedViews.length === 1 && recent().length === 0, 3000);
			check("담으면 즐겨찾기로 옮겨 가고 「최근」에서는 빠진다", plugin.settings.savedViews.length === 1 && plugin.settings.recentFilters.length === 0 && recent().length === 0);
		}
		await closeMenu();
		await H.closeModals();

		// ── 3. 축 통째로 접기 ──
		const sec = (a) => rail.querySelector(`.a4p-hub-ax.is-${a}`);
		const picked = f().axes.O.include.length + f().axes.O.exclude.length;
		const rowsO = sec("O").querySelectorAll(".a4p-hub-fv").length;
		const dTop0 = Math.round(sec("D").getBoundingClientRect().top);
		sec("O").querySelector(".a4p-hub-ax-name").click();
		await sleep(350);
		check("축 이름을 누르면 그 축이 한 줄로 접힌다", sec("O").classList.contains("is-folded") && sec("O").querySelectorAll(".a4p-hub-fv").length === 0 && rowsO > 0);
		check("접힌 줄에 그 축에서 고른 값 수가 보이고 조건은 그대로", picked === 0 || sec("O").querySelector(".a4p-hub-ax-head .a4p-hub-fv-badge")?.textContent === `${picked}개 고름`, [picked, sec("O").querySelector(".a4p-hub-fv-badge")?.textContent]);
		check("아래 축이 그만큼 올라온다", Math.round(sec("D").getBoundingClientRect().top) < dTop0);
		check("접어 둔 것을 기억한다(다시 열어도 그대로)", plugin.session.expanded.has("ax-off-O"));
		sec("O").querySelector(".a4p-hub-ax-name").click();
		await sleep(350);
		check("다시 누르면 펴진다", !sec("O").classList.contains("is-folded") && sec("O").querySelectorAll(".a4p-hub-fv").length === rowsO);
		const more = rail.querySelector(".a4p-hub-ax.is-more");
		more.querySelector(".a4p-hub-ax-name").click();
		await sleep(350);
		check("「더 좁히기」도 접힌다", rail.querySelector(".a4p-hub-ax.is-more").classList.contains("is-folded") && !rail.querySelector(".a4p-hub-ax.is-more .a4p-hub-fv"));
		rail.querySelector(".a4p-hub-ax.is-more .a4p-hub-ax-name").click();
		await sleep(350);

		// ── 4. 칸 이름을 눌러 줄 세우기 ──
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [] });
		ui.reload();
		await sleep(600);
		const head = () => modal.querySelector(".a4p-hub-list .a4p-hub-colhead");
		const colOf = (k) => head().querySelector(`[data-sort="${k}"]`);
		check("줄 세울 수 있는 칸: 날짜 · 영역 · 제목 · 폴더 · 단계 — 지금은 날짜에 표시", ["date", "world", "name", "folder", "route"].every((k) => colOf(k)) && colOf("date").classList.contains("is-sorted") && colOf("date").dataset.dir === "down" && colOf("date").textContent === "날짜");
		colOf("folder").click();
		await sleep(450);
		const parents = ui.sorted.slice(0, 300).map((r) => r.path.slice(0, Math.max(0, r.path.lastIndexOf("/"))));
		const collator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
		check("「폴더」를 누르면 폴더별로 모인다", plugin.session.sort === "folder" && parents.every((p, i) => i === 0 || collator.compare(parents[i - 1], p) <= 0) && colOf("folder").classList.contains("is-sorted"), parents.slice(0, 3));
		check("위쪽 정렬 상자도 함께 바뀐다", modal.querySelector(".a4p-hub-sort").value === "folder");
		const firstPath = ui.sorted[0].path;
		colOf("folder").click();
		await sleep(450);
		check("같은 칸을 한 번 더 누르면 거꾸로(표시가 ↑)", plugin.session.sortReverse === true && ui.sorted[ui.sorted.length - 1].path === firstPath && colOf("folder").dataset.dir === "up");
		colOf("route").click();
		await sleep(450);
		const order = plugin.store.taxonomy.entries.R.map((e) => e.value);
		const ranks = ui.sorted.slice(0, 400).map((r) => (r.values.R.length === 0 ? 99 : Math.max(0, order.indexOf(r.values.R[0]))));
		check("「단계」를 누르면 일의 차례대로(거꾸로는 풀린다)", plugin.session.sort === "route" && plugin.session.sortReverse === false && ranks.every((n, i) => i === 0 || ranks[i - 1] <= n), ranks.slice(0, 5));
		const sel = modal.querySelector(".a4p-hub-sort");
		sel.value = "date";
		sel.dispatchEvent(new Event("change", { bubbles: true }));
		await sleep(450);
		check("정렬 상자에서 고르면 칸 표시도 따라온다", colOf("date").classList.contains("is-sorted") && !colOf("route").classList.contains("is-sorted"));
	} finally {
		await closeMenu();
		await H.closeModals();
		plugin.settings.savedViews = saved.views;
		plugin.settings.recentFilters = saved.recent;
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.openGroups = new Set(saved.open);
		plugin.session.expanded = new Set(saved.expanded);
		plugin.session.sort = saved.sort;
		plugin.session.sortReverse = saved.reverse;
		plugin.session.detail = saved.detail;
		plugin.history.back = [];
		plugin.history.fwd = [];
		await plugin.saveSettings(false);
		H.closeHub();
	}
	return H.done();
})()
