// 미리보기 본문 글자 키우기 · 줄이기 — 가− · 100% · 가+ · 다른 노트로 가도 유지 · 한도
(async () => {
	const { plugin, check, note, waitFor, sleep } = H;
	if (!(await H.ready(["분류 B 값 있음", "분류 A 값 없음"]))) return H.done();
	const saved = plugin.session.previewZoom;
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const open = async (name) => {
		await ui.preview.show({ file: H.file(note(name)), rowKey: note(name) });
		await waitFor(() => modal.querySelector(".a4p-hub-pv-body")?.textContent.length > 5, 4000);
	};
	const body = () => modal.querySelector(".a4p-hub-pv-body");
	const size = () => parseFloat(getComputedStyle(body()).fontSize);
	const zoom = () => modal.querySelector(".a4p-hub-pv-zoom");
	const btn = (i) => zoom().querySelectorAll("button")[i];
	const label = () => btn(1).textContent;
	try {
		plugin.session.previewZoom = 1;
		await open("분류 B 값 있음");
		if (!check("미리보기 머리줄에 가− · 100% · 가+ 가 있다", zoom() && zoom().querySelectorAll("button").length === 3 && btn(0).textContent === "가−" && btn(2).textContent === "가+" && label() === "100%", zoom()?.textContent)) return H.done();
		const base = size();
		const para = body().querySelector("p");
		const paraBase = para ? parseFloat(getComputedStyle(para).fontSize) : base;
		body().scrollTop = 0;
		btn(2).click();
		btn(2).click();
		await sleep(120);
		check("가+ 두 번: 본문 글자가 120%로 커진다", label() === "120%" && Math.abs(size() / base - 1.2) < 0.02, [label(), base, size()]);
		check("문단 글자도 함께 커진다", !para || Math.abs(parseFloat(getComputedStyle(para).fontSize) / paraBase - 1.2) < 0.02);
		check("배율이 기억된다", plugin.session.previewZoom === 1.2, plugin.session.previewZoom);
		check("본문을 다시 그리지 않는다(같은 요소 그대로)", body().querySelector("p") === para);
		await open("분류 A 값 없음");
		check("다른 노트로 가도 크기가 유지된다", label() === "120%" && Math.abs(size() / base - 1.2) < 0.02, [label(), size()]);
		btn(0).click();
		btn(0).click();
		btn(0).click();
		await sleep(120);
		check("가− 세 번: 90%", label() === "90%" && Math.abs(size() / base - 0.9) < 0.02, [label(), size()]);
		btn(1).click();
		await sleep(120);
		check("가운데 숫자를 누르면 원래 크기", label() === "100%" && Math.abs(size() - base) < 0.5 && plugin.session.previewZoom === 1, [label(), size()]);
		for (let i = 0; i < 15; i++) btn(0).click();
		await sleep(120);
		check("가장 작게는 70%까지 · 단추가 꺼진다", label() === "70%" && btn(0).disabled && !btn(2).disabled, label());
		for (let i = 0; i < 25; i++) btn(2).click();
		await sleep(120);
		check("가장 크게는 200%까지 · 단추가 꺼진다", label() === "200%" && btn(2).disabled && !btn(0).disabled, label());
		// 표 · 코드 · 제목 · 목록도 배율을 따라온다(옵시디언이 고정 크기로 주는 표 포함)
		const probe = body().createDiv();
		const parts = { 코드: probe.createEl("pre").createEl("code", { text: "a" }), 제목: probe.createEl("h2", { text: "a" }), 목록: probe.createEl("ul").createEl("li", { text: "a" }), 표: probe.createEl("table").createEl("tr").createEl("td", { text: "a" }) };
		const read = () => Object.fromEntries(Object.entries(parts).map(([k, e]) => [k, parseFloat(getComputedStyle(e).fontSize)]));
		const big = read();
		btn(1).click();
		await sleep(120);
		const normal = read();
		probe.remove();
		const ratios = Object.fromEntries(Object.keys(big).map((k) => [k, Math.round((big[k] / normal[k]) * 100) / 100]));
		check("표 · 코드 · 제목 · 목록 글자도 함께 커진다(200%에서 두 배)", Object.values(ratios).every((r) => Math.abs(r - 2) < 0.05), ratios);
		for (let i = 0; i < 25; i++) btn(2).click();
		await sleep(120);
		const propSize = parseFloat(getComputedStyle(modal.querySelector(".a4p-hub-pv-props")).fontSize);
		const listSize = parseFloat(getComputedStyle(modal.querySelector(".a4p-hub-row .a4p-hub-title")).fontSize);
		check("속성 칸 · 목록의 글자는 그대로", propSize < size() / 1.5 && listSize < size() / 1.5, [propSize, listSize, size()]);
	} finally {
		plugin.session.previewZoom = saved;
		H.closeHub();
	}
	return H.done();
})()
