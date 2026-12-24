// 속성값 대시보드 — 설정에서 노트를 고르면 그 목록을 기준으로 「대시보드에 없는 값」을 점검에서 가려 본다
// 시험용 대시보드 노트를 하나 만들어 쓰고, 끝나면 휴지통으로 보낸다(영구 삭제 아님).
(async () => {
	const { plugin, check, note, waitFor, sleep, DIR } = H;
	if (!(await H.ready(["분류 B 값 있음"]))) return H.done();
	const dash = `${DIR}/허브 확인용 대시보드.md`;
	const dashMoved = `${DIR}/허브 확인용 대시보드 옮김.md`;
	const saved = plugin.settings.dashboardNote;
	const savedFilter = JSON.stringify(plugin.session.filter);
	const savedHealth = plugin.session.healthOpen;
	const B = note("분류 B 값 있음");
	// 시험 노트 B의 값: 📩 203 대예배 설교 · 📝완료 · 🔖은혜 · 🔖십자가 → 대시보드에서 🔖은혜만 뺀다
	const text = [
		"# 허브 확인용 대시보드",
		"",
		"안내 링크는 값이 아니다: [[읽는 법]]",
		"",
		"## 📖 W — World",
		"### [[📖 200 설교 & 사역]]",
		"- [[📩 201 청소년부 설교]]",
		"- [[📩 203 대예배 설교]]",
		"",
		"## 🎯 O — Outcome",
		"- [[🏷️ 설교]]",
		"",
		"## 🛤 R — Route",
		"- [[📝입력]]",
		"- [[📝작업]]",
		"- [[📝완료]]",
		"- [[📝기록]]",
		"",
		"## ✝️ D — Doctrine",
		"[[🔖십자가]] · [[🔖부활]] · [[🔖허브확인용없는값]]",
		"",
	].join("\n");
	const trashIfAny = async (path) => {
		const f = app.vault.getAbstractFileByPath(path);
		if (f) await app.vault.trash(f, true);
	};
	const ready = () => waitFor(() => plugin.store.state === "ready", 15000);
	try {
		// 허브에 걸려 있던 조건(찾는 글자 · 값)을 비우고 시작한다 — 남은 조건 위에서 세면 카드의 수와 어긋난다. 끝나면 되돌린다
		const f0 = plugin.session.filter;
		for (const a of ["W", "O", "R", "D"]) Object.assign(f0.axes[a], { include: [], exclude: [] });
		Object.assign(f0, { tags: [], folders: [], years: [], text: "", titles: [], issue: null, scope: null });
		await trashIfAny(dash);
		await trashIfAny(dashMoved);
		await app.vault.create(dash, text);
		await sleep(400);

		// ── 설정 화면: 노트를 고르면 읽은 값 수와 값 노트와의 어긋남을 보여 준다 ──
		app.setting.open();
		app.setting.openTabById("a4p-word-hub");
		const root = await waitFor(() => {
			const c = app.setting.activeTab?.containerEl;
			return c && c.classList.contains("a4p-hub-settings") && c.querySelector(".setting-item") ? c : null;
		}, 6000);
		if (!check("설정 화면이 열린다", root)) return H.done();
		const item = Array.from(root.querySelectorAll(".setting-item")).find((e) => e.querySelector(".setting-item-name")?.textContent === "속성값 대시보드 노트");
		if (!check("설정에 「속성값 대시보드 노트」 칸이 있다", item)) return H.done();
		const input = item.querySelector("input");
		const status = item.nextElementSibling;
		check("검증 단추가 있다", Array.from(item.querySelectorAll("button")).some((b) => b.textContent === "검증"));
		input.value = "없는 폴더/없는 대시보드.md";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(400);
		check("없는 경로는 ✗로 알리고 저장하지 않는다", status.innerText.includes("✗") && plugin.settings.dashboardNote === saved, status.innerText);
		input.focus();
		input.value = "허브 확인용 대시";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		// 자동완성은 칸에 포커스가 있어야 뜬다 — 옵시디언 창이 뒤에 있으면 포커스가 잡히지 않아 그때는 건너뛴다
		const focused = document.activeElement === input;
		const suggest = focused
			? ((await waitFor(() => document.querySelector(".suggestion-container .suggestion-item"), 2000)), Array.from(document.querySelectorAll(".suggestion-container .suggestion-item")).map((e) => e.textContent))
			: [];
		check("경로 자동완성이 뜬다(창이 앞에 있을 때만 확인)", !focused || suggest.some((t) => t.includes("허브 확인용 대시보드")), focused ? suggest.slice(0, 3) : "창이 뒤에 있어 건너뜀");
		input.value = dash;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await waitFor(() => plugin.settings.dashboardNote === dash && status.innerText.includes("✓"), 8000);
		check("있는 노트를 적으면 저장하고 읽은 값 수를 보여 준다", plugin.settings.dashboardNote === dash && status.innerText.includes("World 2(묶음 1)") && status.innerText.includes("Route 4"), status.innerText.split("\n")[0]);
		check("값 노트와 어긋난 곳을 알려 준다(대시보드에만 있는 값)", status.innerText.includes("대시보드에는 있는데 값 노트가 없는 값") && status.innerText.includes("허브확인용없는값"), status.innerText);
		check("값 노트는 있는데 대시보드에 없는 값도 알려 준다", status.innerText.includes("값 노트는 있는데 대시보드에 없는 값"), status.innerText);
		app.setting.close();
		await ready();
		// 설정을 저장한 뒤에야 색인을 다시 만든다 — 저장이 늦으면 아직 예전 색인이다. 정본 목록이 붙을 때까지 기다린다
		await waitFor(() => plugin.store.state === "ready" && plugin.store.taxonomy.canon, 15000);

		// ── 색인: 정본 목록이 붙는다 ──
		const canon = plugin.store.taxonomy.canon;
		check("대시보드에서 값 10개와 묶음 1개를 읽는다(안내 링크는 건너뜀)", canon && canon.total === 10 && canon.groups.size === 1, canon && { total: canon.total, groups: canon.groups.size });

		// ── 허브: 점검 카드 · 값 칩 · 어긋난 곳 · 조건 ──
		const ui = await H.openHub();
		plugin.session.healthOpen = true;
		plugin.session.filter.issue = null;
		ui.reload();
		await sleep(700);
		const modal = document.querySelector(".a4p-hub-modal");
		const card = () => Array.from(modal.querySelectorAll(".a4p-hub-card")).find((c) => c.querySelector(".a4p-hub-card-name")?.textContent === "대시보드에 없는 값");
		if (!check("점검에 「대시보드에 없는 값」 카드가 뜬다", card())) return H.done();
		const n = Number(card().querySelector(".a4p-hub-card-n").textContent.replace(/,/g, ""));
		check("그런 노트가 있다(시험용 대시보드는 값을 일부만 적었다)", n > 0, n);
		check("대시보드에 없는 값이 칩으로 나온다", modal.querySelectorAll(".a4p-hub-offlist .a4p-hub-chip.is-offlist").length > 0);
		const lines = Array.from(modal.querySelectorAll(".a4p-hub-health-line")).map((l) => l.textContent);
		check("값 노트 ↔ 대시보드 어긋남 두 줄", lines.some((l) => l.includes("값 노트는 있는데 대시보드에 없는 값")) && lines.some((l) => l.includes("대시보드에는 있는데 값 노트가 없는 값 1개")), lines);
		check("왼쪽 값 목록에 ≠ 표시가 붙는다", modal.querySelectorAll(".a4p-hub-fv.is-offlist").length > 0);

		card().click();
		await sleep(700);
		check("카드를 누르면 그 노트들만 모인다", plugin.session.filter.issue === "offList" && ui.sorted.length === n, { issue: plugin.session.filter.issue, hits: ui.sorted.length, card: n });
		check("시험 노트 B가 그 안에 있다(🔖은혜가 대시보드에 없다)", ui.sorted.some((r) => r.path === B));
		check("조건 칩에 이름이 뜬다", Array.from(modal.querySelectorAll(".a4p-hub-chip.is-issue")).some((c) => c.textContent.includes("대시보드에 없는 값")));

		// ── 대시보드 노트를 고치면 다시 읽는다 ──
		await app.vault.modify(app.vault.getAbstractFileByPath(dash), text + "\n[[🔖은혜]]\n");
		await waitFor(() => plugin.store.taxonomy.canon?.total === 11, 8000);
		// 화면이 따라올 때까지(기기가 바쁘면 늦는다)
		await waitFor(() => !ui.sorted.some((r) => r.path === B), 6000);
		await sleep(300);
		check("대시보드에 값을 더하면 바로 반영된다(B가 빠진다)", plugin.store.taxonomy.canon?.total === 11 && !ui.sorted.some((r) => r.path === B), { total: plugin.store.taxonomy.canon?.total, hits: ui.sorted.length });

		// ── 대시보드 노트의 이름을 바꿔도 설정이 따라간다 ──
		await app.fileManager.renameFile(app.vault.getAbstractFileByPath(dash), dashMoved);
		await sleep(700);
		check("노트 이름을 바꾸면 설정의 경로도 따라 바뀐다", plugin.settings.dashboardNote === dashMoved, plugin.settings.dashboardNote);

		// ── 비우면 쓰지 않는다 ──
		plugin.settings.dashboardNote = "";
		await plugin.saveSettings(true);
		await ready();
		await sleep(500);
		check("대시보드를 비우면 카드가 사라진다", plugin.store.taxonomy.canon === null && !card());
	} finally {
		app.setting.close();
		plugin.settings.dashboardNote = saved;
		plugin.session.filter = JSON.parse(savedFilter);
		plugin.session.healthOpen = savedHealth;
		await plugin.saveSettings(true);
		await trashIfAny(dash);
		await trashIfAny(dashMoved);
		await ready();
		H.closeHub();
	}
	check("끝난 뒤 설정은 원래대로", plugin.settings.dashboardNote === saved, plugin.settings.dashboardNote);
	return H.done();
})()
