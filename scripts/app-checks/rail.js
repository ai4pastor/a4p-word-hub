// 왼쪽 값 구역 — 대분류 ↔ 하위 값 고르기 · 접고 펴기 · 누른 줄이 자리를 지키는가 · D에서 그 자리에 펼쳐지는 「함께 쓰인 값」
// · 가운데 「함께 쓰인 값」의 축별 줄 · 즐겨찾기 줄
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	await plugin.store.ensureReady();
	const saved = {
		filter: JSON.stringify(plugin.session.filter),
		open: Array.from(plugin.session.openGroups),
		expanded: Array.from(plugin.session.expanded),
		views: plugin.settings.savedViews,
		recent: plugin.settings.recentFilters,
	};
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const rail = modal.querySelector(".a4p-hub-rail");
	// 이 확인은 화면 요소의 자리를 잰다 — 그동안 볼트의 다른 노트가 바뀌어(동기화 · 같은 볼트를 쓰는 다른 작업) 화면이 다시 그려지면
	// 붙들고 있던 요소가 바뀐다. 도는 동안에는 바깥 변화로 다시 그리지 않게 하고 끝에서 되돌린다(이 확인은 노트를 고치지 않는다)
	const realStoreChange = ui.onStoreChange;
	ui.onStoreChange = () => {};
	const f = () => plugin.session.filter;
	const tax = plugin.store.taxonomy;
	const reset = async () => {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [], mode: a === "D" ? "all" : "any" });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", issue: null, scope: null });
		plugin.session.openGroups.clear();
		plugin.session.expanded.clear();
		ui.reload();
		await sleep(500);
	};
	const rowBy = (key) => Array.from(rail.querySelectorAll("[data-key]")).find((r) => r.dataset.key === key);
	const topOf = (el) => Math.round(el.getBoundingClientRect().top);
	const keysIn = (sel) => Array.from(rail.querySelectorAll(sel)).map((r) => r.dataset.key);
	const click = async (el) => {
		el.click();
		await sleep(350);
	};
	const closeMenu = async () => {
		if (!document.querySelector(".menu")) return;
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 2, clientY: 2 }));
		await sleep(120);
		document.querySelector(".menu")?.remove();
	};
	try {
		await reset();
		// 노트가 가장 많은 대분류와 그 아래 값 둘
		const groups = tax.groups.W.filter((g) => rowBy(`m|W|${g}`));
		const group = groups.slice().sort((a, b) => (ui.result.facets.groups.get(b) ?? 0) - (ui.result.facets.groups.get(a) ?? 0))[0];
		const kids = tax.entries.W.filter((e) => e.group === group && (ui.result.uni.axes.W.get(e.value) ?? 0) > 0).map((e) => e.value);
		if (!check("시험할 대분류와 하위 값 둘이 있다", group && kids.length >= 2, { group, kids: kids.length })) return H.done();
		const gKey = `m|W|${group}`;

		// ── 1. 대분류 → 하위 값 ──
		check("처음에는 대분류가 접혀 있다", !rowBy(`m|W|${kids[0]}`) && !rowBy(gKey).closest(".a4p-hub-grp").classList.contains("is-open"));
		const railRows0 = rail.querySelectorAll(".a4p-hub-ax.is-O .a4p-hub-fv, .a4p-hub-ax.is-R .a4p-hub-fv").length;
		let top = topOf(rowBy(gKey));
		await click(rowBy(gKey));
		check("대분류를 누르면 그 영역 전체가 조건이 되고 아래가 펼쳐진다", JSON.stringify(f().axes.W.include) === JSON.stringify([group]) && rowBy(gKey).classList.contains("is-on") && !!rowBy(`m|W|${kids[0]}`), f().axes.W.include);
		check("펼쳐진 하위 값은 「전체에 들어 있음」으로 옅게 칠해진다", rowBy(`m|W|${kids[0]}`).closest(".a4p-hub-sub").classList.contains("is-covered") && !rowBy(`m|W|${kids[0]}`).classList.contains("is-on"));
		check("누른 대분류 줄이 제자리에 있다", Math.abs(topOf(rowBy(gKey)) - top) <= 1, [top, topOf(rowBy(gKey))]);
		const allCount = ui.sorted.length;

		top = topOf(rowBy(`m|W|${kids[0]}`));
		await click(rowBy(`m|W|${kids[0]}`));
		check("하위 값을 누르면 대분류는 풀리고 그 값만 남는다", JSON.stringify(f().axes.W.include) === JSON.stringify([kids[0]]) && !rowBy(gKey).classList.contains("is-on") && rowBy(`m|W|${kids[0]}`).classList.contains("is-on"), f().axes.W.include);
		check("결과도 그 값의 노트만으로 줄어든다", ui.sorted.length > 0 && ui.sorted.length < allCount && ui.sorted.every((r) => r.values.W.includes(kids[0])), [ui.sorted.length, allCount]);
		check("누른 하위 값 줄이 제자리에 있다", Math.abs(topOf(rowBy(`m|W|${kids[0]}`)) - top) <= 1, [top, topOf(rowBy(`m|W|${kids[0]}`))]);
		check("하위 값만 고른 동안 대분류 줄은 「일부 고름」 모양", rowBy(gKey).classList.contains("is-part") && !rowBy(`m|W|${kids[0]}`).closest(".a4p-hub-sub").classList.contains("is-covered"));

		await click(rowBy(`m|W|${kids[1]}`));
		check("하위 값을 하나 더 누르면 둘 다 고른다(또는)", JSON.stringify(f().axes.W.include) === JSON.stringify([kids[0], kids[1]]), f().axes.W.include);

		// ── 2. 접고 펴기 ──
		rowBy(gKey).querySelector(".a4p-hub-caret").click();
		await sleep(300);
		check("고른 값이 있어도 화살표로 접힌다", !rowBy(`m|W|${kids[0]}`) && !rowBy(gKey).closest(".a4p-hub-grp").classList.contains("is-open"));
		check("접힌 대분류 줄에 「2개 고름」이 보이고 조건은 그대로", rowBy(gKey).querySelector(".a4p-hub-fv-badge")?.textContent === "2개 고름" && f().axes.W.include.length === 2, rowBy(gKey).querySelector(".a4p-hub-fv-badge")?.textContent);
		rowBy(gKey).querySelector(".a4p-hub-caret").click();
		await sleep(300);
		check("다시 누르면 펼쳐진다", !!rowBy(`m|W|${kids[0]}`) && !rowBy(gKey).querySelector(".a4p-hub-fv-badge"));
		await click(rowBy(`m|W|${kids[0]}`));
		await click(rowBy(`m|W|${kids[1]}`));
		check("고른 값을 모두 풀어도 저절로 접히지 않는다", f().axes.W.include.length === 0 && !!rowBy(`m|W|${kids[0]}`));

		await click(rowBy(`m|W|${kids[0]}`));
		await click(rowBy(`m|W|${kids[1]}`));
		await click(rowBy(gKey));
		check("하위 값을 고른 채 대분류를 누르면 전체로 넓어지고 하위 값은 풀린다", JSON.stringify(f().axes.W.include) === JSON.stringify([group]), f().axes.W.include);

		// ── 2-1. 대분류 줄을 두 번 누르면 펼치기 / 접기만 ──
		await reset();
		const dbl = async (el) => {
			// 진짜 두 번 누르기와 같은 차례: 첫 클릭(detail 1) → 다시 그려진 줄에 둘째 클릭(detail 2)
			el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
			await sleep(120);
			rowBy(gKey).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
			await sleep(350);
		};
		await click(rowBy(`m|W|${groups.find((g) => g !== group)}`));
		const kept = JSON.stringify(f().axes);
		const keptCount = ui.sorted.length;
		ui.listEl.scrollTop = 300;
		await sleep(60);
		top = topOf(rowBy(gKey));
		await dbl(rowBy(gKey));
		check("대분류 줄을 두 번 누르면 펼쳐진다", !!rowBy(`m|W|${kids[0]}`) && rowBy(gKey).closest(".a4p-hub-grp").classList.contains("is-open"));
		check("두 번 눌러도 조건 · 결과는 그대로다(그 영역이 골라지지 않는다)", JSON.stringify(f().axes) === kept && ui.sorted.length === keptCount && !rowBy(gKey).classList.contains("is-on"), f().axes.W);
		check("보던 목록 자리도 그대로 · 누른 줄도 제자리", ui.listEl.scrollTop >= 250 && Math.abs(topOf(rowBy(gKey)) - top) <= 1, [ui.listEl.scrollTop, top, topOf(rowBy(gKey))]);
		await dbl(rowBy(gKey));
		check("다시 두 번 누르면 접힌다(조건은 그대로)", !rowBy(`m|W|${kids[0]}`) && JSON.stringify(f().axes) === kept);
		await click(rowBy(gKey));
		check("한 번 누르기는 예전처럼 그 영역을 고른다", f().axes.W.include.includes(group) && rowBy(gKey).classList.contains("is-on"));
		await dbl(rowBy(gKey));
		check("고른 대분류를 두 번 눌러도 고른 채로 접히기만 한다", f().axes.W.include.includes(group) && rowBy(gKey).classList.contains("is-on") && !rowBy(`m|W|${kids[0]}`));

		// ── 3. 줄이 들고 나지 않는다 ──
		await reset();
		const wRows = keysIn(".a4p-hub-ax.is-W .a4p-hub-fv");
		const oRows = keysIn(".a4p-hub-ax.is-O .a4p-hub-fv");
		const rRows = keysIn(".a4p-hub-ax.is-R .a4p-hub-fv");
		check("Outcome · Route 줄 수는 처음과 같다", oRows.length + rRows.length === railRows0, [oRows.length + rRows.length, railRows0]);
		const dMain = () => Array.from(rail.querySelectorAll(".a4p-hub-ax.is-D .a4p-hub-fv")).filter((r) => r.dataset.key.startsWith("m|D|") && !r.dataset.key.endsWith("|∅")).map((r) => r.dataset.key);
		const dBefore = dMain();
		if (!check("D 값 줄이 넷 이상 있다", dBefore.length >= 4, dBefore.length)) return H.done();
		const dKey = dBefore[3];
		const dValue = dKey.slice(4);
		rail.scrollTop = Math.max(0, rowBy(dKey).offsetTop - rail.offsetTop - 220);
		await sleep(80);
		top = topOf(rowBy(dKey));
		await click(rowBy(dKey));
		check("D 값을 누르면 조건에 든다", JSON.stringify(f().axes.D.include) === JSON.stringify([dValue]), f().axes.D.include);
		check("누른 D 줄이 제자리에 있다(위로 딸려 올라가지 않는다)", Math.abs(topOf(rowBy(dKey)) - top) <= 1, [top, topOf(rowBy(dKey))]);
		check("D 목록의 차례가 그대로다(고른 값이 맨 위로 올라가지 않는다)", JSON.stringify(dMain()) === JSON.stringify(dBefore), { before: dBefore.slice(0, 5), after: dMain().slice(0, 5) });
		check("World · Outcome · Route의 줄이 사라지지 않는다", JSON.stringify(keysIn(".a4p-hub-ax.is-W .a4p-hub-fv")) === JSON.stringify(wRows) && JSON.stringify(keysIn(".a4p-hub-ax.is-O .a4p-hub-fv")) === JSON.stringify(oRows) && JSON.stringify(keysIn(".a4p-hub-ax.is-R .a4p-hub-fv")) === JSON.stringify(rRows));
		const zeroRows = Array.from(rail.querySelectorAll(".a4p-hub-fv.is-zero"));
		check("노트가 0이 된 줄은 흐려진다(숫자 0 · 사라지지 않음)", zeroRows.every((r) => r.querySelector(".a4p-hub-fv-n").textContent === "0" && Number(getComputedStyle(r).opacity) < 0.6), zeroRows.length);

		// ── 4. 그 자리 바로 아래에 함께 쓰인 값 ──
		const sub = rowBy(dKey).nextElementSibling;
		if (check("누른 D 줄 바로 아래에 「함께 쓰인 값」이 펼쳐진다", sub?.classList.contains("a4p-hub-sub") && sub.classList.contains("is-co") && sub.querySelector(".a4p-hub-sub-head")?.textContent.includes("함께 쓰인 값"), sub?.className)) {
			const subRows = Array.from(sub.querySelectorAll(".a4p-hub-fv"));
			const nums = subRows.map((r) => Number(r.querySelector(".a4p-hub-fv-n").textContent.replace(/,/g, "")));
			check("펼친 값은 많은 순이고, 숫자는 누르면 나올 노트 수", subRows.length > 0 && nums.every((n, i) => n > 0 && (i === 0 || nums[i - 1] >= n)), nums);
			const pickKey = subRows[Math.min(1, subRows.length - 1)].dataset.key;
			const expectN = nums[Math.min(1, subRows.length - 1)];
			top = topOf(rowBy(pickKey));
			await click(rowBy(pickKey));
			check("펼친 값을 누르면 「모두」로 더 좁혀진다", f().axes.D.include.length === 2 && f().axes.D.include[0] === dValue && ui.sorted.length === expectN, [f().axes.D.include, ui.sorted.length, expectN]);
			check("누른 줄이 제자리에 켜진 채 남는다", rowBy(pickKey)?.classList.contains("is-on") && Math.abs(topOf(rowBy(pickKey)) - top) <= 1, [top, rowBy(pickKey) && topOf(rowBy(pickKey))]);
			check("처음 고른 값 아래에 그대로 펼쳐져 있다", rowBy(dKey).nextElementSibling === rowBy(pickKey).closest(".a4p-hub-sub") && JSON.stringify(dMain()) === JSON.stringify(dBefore));
			await click(rowBy(pickKey));
			check("다시 누르면 그 값만 풀린다", JSON.stringify(f().axes.D.include) === JSON.stringify([dValue]));
		}
		// 「또는」으로 바꾸면 좁히는 것이 아니라 펼친 목록이 없다
		rail.querySelector(".a4p-hub-ax.is-D .a4p-hub-mode:not(.a4p-hub-newval)").click();
		await sleep(350);
		check("「또는」에서는 펼친 목록이 없고 차례는 그대로", f().axes.D.mode === "any" && !rail.querySelector(".a4p-hub-sub.is-co") && JSON.stringify(dMain()) === JSON.stringify(dBefore));

		// ── 5. 「더 보기」로 펼친 안쪽 칸도 자리를 지킨다 ──
		await reset();
		const moreBtn = Array.from(rail.querySelectorAll(".a4p-hub-ax.is-D .a4p-hub-more")).find((m) => m.textContent.startsWith("더 보기"));
		if (check("D에 「더 보기」가 있다", moreBtn)) {
			moreBtn.click();
			await sleep(300);
			const box = rail.querySelector(".a4p-hub-ax.is-D .a4p-hub-scroll");
			box.scrollTop = 260;
			await sleep(80);
			const inBox = Array.from(box.querySelectorAll(".a4p-hub-fv")).find((r) => r.getBoundingClientRect().top > box.getBoundingClientRect().top + 60);
			const key = inBox.dataset.key;
			top = topOf(inBox);
			await click(inBox);
			const box2 = rail.querySelector(".a4p-hub-ax.is-D .a4p-hub-scroll");
			check("안쪽 칸에서 값을 눌러도 맨 위로 돌아가지 않고 누른 줄이 제자리", box2.scrollTop > 100 && Math.abs(topOf(rowBy(key)) - top) <= 1, [box2.scrollTop, top, topOf(rowBy(key))]);
		}

		// ── 6. 태그 · 연도도 차례를 지킨다 ──
		await reset();
		const tagKeys = () => keysIn(".a4p-hub-ax.is-more .a4p-hub-fv").filter((k) => k.startsWith("m|tags|"));
		const tagsBefore = tagKeys();
		if (tagsBefore.length >= 3) {
			rail.scrollTop = rail.scrollHeight;
			await sleep(80);
			top = topOf(rowBy(tagsBefore[2]));
			await click(rowBy(tagsBefore[2]));
			check("태그를 눌러도 차례가 그대로고 누른 줄이 제자리", JSON.stringify(tagKeys()) === JSON.stringify(tagsBefore) && rowBy(tagsBefore[2]).classList.contains("is-on") && Math.abs(topOf(rowBy(tagsBefore[2])) - top) <= 1, [top, topOf(rowBy(tagsBefore[2]))]);
		}

		// ── 7. 가운데 「함께 쓰인 값」 — 축마다 한 줄 ──
		await reset();
		await click(rowBy(`m|W|${group}`));
		const lines = Array.from(modal.querySelectorAll(".a4p-hub-co .a4p-hub-coline"));
		const axesShown = lines.map((l) => ["W", "O", "R", "D"].find((a) => l.classList.contains(`is-${a}`)));
		check("함께 쓰인 값이 축마다 한 줄로 갈린다(W · O · R · D 차례)", lines.length >= 2 && JSON.stringify(axesShown) === JSON.stringify(["W", "O", "R", "D"].filter((a) => axesShown.includes(a))), axesShown);
		check("줄마다 그 축의 값만 든다", lines.every((l, i) => Array.from(l.querySelectorAll(".a4p-hub-chip")).every((c) => c.classList.contains(`is-${axesShown[i]}`))));
		check("줄 안에서는 많은 순", lines.every((l) => {
			const n = Array.from(l.querySelectorAll(".a4p-hub-chip-n")).map((x) => Number(x.textContent.replace(/,/g, "")));
			return n.every((v, i) => i === 0 || n[i - 1] >= v);
		}));
		const names = lines.map((l) => l.querySelector(".a4p-hub-coaxis"));
		check("축 이름 칸의 폭이 같아 칩이 같은 자리에서 시작한다", new Set(lines.map((l) => Math.round(l.querySelector(".a4p-hub-chips").getBoundingClientRect().left))).size === 1 && names.every((n) => n.textContent.length > 1));
		const dLine = lines[axesShown.indexOf("D")];
		const dChip = dLine?.querySelector(".a4p-hub-chip-label");
		if (dChip) {
			const label = dChip.textContent;
			dChip.click();
			await sleep(350);
			check("칩을 누르면 조건에 더해진다", f().axes.D.include.length === 1 && f().axes.W.include.length === 1, [label, f().axes.D.include]);
		}

		// ── 8. 즐겨찾기 ──
		plugin.settings.savedViews = [];
		plugin.settings.recentFilters = [];
		ui.renderFav();
		const favs = () => Array.from(modal.querySelectorAll(".a4p-hub-favs .a4p-hub-fav:not(.is-add):not(.is-recent)"));
		const addBtn = modal.querySelector(".a4p-hub-favs .a4p-hub-fav.is-add");
		const comboKey = JSON.stringify(f().axes);
		if (check("조건이 걸려 있으면 맨 위에 「지금 조합 담기」가 보인다", addBtn && modal.querySelector(".a4p-hub-favs").nextElementSibling?.classList.contains("a4p-hub-active"))) {
			addBtn.click();
			const nm = await waitFor(() => document.querySelector(".modal.a4p-hub-name"), 3000);
			if (check("누르면 이름을 묻는다(조합을 풀어 쓴 이름이 들어 있다)", nm && nm.querySelector("input").value.length > 0, nm?.querySelector("input").value)) {
				const input = nm.querySelector("input");
				input.value = "확인용 조합";
				input.dispatchEvent(new Event("input", { bubbles: true }));
				await sleep(60);
				nm.querySelector(".mod-cta").click();
				await waitFor(() => favs().length === 1, 3000);
				check("즐겨찾기 줄에 담기고, 지금 조합이라 켜진 모양", favs().length === 1 && favs()[0].querySelector(".a4p-hub-fav-name").textContent === "확인용 조합" && favs()[0].classList.contains("is-on") && !modal.querySelector(".a4p-hub-fav.is-add"));
				check("data.json에 남는다(예전 「저장한 보기」 자리)", plugin.settings.savedViews.length === 1 && plugin.settings.savedViews[0].name === "확인용 조합");
			}
			await H.closeModals();
			favs()[0]?.click();
			await sleep(400);
			check("켜진 즐겨찾기를 다시 누르면 조건이 지워진다", f().axes.W.include.length === 0 && f().axes.D.include.length === 0 && favs()[0] && !favs()[0].classList.contains("is-on"));
			check("조건이 비면 「지금 조합 담기」는 없다", !modal.querySelector(".a4p-hub-fav.is-add"));
			favs()[0]?.click();
			await sleep(500);
			check("즐겨찾기를 누르면 그 조합이 한 번에 걸린다", JSON.stringify(f().axes) === comboKey && favs()[0]?.classList.contains("is-on"), f().axes);
			check("조합에 든 World 값이 보이게 그 대분류가 펼쳐진다", !!rowBy(`m|W|${group}`)?.closest(".a4p-hub-grp").classList.contains("is-open"));

			favs()[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }));
			const menu = await waitFor(() => document.querySelector(".menu"), 3000);
			const titles = menu ? Array.from(menu.querySelectorAll(".menu-item-title")).map((t) => t.textContent) : [];
			check("우클릭하면 이름 바꾸기 · 바꿔 담기 · 옮기기 · 빼기", ["이름 바꾸기…", "지금 조합으로 바꿔 담기", "앞으로 옮기기", "뒤로 옮기기", "즐겨찾기에서 빼기"].every((t) => titles.includes(t)), titles);
			const remove = menu && Array.from(menu.querySelectorAll(".menu-item")).find((i) => i.textContent.includes("즐겨찾기에서 빼기"));
			remove?.click();
			await waitFor(() => plugin.settings.savedViews.length === 0 && favs().length === 0 && modal.querySelector(".a4p-hub-fav.is-add"), 3000);
			check("빼면 줄에서 없어지고(조건은 그대로) 다시 담을 수 있다", plugin.settings.savedViews.length === 0 && favs().length === 0 && JSON.stringify(f().axes) === comboKey && !!modal.querySelector(".a4p-hub-fav.is-add"));
			await closeMenu();
		}
	} finally {
		ui.onStoreChange = realStoreChange;
		await closeMenu();
		await H.closeModals();
		plugin.settings.savedViews = saved.views;
		plugin.settings.recentFilters = saved.recent;
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.openGroups = new Set(saved.open);
		plugin.session.expanded = new Set(saved.expanded);
		await plugin.saveSettings(false);
		H.closeHub();
	}
	return H.done();
})()
