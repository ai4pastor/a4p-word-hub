// 제목 낱말 — 찾기 칸에 낱말을 치고 Tab을 누르면 조건으로 걸리고, 낱말을 더해 가며 좁힌다. WORD 값이 없는 노트도 찾는다
(async () => {
	const { plugin, check, waitFor, sleep } = H;
	await plugin.store.ensureReady();
	const saved = { filter: JSON.stringify(plugin.session.filter), sort: plugin.session.sort };
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const f = () => plugin.session.filter;
	const type = async (v) => {
		ui.inputEl.focus();
		ui.inputEl.value = v;
		ui.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
	};
	const key = (k, opts = {}) => {
		const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts });
		ui.inputEl.dispatchEvent(e);
		return e;
	};
	const chips = () => Array.from(modal.querySelectorAll(".a4p-hub-active .a4p-hub-chip.is-title .a4p-hub-chip-label")).map((c) => c.textContent);
	try {
		for (const a of ["W", "O", "R", "D"]) Object.assign(f().axes[a], { include: [], exclude: [] });
		Object.assign(f(), { tags: [], folders: [], years: [], text: "", titles: [], issue: null, scope: null });
		ui.reload();
		await sleep(500);
		const wordNotes = ui.sorted.length;
		// 제목에 낱말이 둘 이상인 노트 — WORD 값이 없는 노트 가운데서 고른다(일반 노트도 찾아지는지 보려고)
		const plain = plugin.store.index.list().filter((r) => !r.anyWord);
		const parts = (r) => r.name.split(/[\s_\-·.,()[\]]+/).filter((w) => Array.from(w).length >= 2);
		const target = plain.find((r) => parts(r).length >= 2 && parts(r)[0].toLowerCase() !== parts(r)[1].toLowerCase());
		if (!check("제목에 낱말이 둘 이상인 값 없는 노트가 있다", target, plain.length)) return H.done();
		const [w1, w2] = parts(target);
		check("평소 목록에는 값 없는 노트가 없다", !ui.sorted.some((r) => r.path === target.path));

		// ── 첫 낱말 + Tab ──
		await type(w1);
		const tab = key("Tab");
		await sleep(450);
		check("낱말을 치고 Tab을 누르면 포커스가 넘어가지 않고 조건으로 걸린다", tab.defaultPrevented && JSON.stringify(f().titles) === JSON.stringify([w1]) && document.activeElement === ui.inputEl, f().titles);
		check("찾기 칸은 비워지고 「지금 조건」에 낱말 칩이 생긴다", ui.inputEl.value === "" && f().text === "" && JSON.stringify(chips()) === JSON.stringify([`「${w1}」`]), chips());
		const n1 = ui.sorted.length;
		check("제목에 그 낱말이 든 노트만 남는다 — 값 없는 노트도 함께", n1 > 0 && ui.sorted.every((r) => r.name.toLowerCase().includes(w1.toLowerCase())) && ui.sorted.some((r) => r.path === target.path), [n1, wordNotes]);

		// ── 둘째 낱말 + Tab ──
		await type(w2);
		check("치는 동안에도 바로 좁혀진다", ui.sorted.length <= n1 && ui.sorted.every((r) => r.name.toLowerCase().includes(w2.toLowerCase())));
		key("Tab");
		await sleep(450);
		check("또 치고 Tab을 누르면 두 낱말이 모두 제목에 든 노트로", JSON.stringify(f().titles) === JSON.stringify([w1, w2]) && chips().length === 2 && ui.sorted.length <= n1 && ui.sorted.every((r) => r.name.toLowerCase().includes(w1.toLowerCase()) && r.name.toLowerCase().includes(w2.toLowerCase())) && ui.sorted.some((r) => r.path === target.path), [f().titles, ui.sorted.length]);
		const row = Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === target.path);
		const marks = row ? Array.from(row.querySelectorAll(".a4p-hub-title mark")).map((m) => m.textContent.toLowerCase()) : [];
		check("줄 제목에서 찾는 낱말에 형광펜이 칠해진다(제목 글자는 그대로)", marks.length >= 2 && [w1, w2].every((w) => marks.some((m) => m.includes(w.toLowerCase()) || w.toLowerCase().includes(m))), marks);

		// ── ↓ Enter 로 찾아 들어가기 ──
		key("ArrowDown");
		await sleep(250);
		check("찾기 칸에서 ↓ 를 누르면 첫 노트를 가리키고 미리보기가 열린다", ui.cursor === ui.sorted[0].path && ui.preview.isOpen);
		ui.preview.close?.();

		// ── 빼기: ⌫ · 칩의 × ──
		ui.inputEl.focus();
		key("Backspace");
		await sleep(400);
		check("빈 칸에서 ⌫ 를 누르면 마지막 낱말이 빠진다", JSON.stringify(f().titles) === JSON.stringify([w1]) && ui.sorted.length === n1);
		modal.querySelector(".a4p-hub-active .a4p-hub-chip.is-title .a4p-hub-chip-x").click();
		await sleep(400);
		check("칩의 × 로도 빠지고, 다 빼면 평소 목록(WORD 노트)으로 돌아온다", f().titles.length === 0 && ui.sorted.length === wordNotes && !ui.sorted.some((r) => r.path === target.path), [ui.sorted.length, wordNotes]);

		// ── 한 번에 여러 낱말 · 같은 낱말 ──
		await type(`${w1} ${w2} ${w1}`);
		key("Tab");
		await sleep(400);
		check("띄어 쓴 낱말은 하나씩 걸리고 같은 낱말은 한 번만", JSON.stringify(f().titles) === JSON.stringify([w1, w2]), f().titles);

		// ── 한글 조합 중의 Tab ──
		for (let i = 0; i < 2; i++) key("Backspace"), await sleep(250);
		await type(w1);
		const tab2 = key("Tab", { isComposing: true });
		check("글자를 조합하는 중에 Tab이 와도 포커스가 넘어가지 않는다", tab2.defaultPrevented && f().titles.length === 0);
		ui.inputEl.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: w1 }));
		await sleep(450);
		check("조합이 끝나면 그 낱말이 걸린다(한 번만)", JSON.stringify(f().titles) === JSON.stringify([w1]) && ui.inputEl.value === "", f().titles);

		// ── Enter로도 걸린다 — 다만 줄을 고른 뒤의 Enter는 그 노트를 연다 ──
		key("Backspace");
		await sleep(350);
		const opened = [];
		const realOpen = ui.openPath;
		ui.openPath = (p) => opened.push(p);
		try {
			await type(w1);
			const enter = key("Enter");
			await sleep(450);
			check("낱말을 치고 Enter를 눌러도 제목 낱말로 걸린다(노트는 열리지 않는다)", enter.defaultPrevented && JSON.stringify(f().titles) === JSON.stringify([w1]) && ui.inputEl.value === "" && opened.length === 0, [f().titles, opened.length]);
			await type(w2);
			// 그 낱말에 맞는 값 · 태그 추천이 떠 있으면 ↓ 는 추천을 옮긴다 — Esc로 추천을 걷고 줄로 내려간다
			if (modal.querySelector(".a4p-hub-sug")) {
				key("Escape");
				await sleep(150);
			}
			key("ArrowDown");
			await sleep(250);
			const pointed = ui.cursor;
			ui.preview.close?.();
			ui.inputEl.focus();
			key("Enter");
			await sleep(350);
			check("낱말을 친 뒤 ↓ 로 줄을 고르고 Enter를 누르면 그 노트를 연다(낱말은 걸리지 않는다)", opened.length === 1 && opened[0] === pointed && JSON.stringify(f().titles) === JSON.stringify([w1]), [opened, f().titles]);
			await type(w2);
			key("Enter");
			await sleep(450);
			check("다시 글자를 치면 Enter는 다시 낱말을 건다", JSON.stringify(f().titles) === JSON.stringify([w1, w2]) && opened.length === 1, f().titles);
			key("Enter");
			await sleep(300);
			check("빈 칸의 Enter는 가리키는 노트를 연다", opened.length === (ui.cursor ? 2 : 1) && f().titles.length === 2, [opened.length, ui.cursor]);
			key("Backspace");
			await sleep(350);
			await type(w2);
			const composing = key("Enter", { isComposing: true });
			check("글자를 조합하는 중의 Enter는 조합이 끝나기를 기다린다", composing.defaultPrevented && f().titles.length === 1);
			ui.inputEl.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: w2 }));
			await sleep(450);
			check("조합이 끝나면 한 번의 Enter로 걸린다", JSON.stringify(f().titles) === JSON.stringify([w1, w2]) && ui.inputEl.value === "", f().titles);
			key("Backspace");
			await sleep(350);
		} finally {
			ui.openPath = realOpen;
		}

		// ── 빈 칸의 Tab · 값과 함께 ──
		const empty = key("Tab");
		check("빈 칸에서 Tab은 평소처럼 다음 단추로 넘어간다(막지 않는다)", !empty.defaultPrevented);
		const anyD = plugin.store.taxonomy.entries.D[0];
		await type(`d:${anyD.bare}`);
		key("Tab");
		await sleep(450);
		check("「d:값」처럼 적고 Tab을 눌러도 값 조건으로 걸린다", f().axes.D.include.includes(anyD.value) && JSON.stringify(f().titles) === JSON.stringify([w1]), f().axes.D.include);
		check("값 추천의 안내에도 Tab이 적혀 있다", (await type(w2), modal.querySelector(".a4p-hub-sug-head") ? modal.querySelector(".a4p-hub-sug-head").textContent.includes("Tab") : true));
		await type("");
	} finally {
		ui.inputEl.value = "";
		plugin.session.filter = JSON.parse(saved.filter);
		plugin.session.sort = saved.sort;
		plugin.history.back = [];
		plugin.history.fwd = [];
		H.closeHub();
	}
	return H.done();
})()
