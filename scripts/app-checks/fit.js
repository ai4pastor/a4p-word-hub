// 가운데 칸 위쪽 묶음 — 함께 쓰인 값 · 즐겨찾기를 한 줄에 맞추기(+N) · 위쪽 높이 한도 · 목록이 늘 보이고 내려가기
(async () => {
	const { plugin, check, sleep } = H;
	await plugin.store.ensureReady();
	const saved = {
		filter: JSON.stringify(plugin.session.filter),
		expanded: Array.from(plugin.session.expanded),
		views: plugin.settings.savedViews,
		recent: plugin.settings.recentFilters,
		health: plugin.session.healthOpen,
	};
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const mid = modal.querySelector(".a4p-hub-mid");
	const top = modal.querySelector(".a4p-hub-midtop");
	const list = modal.querySelector(".a4p-hub-list");
	const f = () => plugin.session.filter;
	const visible = (el) => getComputedStyle(el).display !== "none";
	const shownKids = (line) => Array.from(line.children).filter(visible);
	const oneLine = (line) => {
		const k = shownKids(line);
		return k.length > 0 && k.every((x) => x.offsetTop <= k[0].offsetTop + k[0].offsetHeight / 2);
	};
	const coLines = () => Array.from(modal.querySelectorAll(".a4p-hub-co .a4p-hub-coline > .a4p-hub-chips"));
	const favLine = () => modal.querySelector(".a4p-hub-favs > .a4p-hub-chips");
	const moreOf = (line) => line.querySelector(":scope > .a4p-hub-more");
	const hidden = (line, sel = ".a4p-hub-chip") => Array.from(line.querySelectorAll(`:scope > ${sel}`)).filter((k) => !visible(k)).length;
	const countOk = (line, sel) => {
		const more = moreOf(line);
		const n = Number(more.dataset.extra) + hidden(line, sel);
		return n === 0 ? !visible(more) : visible(more) && more.textContent === `+${n}`;
	};
	const reload = async () => {
		ui.reload();
		await sleep(600);
	};
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [], mode: a === "D" ? "all" : "any" });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", titles: [], issue: null, scope: null });
		plugin.session.expanded.clear();
		plugin.session.healthOpen = false;
		plugin.settings.savedViews = [];
		plugin.settings.recentFilters = [];
		// 노트가 가장 많은 단계 하나 — 함께 쓰인 값이 여러 축에 넉넉히 나온다
		const byR = new Map();
		for (const r of plugin.store.index.listWord()) for (const v of r.values.R) byR.set(v, (byR.get(v) ?? 0) + 1);
		const topR = Array.from(byR.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
		if (!check("단계 값이 있는 노트가 있다", topR)) return H.done();
		f().axes.R.include = [topR];
		await reload();

		// ── 1. 자리 ──
		check("즐겨찾기 · 지금 조건 · 함께 쓰인 값 · 점검이 위쪽 묶음 안에 있다", top && ["favs", "active", "co", "health"].every((c) => top.querySelector(`:scope > .a4p-hub-${c}`)));
		check("목록은 위쪽 묶음 밖(아래)에 있다", list.parentElement === mid && !top.contains(list));

		// ── 2. 함께 쓰인 값 — 축마다 딱 한 줄 ──
		check("함께 쓰인 값이 두 축 넘게 나온다", coLines().length >= 2, coLines().length);
		check("넓은 칸: 축마다 한 줄", coLines().every(oneLine));
		check("넓은 칸: 「+N」 = 그리지 않은 값 + 숨긴 칩", coLines().every((l) => countOk(l)), coLines().map((l) => moreOf(l).textContent));
		const hiddenWide = coLines().reduce((n, l) => n + hidden(l), 0);
		mid.style.flex = "0 0 380px";
		await sleep(400);
		// 창이 숨겨져 있으면(화면 잠금 · 다른 창 뒤) 크기 변화 알림(ResizeObserver)이 오지 않는다 — 그때는 맞춤을 직접 부른다
		const unseen = document.visibilityState === "hidden";
		if (unseen) ui.fitTop();
		const hiddenNarrow = coLines().reduce((n, l) => n + hidden(l), 0);
		check("칸이 좁아지면 다시 맞춘다 — 여전히 축마다 한 줄", coLines().every(oneLine));
		check("좁은 칸에서는 더 많이 숨긴다", hiddenNarrow > hiddenWide, [hiddenWide, hiddenNarrow]);
		check("좁은 칸: 「+N」이 숨긴 만큼 늘어난다", coLines().every((l) => countOk(l)), coLines().map((l) => moreOf(l).textContent));

		// ── 3. 「+N」 = 그 축만 펼치기 ──
		const at = coLines().findIndex((l) => hidden(l) > 0);
		moreOf(coLines()[at]).click();
		await sleep(300);
		const opened = coLines()[at];
		check("「+N」을 누르면 그 축의 값이 모두 보이고 「접기」가 된다", hidden(opened) === 0 && moreOf(opened).textContent === "접기" && !oneLine(opened));
		check("다른 축은 한 줄 그대로", coLines().every((l, i) => i === at || oneLine(l)));
		moreOf(opened).click();
		await sleep(300);
		check("「접기」를 누르면 다시 한 줄", coLines().every(oneLine) && hidden(coLines()[at]) > 0);

		// ── 4. 즐겨찾기 · 최근도 한 줄 ──
		const ds = plugin.store.taxonomy.entries.D.slice(0, 5).map((e) => e.value);
		plugin.settings.recentFilters = ds.map((d) => {
			const r = JSON.parse(JSON.stringify(f()));
			r.axes.D.include = [d];
			return r;
		});
		await reload();
		const fav = favLine();
		check("최근 다섯 개를 넣어도 즐겨찾기 줄은 한 줄", fav && oneLine(fav) && hidden(fav, ".a4p-hub-fav") > 0, fav ? [shownKids(fav).length, hidden(fav, ".a4p-hub-fav")] : null);
		check("「지금 조합 담기」는 숨기지 않는다", fav && visible(fav.querySelector(".a4p-hub-fav.is-add")));
		check("즐겨찾기 줄의 「+N」 = 숨긴 칩 수", fav && countOk(fav, ".a4p-hub-fav"), fav && moreOf(fav).textContent);
		const sep = fav?.querySelector(".a4p-hub-fav-sep");
		check("「최근」 머리글만 홀로 남지 않는다", !sep || !visible(sep) || Array.from(fav.querySelectorAll(".a4p-hub-fav.is-recent")).some(visible));
		moreOf(fav).click();
		await sleep(300);
		check("「+N」을 누르면 모두 보인다", hidden(favLine(), ".a4p-hub-fav") === 0 && moreOf(favLine()).textContent === "접기");

		// ── 5. 위쪽이 아무리 커져도 목록 자리는 남는다 ──
		for (const a of ["W", "O", "R", "D"]) plugin.session.expanded.add(`co-${a}`);
		plugin.session.healthOpen = true;
		await reload();
		const h = mid.clientHeight;
		check("모두 펼치면 위쪽이 넘친다(이 확인의 전제)", top.scrollHeight > top.clientHeight + 4, [top.scrollHeight, top.clientHeight]);
		check("위쪽 묶음은 칸 높이의 45%를 넘지 않는다", top.clientHeight <= h * 0.45 + 1, [top.clientHeight, h]);
		top.scrollTop = 60;
		check("넘친 위쪽은 그 안에서 스크롤된다", top.scrollTop > 0 && getComputedStyle(top).overflowY === "auto");
		check("목록이 칸 높이의 40% 넘게 보인다", list.clientHeight >= h * 0.4, [list.clientHeight, h]);
		if (check("노트가 목록 높이보다 많다", list.scrollHeight > list.clientHeight + 100, [ui.sorted.length, list.scrollHeight, list.clientHeight])) {
			list.scrollTop = 200;
			check("목록을 아래로 내릴 수 있다", list.scrollTop >= 100, list.scrollTop);
		}
	} finally {
		mid.style.flex = "";
		plugin.settings.savedViews = saved.views;
		plugin.settings.recentFilters = saved.recent;
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.expanded = new Set(saved.expanded);
		plugin.session.healthOpen = saved.health;
		await plugin.saveSettings(false);
		H.closeHub();
	}
	return H.done();
})()
