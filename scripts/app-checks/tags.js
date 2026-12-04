// 미리보기 태그 줄 — + 로 더하기(새 태그) · × 로 빼기 · 되돌리기
(async () => {
	const { plugin, check, note, read, waitFor, sleep } = H;
	if (!(await H.ready(["분류 B 값 있음"]))) return H.done();
	const path = note("분류 B 값 있음");
	const original = await read(path);
	const ui = await H.openHub();
	try {
		await ui.preview.show({ file: H.file(path), rowKey: path });
		const line = () => Array.from(document.querySelectorAll(".a4p-hub-modal .a4p-hub-pv-props .a4p-hub-pr")).find((l) => l.querySelector(".a4p-hub-pr-key")?.textContent === "태그");
		await waitFor(() => line());
		const chips = () => Array.from(line().querySelectorAll(".a4p-hub-chip")).map((c) => c.querySelector(".a4p-hub-chip-label").textContent);
		check("태그 줄에 + 가 있다", line().querySelector(".a4p-hub-add"));
		check("태그 칩에 × 가 있다", line().querySelector(".a4p-hub-chip .a4p-hub-chip-x"));
		line().querySelector(".a4p-hub-add").click();
		const input = await waitFor(() => document.querySelector(".prompt .prompt-input"));
		if (!check("태그 고르기 창이 뜬다", input)) return H.done();
		input.value = "허브 확인 태그";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
		const items = Array.from(document.querySelectorAll(".prompt .suggestion-item"));
		check("새 이름은 공백을 붙여 「새 태그로 더하기」", items.length > 0 && items[items.length - 1].innerText.includes("#허브확인태그") && items[items.length - 1].innerText.includes("새 태그"), items.map((e) => e.innerText));
		items[items.length - 1].click();
		check("더한 태그가 칩으로 보인다", await waitFor(() => chips().includes("#허브확인태그"), 5000), chips());
		check("노트에 적힌다", (await read(path)).includes("  - 허브확인태그"));
		const chip = Array.from(line().querySelectorAll(".a4p-hub-chip")).find((c) => c.querySelector(".a4p-hub-chip-label").textContent === "#허브확인태그");
		chip.querySelector(".a4p-hub-chip-x").click();
		check("× 로 빠진다", await waitFor(() => !chips().includes("#허브확인태그"), 5000), chips());
		await sleep(500);
		await H.undo(2);
		check("되돌리기 두 번 뒤 원문과 글자까지 같다", (await read(path)) === original);
	} finally {
		H.closeHub();
	}
	return H.done();
})()
