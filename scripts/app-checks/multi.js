// 값 · 태그를 여러 개 골라 한 번에 더하기 · 빼기 — 미리보기 한 번 → 적용 → 되돌리기
(async () => {
	const { plugin, check, note, read, waitFor, sleep } = H;
	const names = ["분류 A 값 없음", "분류 B 값 있음"];
	if (!(await H.ready(names))) return H.done();
	const paths = names.map(note);
	const recs = paths.map((p) => plugin.store.index.get(p));
	const original = await Promise.all(paths.map(read));
	const type = async (modal, text, enter = true) => {
		const input = modal.querySelector(".a4p-hub-mp-input");
		input.value = text;
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(150);
		if (enter) input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		await sleep(150);
	};
	try {
		plugin.actions.bulkAdd(recs);
		const modal = await waitFor(() => document.querySelector(".modal.a4p-hub-multi"));
		if (!check("여러 개 고르기 창이 뜬다", modal)) return H.done();
		const go = modal.querySelector(".a4p-hub-bulk-foot .mod-cta");
		check("고르기 전에는 다음 단추가 꺼져 있다", go.disabled);
		await type(modal, "201 청소년부");
		await type(modal, "부활");
		await type(modal, "허브 여러 개", false);
		const rows = Array.from(modal.querySelectorAll(".a4p-hub-mp-row"));
		check("새 이름은 맨 아래 「새 태그로 더하기」", rows.length > 0 && rows[rows.length - 1].innerText.includes("새 태그"), rows.slice(-1).map((r) => r.innerText));
		rows[rows.length - 1].click();
		await sleep(150);
		const chosen = Array.from(modal.querySelectorAll(".a4p-hub-mp-chosen .a4p-hub-chip-label")).map((c) => c.textContent);
		check("고른 셋이 칩으로 모인다", chosen.length === 3, chosen);
		check("단추에 개수가 나온다", go.textContent.includes("3개") && !go.disabled, go.textContent);
		go.click();
		await waitFor(() => H.bulkRows().length > 0, 5000);
		const preview = H.bulkRows();
		check("미리보기 한 번에 두 노트의 바뀔 내용", preview.length === 2 && preview[0].changes.length === 3, preview);
		check("이미 있는 값은 건드리지 않는다(B의 doctrine은 부활만 더함)", preview[1].changes.some((c) => c.startsWith("doctrine") && c.includes("은혜") && c.includes("부활")), preview[1].changes);
		await H.applyBulk();
		const applied = await Promise.all(paths.map(read));
		check("적용: A에 world · doctrine · tags", ["world:", "doctrine:", "허브여러개"].every((t) => applied[0].includes(t)), applied[0].slice(0, 120));
		const last = await plugin.writer.last();
		check("한 번의 작업으로 기록된다", last && last.items.length === 2 && last.label.includes("3개 더하기"), last?.label);

		// 빼기 — 방금 더한 것 가운데 둘을 한 번에
		await sleep(300);
		plugin.actions.bulkRemove(paths.map((p) => plugin.store.index.get(p)));
		const modal2 = await waitFor(() => document.querySelector(".modal.a4p-hub-multi"));
		const labels = Array.from(modal2.querySelectorAll(".a4p-hub-mp-row .a4p-hub-mp-label")).map((e) => e.textContent);
		check("빼기 목록은 고른 노트가 가진 값 · 태그", labels.some((l) => l.includes("부활")) && labels.includes("#허브여러개") && !labels.some((l) => l.includes("102 성경신학")), labels.slice(0, 8));
		await type(modal2, "부활");
		await type(modal2, "허브여러개");
		modal2.querySelector(".a4p-hub-bulk-foot .mod-cta").click();
		await waitFor(() => H.bulkRows().length > 0, 5000);
		await H.applyBulk();
		const removed = await Promise.all(paths.map(read));
		check("둘 다 빠진다", removed.every((t) => !t.includes("허브여러개") && !t.includes("🔖부활")), removed[0].slice(0, 120));
		await H.undo(2);
		const undone = await Promise.all(paths.map(read));
		check("되돌리기 두 번 뒤 원문과 글자까지 같다", undone.every((t, i) => t === original[i]), undone.map((t, i) => t === original[i]));
	} finally {
		await H.closeModals();
	}
	return H.done();
})()
