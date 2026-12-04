// 아무 속성 넣기 · 빼기 — 이름 자동완성 · WORD 축은 거절 · 미리보기 → 적용 → 되돌리기
(async () => {
	const { plugin, check, note, read, waitFor, sleep } = H;
	const names = ["분류 A 값 없음", "분류 B 값 있음"];
	if (!(await H.ready(names))) return H.done();
	const paths = names.map(note);
	const original = await Promise.all(paths.map(read));
	const fill = (input, value) => {
		input.value = value;
		input.dispatchEvent(new Event("input", { bubbles: true }));
	};
	try {
		plugin.actions.editProps(paths.map((p) => plugin.store.index.get(p)));
		const modal = await waitFor(() => document.querySelector(".modal.a4p-hub-propmodal"));
		if (!check("속성 고치기 창이 뜬다", modal)) return H.done();
		const go = modal.querySelector(".a4p-hub-bulk-foot .mod-cta");
		const status = modal.querySelector(".a4p-hub-name-status");
		let row = modal.querySelector(".a4p-hub-pm-row");
		fill(row.querySelector(".a4p-hub-pm-name"), "world");
		fill(row.querySelector(".a4p-hub-pm-value input"), "x");
		go.click();
		await sleep(100);
		check("WORD 축 이름은 거절한다", status.textContent.includes("여기서 고치지 않습니다") && !!document.querySelector(".modal.a4p-hub-propmodal"), status.textContent);
		fill(row.querySelector(".a4p-hub-pm-name"), "author");
		fill(row.querySelector(".a4p-hub-pm-value input"), "허브 확인");
		Array.from(modal.querySelectorAll(".a4p-hub-clear")).find((e) => e.textContent.includes("속성 줄 더하기")).click();
		await sleep(100);
		row = Array.from(modal.querySelectorAll(".a4p-hub-pm-row")).pop();
		fill(row.querySelector(".a4p-hub-pm-name"), "source");
		const kind = row.querySelector(".a4p-hub-pm-kind");
		kind.value = "list";
		kind.dispatchEvent(new Event("change"));
		fill(row.querySelector(".a4p-hub-pm-value input"), "가, 나");
		go.click();
		await waitFor(() => H.bulkRows().length > 0, 5000);
		const preview = H.bulkRows();
		check("미리보기: 두 노트에 author · source", preview.length === 2 && preview.every((p) => p.changes.length === 2), preview);
		check("글자 그대로 보여 준다(「…」(글자) 꼴이 아님)", preview[0].changes.some((c) => c.includes("→ 허브 확인")) && preview[0].changes.some((c) => c.includes("가 · 나")), preview[0].changes);
		check("빈 칸(author:)에는 건너뛰기여도 넣는다", preview[1].changes.some((c) => c.startsWith("author (비어 있음)")), preview[1].changes);
		await H.applyBulk();
		const applied = await Promise.all(paths.map(read));
		check("적용: 노트에 적힌다", applied.every((t) => t.includes("author: 허브 확인") && t.includes("  - 가") && t.includes("  - 나")), applied[1].slice(0, 200));

		// 빼기 — 고른 노트가 가진 속성 목록에서
		await sleep(300);
		plugin.actions.editProps(paths.map((p) => plugin.store.index.get(p)));
		const modal2 = await waitFor(() => document.querySelector(".modal.a4p-hub-propmodal"));
		Array.from(modal2.querySelectorAll(".a4p-hub-pm-seg button")).find((b) => b.textContent === "속성 빼기").click();
		await sleep(150);
		const present = Array.from(modal2.querySelectorAll(".a4p-hub-pm-check")).map((l) => l.innerText.replace(/\n/g, " | "));
		check("빼기 목록: 가진 속성과 노트 수(WORD 축 · 태그는 없음)", present.some((p) => p.startsWith("source") && p.includes("2개")) && !present.some((p) => /^(world|route|doctrine|outcome|tags)\b/.test(p)), present);
		const label = Array.from(modal2.querySelectorAll(".a4p-hub-pm-check")).find((l) => l.innerText.startsWith("source"));
		label.querySelector("input").click();
		modal2.querySelector(".a4p-hub-bulk-foot .mod-cta").click();
		await waitFor(() => H.bulkRows().length > 0, 5000);
		check("빼기 미리보기: source → (속성 없음)", H.bulkRows().every((p) => p.changes.some((c) => c.startsWith("source") && c.endsWith("(속성 없음)"))), H.bulkRows());
		await H.applyBulk();
		check("source 줄이 빠진다", (await Promise.all(paths.map(read))).every((t) => !t.includes("source:")));
		await H.undo(2);
		const undone = await Promise.all(paths.map(read));
		check("되돌리기 두 번 뒤 원문과 글자까지 같다", undone.every((t, i) => t === original[i]), undone.map((t, i) => (t === original[i] ? true : t)));
	} finally {
		await H.closeModals();
	}
	return H.done();
})()
