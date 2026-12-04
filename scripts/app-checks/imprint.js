// 값 입히기 — 기준 노트의 WORD 값을 고른 노트에(칸별 · 바꾸기/덧붙이기/그대로) → 적용 → 되돌리기
(async () => {
	const { plugin, check, note, read, waitFor, sleep } = H;
	const names = ["분류 A 값 없음", "분류 C 짧음", "분류 B 값 있음", "휴지통 남는 노트"];
	if (!(await H.ready(names))) return H.done();
	const targets = [note("분류 A 값 없음"), note("휴지통 남는 노트")];
	const original = await Promise.all(targets.map(read));
	try {
		plugin.actions.imprint(targets.map((p) => plugin.store.index.get(p)));
		const input = await waitFor(() => document.querySelector(".prompt .prompt-input"));
		if (!check("기준 노트 고르기 창이 뜬다", input)) return H.done();
		input.value = "분류 B 값 있음";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		await sleep(300);
		const item = document.querySelector(".prompt .suggestion-item");
		check("기준 노트가 목록에 나온다(값 요약과 함께)", item && item.innerText.includes("분류 B 값 있음"), item?.innerText);
		item.click();
		const modal = await waitFor(() => document.querySelector(".modal.a4p-hub-classify .a4p-hub-cl-opts")?.closest(".modal"), 5000);
		if (!check("값 입히기 화면이 바로 뜬다(확인 · 실행 단계 없음)", modal)) return H.done();
		check("제목에 기준 노트 이름", modal.querySelector(".a4p-hub-bulk-head strong").textContent.includes("분류 B 값 있음"));
		const rows = () =>
			Array.from(modal.querySelectorAll(".a4p-hub-cl-row")).map((row) => ({
				changes: Array.from(row.querySelectorAll(".a4p-hub-bulk-change")).map((c) => Array.from(c.children).map((x) => x.textContent).join(" ")),
				msgs: Array.from(row.querySelectorAll(".a4p-hub-cl-msg")).map((m) => m.textContent),
			}));
		let r = rows();
		check("값 없는 노트: world · route · doctrine · tags를 입힌다", ["world", "route", "doctrine", "tags"].every((k) => r[0].changes.some((c) => c.startsWith(k))), r[0].changes);
		check("값 있는 노트: world는 바꾸고 Route는 그대로", r[1].changes.some((c) => c.startsWith("world") && c.includes("203")) && !r[1].changes.some((c) => c.startsWith("route")), r[1]);
		const mode = modal.querySelector(".a4p-hub-cl-mode");
		mode.value = "keep";
		mode.dispatchEvent(new Event("change"));
		await sleep(150);
		r = rows();
		check("그대로 두기: 값 있는 노트의 world는 건드리지 않는다", !r[1].changes.some((c) => c.startsWith("world")), r[1].changes);
		const mode2 = modal.querySelector(".a4p-hub-cl-mode");
		mode2.value = "replace";
		mode2.dispatchEvent(new Event("change"));
		await sleep(150);
		modal.querySelector(".a4p-hub-bulk-foot .mod-cta").click();
		await waitFor(() => !document.querySelector(".modal.a4p-hub-classify") && !plugin.writer.isBusy);
		await sleep(1200);
		const applied = await Promise.all(targets.map(read));
		check("적용: 기준 노트의 값이 적힌다", applied[0].includes("203 대예배 설교") && applied[0].includes("🔖은혜") && applied[1].includes('world: "[[📩 203 대예배 설교]]"'), applied[1].slice(0, 100));
		const last = await plugin.writer.last();
		check("작업 이름에 기준 노트가 남는다", last && last.label.startsWith("값 입히기") && last.label.includes("분류 B 값 있음"), last?.label);
		await H.undo();
		const undone = await Promise.all(targets.map(read));
		check("되돌리면 원문과 글자까지 같다", undone.every((t, i) => t === original[i]), undone.map((t, i) => t === original[i]));
	} finally {
		await H.closeModals();
	}
	return H.done();
})()
