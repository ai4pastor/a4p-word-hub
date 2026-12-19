// 찾기 칸의 값 추천 — 값 · 태그 이름의 일부를 치면 칸 아래에 뜨고, ↓ Enter로 조건에 건다
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	await plugin.store.ensureReady();
	const saved = { filter: JSON.stringify(plugin.session.filter), open: Array.from(plugin.session.openGroups) };
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const f = () => plugin.session.filter;
	const sug = () => modal.querySelector(".a4p-hub-sug");
	const rows = () => Array.from(modal.querySelectorAll(".a4p-hub-sug-row"));
	const type = async (v) => {
		ui.inputEl.focus();
		ui.inputEl.value = v;
		ui.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(320);
	};
	const key = (k) => ui.inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [] });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", issue: null, scope: null });
		plugin.session.openGroups.clear();
		ui.reload();
		await sleep(500);
		const total = ui.sorted.length;
		// 가장 많이 쓰인 주제의 이름 앞 두 글자로 찾는다
		const use = new Map();
		for (const r of plugin.store.index.listWord()) for (const v of r.values.D) use.set(v, (use.get(v) ?? 0) + 1);
		const top = Array.from(use.entries()).filter(([v]) => plugin.store.taxonomy.byValue.D.has(v)).sort((a, b) => b[1] - a[1])[0];
		const bare = plugin.store.taxonomy.byValue.D.get(top[0]).bare;
		const word = Array.from(bare).slice(0, 2).join("");

		await type(word);
		if (!check("값 이름의 앞 글자를 치면 찾기 칸 아래에 추천이 뜬다", sug() && rows().length > 0, word)) return H.done();
		const at = ui.inputEl.getBoundingClientRect();
		const box = sug().getBoundingClientRect();
		check("추천은 찾기 칸 바로 아래에 붙어 뜬다", Math.abs(box.left - at.left) <= 2 && box.top >= at.bottom && box.top - at.bottom < 12, [Math.round(box.top - at.bottom)]);
		const dRow = rows().find((r) => r.classList.contains("is-D") && r.querySelector(".a4p-hub-sug-name").textContent.replace(/\s/g, "").includes(bare.replace(/\s/g, "")));
		check("그 값이 축 이름 · 노트 수와 함께 보인다", dRow && dRow.querySelector(".a4p-hub-sug-kind").textContent.includes(`노트 ${top[1].toLocaleString()}개`), dRow?.textContent);
		const kinds = rows().map((r) => ["W", "O", "R", "D", "tag"].find((k) => r.classList.contains(`is-${k}`)));
		const orderOf = (k) => ["W", "O", "R", "D", "tag"].indexOf(k);
		check("축 차례(W · O · R · D)로 나오고 태그가 맨 끝", kinds.every((k, i) => i === 0 || orderOf(kinds[i - 1]) <= orderOf(k)), kinds);
		check("치는 동안 이름 찾기도 예전처럼 된다", f().text === word && ui.sorted.length < total);

		// ── 키로 고르기 ──
		const idx = rows().indexOf(dRow);
		const cursorBefore = ui.cursor;
		for (let i = 0; i <= idx; i++) key("ArrowDown");
		await sleep(80);
		check("↓ 는 목록의 줄이 아니라 추천을 옮긴다", rows()[idx].classList.contains("is-cursor") && ui.cursor === cursorBefore);
		key("Enter");
		await sleep(450);
		check("Enter를 누르면 그 값이 조건에 걸리고 친 글자는 지워진다", JSON.stringify(f().axes.D.include) === JSON.stringify([top[0]]) && ui.inputEl.value === "" && f().text === "" && !sug(), [f().axes.D.include, ui.inputEl.value]);
		check("결과는 그 값을 가진 노트", ui.sorted.length === top[1] && ui.sorted.every((r) => r.values.D.includes(top[0])), [ui.sorted.length, top[1]]);
		check("찾기 칸에 그대로 있어 이어서 칠 수 있다", document.activeElement === ui.inputEl);

		// ── 이미 건 값은 다시 뜨지 않는다 · 앞의 낱말은 남는다 ──
		await type(`묵상 ${word}`);
		check("이미 조건에 든 값은 추천에서 빠진다", !rows().some((r) => r.classList.contains("is-D") && r.querySelector(".a4p-hub-sug-name").textContent.replace(/\s/g, "") === top[0].replace(/\s/g, "")));
		const tagRow = rows().find((r) => r.classList.contains("is-tag"));
		if (tagRow) {
			const tag = tagRow.querySelector(".a4p-hub-sug-name").textContent.slice(1);
			tagRow.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
			await sleep(450);
			check("추천을 눌러도 걸린다 — 태그는 태그 조건으로, 앞에 친 낱말은 이름 찾기로 남는다", f().tags.includes(tag) && ui.inputEl.value === "묵상" && f().text === "묵상", [f().tags, ui.inputEl.value]);
		}

		// ── Esc · 그냥 Enter · 문법 조각 ──
		await type(word.slice(0, 1));
		check("한 글자만 쳐도 뜬다", !!sug());
		const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		ui.inputEl.dispatchEvent(esc);
		await sleep(150);
		check("Esc는 추천만 걷는다(친 글자 · 조건 · 창은 그대로)", !sug() && ui.inputEl.value === word.slice(0, 1) && f().axes.D.include.length === 1 && !!document.querySelector(".a4p-hub-modal"));
		await type("w:2");
		check("w:201 같은 문법을 치는 동안에는 추천하지 않는다", !sug());
		await type("없는값이름zz");
		check("맞는 값이 없으면 아무것도 뜨지 않는다", !sug());
		await type("");
	} finally {
		ui.inputEl.value = "";
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.openGroups = new Set(saved.open);
		plugin.history.back = [];
		plugin.history.fwd = [];
		H.closeHub();
	}
	return H.done();
})()
