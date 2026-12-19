// 주제(D)를 속성값 대시보드의 소제목대로 묶어 보이기 — 왼쪽 칸의 묶음 줄 · 위쪽 「많이 쓰인 값」 · 고르기 창
// 시험용 대시보드 노트를 하나 만들어 쓰고, 끝나면 휴지통으로 보낸다(영구 삭제 아님).
(async () => {
	const { plugin, check, waitFor, sleep, DIR } = H;
	await plugin.store.ensureReady();
	const dash = `${DIR}/허브 확인용 주제 묶음 대시보드.md`;
	const saved = {
		dash: plugin.settings.dashboardNote,
		filter: JSON.stringify(plugin.session.filter),
		open: Array.from(plugin.session.openGroups),
		expanded: Array.from(plugin.session.expanded),
	};
	const trashIfAny = async (path) => {
		const f = app.vault.getAbstractFileByPath(path);
		if (f) await app.vault.trash(f, true);
	};
	const ready = () => waitFor(() => plugin.store.state === "ready", 20000);
	// 많이 쓰인 주제 12개를 세 묶음으로 나눠 적는다(쓰인 수 순서와 일부러 다르게)
	const use = new Map();
	for (const r of plugin.store.index.listWord()) for (const v of r.values.D) use.set(v, (use.get(v) ?? 0) + 1);
	const known = plugin.store.taxonomy.entries.D.map((e) => e.value).filter((v) => (use.get(v) ?? 0) > 0).sort((a, b) => use.get(b) - use.get(a));
	if (!check("시험할 주제 값이 12개 이상 있다", known.length >= 14, known.length)) return H.done();
	const G = { 가묶음: [known[5], known[0], known[8], known[11]], 나묶음: [known[3], known[1], known[9], known[6]], 다묶음: [known[10], known[2], known[7], known[4]] };
	const text = ["# 확인용", "", "## ✝️ D — Doctrine", "", ...Object.entries(G).flatMap(([name, vals]) => [`### ${name}`, "", vals.map((v) => `[[${v}]]`).join(" · "), ""])].join("\n");
	let ui;
	const closeMenu = async () => {
		if (!document.querySelector(".menu")) return;
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 2, clientY: 2 }));
		await sleep(120);
		document.querySelector(".menu")?.remove();
	};
	try {
		await trashIfAny(dash);
		await app.vault.create(dash, text);
		await sleep(400);
		plugin.settings.dashboardNote = dash;
		await plugin.saveSettings(true);
		await ready();
		ui = await H.openHub();
		await ready();
		const modal = document.querySelector(".a4p-hub-modal");
		const rail = modal.querySelector(".a4p-hub-rail");
		const f = () => plugin.session.filter;
		const reset = async () => {
			for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [], mode: a === "D" ? "all" : "any" });
			Object.assign(f(), { tags: [], folders: [], years: [], text: "", issue: null, scope: null });
			plugin.session.openGroups.clear();
			plugin.session.expanded.clear();
			ui.reload();
			await sleep(600);
		};
		const rowBy = (key) => Array.from(rail.querySelectorAll("[data-key]")).find((r) => r.dataset.key === key);
		const topOf = (el) => Math.round(el.getBoundingClientRect().top);
		const click = async (el) => {
			el.click();
			await sleep(380);
		};
		const dSec = () => rail.querySelector(".a4p-hub-ax.is-D");
		await reset();

		const tax = plugin.store.taxonomy;
		check("대시보드의 소제목이 주제 묶음이 된다(적힌 순서)", JSON.stringify(tax.groups.D) === JSON.stringify(Object.keys(G)), tax.groups.D);
		check("묶음 안 값의 차례도 대시보드에 적힌 순서", JSON.stringify(tax.entries.D.filter((e) => e.group === "가묶음").map((e) => e.value)) === JSON.stringify(G.가묶음));
		const groupRows = Array.from(dSec().querySelectorAll(".a4p-hub-fv.is-group:not(.is-rest)"));
		check("왼쪽 주제 칸에 묶음 줄이 셋 — World 대분류와 같은 모양", JSON.stringify(groupRows.map((r) => r.querySelector(".a4p-hub-fv-label").textContent)) === JSON.stringify(Object.keys(G)) && groupRows.every((r) => r.querySelector(".a4p-hub-caret")));
		check("묶음 줄에는 값 관리 「⋯」가 없다(값 노트가 없는 이름뿐인 묶음)", groupRows.every((r) => !r.querySelector(".a4p-hub-fv-more")));
		const restRow = dSec().querySelector(".a4p-hub-fv.is-group.is-rest");
		check("대시보드에 안 적힌 값은 「그 밖」 한 줄로 접혀 있다", restRow && restRow.textContent.includes("그 밖"));
		const topRows = Array.from(dSec().querySelectorAll(".a4p-hub-topbox .a4p-hub-fv"));
		const topNums = topRows.map((r) => Number(r.querySelector(".a4p-hub-fv-n").textContent.replace(/,/g, "")));
		check("맨 위에 「많이 쓰인 값」 지름길(여섯 개까지 · 많은 순)", topRows.length > 0 && topRows.length <= 6 && topNums.every((n, i) => i === 0 || topNums[i - 1] >= n) && topRows.every((r) => r.dataset.key.startsWith("t|D|")), topNums);

		// ── 묶음 고르기 ──
		const gKey = "m|D|가묶음";
		const gN = Number(rowBy(gKey).querySelector(".a4p-hub-fv-n").textContent.replace(/,/g, ""));
		let top = topOf(rowBy(gKey));
		await click(rowBy(gKey));
		check("묶음을 누르면 그 묶음 전체가 조건이 되고 아래가 펼쳐진다", JSON.stringify(f().axes.D.include) === JSON.stringify(["가묶음"]) && rowBy(gKey).classList.contains("is-on") && !!rowBy(`m|D|${G.가묶음[0]}`));
		check("결과 = 그 묶음의 값을 하나라도 가진 노트(줄의 숫자와 같다)", ui.sorted.length === gN && ui.sorted.every((r) => r.values.D.some((v) => G.가묶음.includes(v))), [ui.sorted.length, gN]);
		check("누른 묶음 줄이 제자리", Math.abs(topOf(rowBy(gKey)) - top) <= 1, [top, topOf(rowBy(gKey))]);
		check("지금 조건 칩에 묶음 이름이 보인다", Array.from(modal.querySelectorAll(".a4p-hub-active .a4p-hub-chip-label")).some((c) => c.textContent === "가묶음"));
		const kid = `m|D|${G.가묶음[1]}`;
		top = topOf(rowBy(kid));
		await click(rowBy(kid));
		check("하위 값을 누르면 묶음은 풀리고 그 값만 남는다", JSON.stringify(f().axes.D.include) === JSON.stringify([G.가묶음[1]]) && !rowBy(gKey).classList.contains("is-on") && rowBy(gKey).classList.contains("is-part"));
		check("누른 값 줄이 제자리 · 그 줄 바로 아래에 「함께 쓰인 값」", Math.abs(topOf(rowBy(kid)) - top) <= 1 && rowBy(kid).nextElementSibling?.classList.contains("is-co"), [top, topOf(rowBy(kid))]);

		// ── 두 번 누르기 = 펼치기 / 접기만 ──
		await reset();
		const before = JSON.stringify(f().axes);
		rowBy(gKey).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
		await sleep(120);
		rowBy(gKey).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
		await sleep(380);
		check("묶음 줄을 두 번 누르면 조건은 그대로 두고 펼쳐지기만 한다", JSON.stringify(f().axes) === before && !!rowBy(`m|D|${G.가묶음[0]}`) && !rowBy(gKey).classList.contains("is-on"));

		// ── 위쪽 지름길에서 누르면 그 자리 아래에 편다 ──
		await reset();
		const tKey = dSec().querySelector(".a4p-hub-topbox .a4p-hub-fv").dataset.key;
		const tValue = tKey.slice(4);
		top = topOf(rowBy(tKey));
		await click(rowBy(tKey));
		check("「많이 쓰인 값」에서 누르면 조건에 들고 제자리에 켜진다", JSON.stringify(f().axes.D.include) === JSON.stringify([tValue]) && rowBy(tKey).classList.contains("is-on") && Math.abs(topOf(rowBy(tKey)) - top) <= 1, [top, topOf(rowBy(tKey))]);
		check("누른 그 자리 바로 아래에 「함께 쓰인 값」이 펼쳐진다(묶음 안이 아니라)", rowBy(tKey).nextElementSibling?.classList.contains("is-co") && dSec().querySelectorAll(".a4p-hub-sub.is-co").length === 1);
		const tGroup = tax.byValue.D.get(tValue)?.group;
		check("그 값이 든 묶음도 펼쳐져 묶음 안에서도 켜져 보인다", !tGroup || rowBy(`m|D|${tValue}`)?.classList.contains("is-on"), tGroup);

		// ── 묶음 줄 우클릭 ──
		await reset();
		rowBy(gKey).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 300 }));
		const menu = await waitFor(() => document.querySelector(".menu"), 3000);
		const titles = menu ? Array.from(menu.querySelectorAll(".menu-item-title")).map((t) => t.textContent) : [];
		check("묶음 줄의 차림표에는 보기 항목만 있다(이름 바꾸기 · 값 노트 만들기 없음)", titles.includes("빼고 보기") && titles.includes("이 값만 보기") && !titles.some((t) => t.includes("값 노트") || t.includes("이름 바꾸기") || t.includes("바꾸기…")), titles);
		await closeMenu();

		// ── 고르기 창도 같은 묶음 ──
		plugin.actions.bulkAdd(ui.sorted.slice(0, 2));
		const mp = await waitFor(() => document.querySelector(".modal.a4p-hub-multi .a4p-hub-mp-row") && document.querySelector(".modal.a4p-hub-multi"), 3000);
		if (check("「값 더하기」 창이 뜬다", mp)) {
			const subs = Array.from(mp.querySelectorAll(".a4p-hub-pick-sub.is-D")).map((s) => s.textContent);
			check("주제가 대시보드의 묶음 아래에 모인다(그 밖은 맨 끝)", JSON.stringify(subs.slice(0, 3)) === JSON.stringify(Object.keys(G)) && subs[subs.length - 1] === "그 밖", subs);
		}
		await H.closeModals();

		// ── 대시보드를 비우면 예전처럼 한 목록 ──
		plugin.settings.dashboardNote = "";
		await plugin.saveSettings(true);
		await ready();
		await sleep(700);
		check("대시보드를 비우면 묶음 없이 한 목록으로 돌아간다", plugin.store.taxonomy.groups.D.length === 0 && !rail.querySelector(".a4p-hub-ax.is-D .a4p-hub-fv.is-group") && !rail.querySelector(".a4p-hub-topbox") && rail.querySelectorAll(".a4p-hub-ax.is-D .a4p-hub-fv").length > 3);
	} finally {
		await closeMenu();
		await H.closeModals();
		plugin.settings.dashboardNote = saved.dash;
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.openGroups = new Set(saved.open);
		plugin.session.expanded = new Set(saved.expanded);
		await plugin.saveSettings(true);
		await trashIfAny(dash);
		await ready();
		H.closeHub();
	}
	check("끝난 뒤 설정은 원래대로", plugin.settings.dashboardNote === saved.dash, plugin.settings.dashboardNote);
	return H.done();
})()
