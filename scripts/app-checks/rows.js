// 목록 줄의 속성 칸 — 폴더 · Outcome · D · 태그가 줄마다 같은 자리에 · 칸 이름 줄 · (점검으로 모았을 때) 걸린 까닭 · 켜고 끄기
(async () => {
	const { plugin, check, note, waitFor, sleep, DIR } = H;
	if (!(await H.ready(["분류 B 값 있음", "분류 A 값 없음"]))) return H.done();
	const B = note("분류 B 값 있음");
	const A = note("분류 A 값 없음");
	const savedFilter = JSON.stringify(plugin.session.filter);
	const savedDetail = plugin.session.detail;
	const ui = await H.openHub();
	const modal = document.querySelector(".a4p-hub-modal");
	const rowOf = (path) => Array.from(modal.querySelectorAll(".a4p-hub-row")).find((r) => r.dataset.path === path);
	const show = async (edit) => {
		const f = plugin.session.filter;
		for (const a of ["W", "O", "R", "D"]) Object.assign(f.axes[a], { include: [], exclude: [] });
		Object.assign(f, { tags: [], folders: [], years: [], text: "", issue: null });
		f.scope = { label: "확인용", folders: [DIR], files: [] };
		edit?.(f);
		ui.reload();
		await sleep(600);
	};
	try {
		plugin.session.detail = true;
		await show();
		const row = await waitFor(() => rowOf(B));
		if (!check("시험 노트 줄이 보인다", row)) return H.done();
		const cellOf = (r, kind) => r?.querySelector(`.a4p-hub-c-${kind}`);
		check("폴더 칸에 경로가 보인다", cellOf(row, "path")?.textContent === DIR, cellOf(row, "path")?.textContent);
		check("폴더 칸에 마우스를 올리면 전체 경로", cellOf(row, "path")?.title === B);
		const tail = getComputedStyle(cellOf(row, "path").querySelector(".a4p-hub-c-t"));
		check("긴 경로는 앞을 줄이고 끝이 보인다(오른쪽부터 흐름 · 넘치면 말줄임)", tail.direction === "rtl" && tail.textOverflow === "ellipsis" && tail.textAlign === "left");
		// 칸 구분 = 바탕 띠(폴더 · D 칸) — 줄 높이를 꽉 채워 위아래로 이어진다
		const clear = (c) => !c || c === "rgba(0, 0, 0, 0)" || c === "transparent";
		const bg = (kind) => getComputedStyle(cellOf(row, kind)).backgroundColor;
		check("폴더 칸에 바탕 띠가 깔린다 · Outcome 칸에는 없다", !clear(bg("path")) && clear(bg("o")), { path: bg("path"), o: bg("o") });
		const rh = Math.round(row.getBoundingClientRect().height);
		check("띠가 줄 높이를 꽉 채운다(줄 사이에서 끊기지 않는다)", Math.abs(Math.round(cellOf(row, "path").getBoundingClientRect().height) - rh) <= 1, [Math.round(cellOf(row, "path").getBoundingClientRect().height), rh]);
		check("D 칸: 값이 기호 없이", cellOf(row, "d")?.textContent.includes("은혜") && cellOf(row, "d").textContent.includes("십자가"), cellOf(row, "d")?.textContent);
		check("태그 칸", cellOf(row, "tags")?.textContent.includes("#옛태그"), cellOf(row, "tags")?.textContent);
		check("값이 없는 칸도 빈 칸으로 있다(줄이 어긋나지 않게)", cellOf(row, "o") && cellOf(row, "o").textContent === "" && cellOf(rowOf(A), "d")?.textContent === "");
		check("제목 = 파일 이름 그대로", row.querySelector(".a4p-hub-title")?.textContent === "분류 B 값 있음", row.querySelector(".a4p-hub-title")?.textContent);

		// 칸이 줄마다 같은 자리에 온다 — 세로로 한 줄
		const rowsNow = Array.from(modal.querySelectorAll(".a4p-hub-row"));
		const lefts = (kind) => Array.from(new Set(rowsNow.map((r) => Math.round(cellOf(r, kind)?.getBoundingClientRect().left ?? -1))));
		const widths = (kind) => Array.from(new Set(rowsNow.map((r) => Math.round(cellOf(r, kind)?.getBoundingClientRect().width ?? -1))));
		const shown = (kind) => getComputedStyle(cellOf(row, kind)).display !== "none";
		const kinds = ["path", "o", "d", "tags"].filter(shown);
		check("폴더 칸은 늘 보인다", kinds.includes("path"), kinds);
		check("칸마다 모든 줄에서 왼쪽 끝이 같다", rowsNow.length > 2 && kinds.every((k) => lefts(k).length === 1), Object.fromEntries(kinds.map((k) => [k, lefts(k)])));
		check("칸마다 모든 줄에서 폭이 같다", kinds.every((k) => widths(k).length === 1), Object.fromEntries(kinds.map((k) => [k, widths(k)])));
		const head = modal.querySelector(".a4p-hub-list .a4p-hub-colhead");
		const headTexts = head ? Array.from(head.children).filter((c) => getComputedStyle(c).display !== "none").map((c) => c.textContent) : [];
		check("목록 맨 위에 칸 이름 줄", head && ["날짜", "영역", "제목", "폴더", "단계"].every((t) => headTexts.includes(t)), headTexts);
		const headLeft = (kind) => Math.round(head.querySelector(`.a4p-hub-c-${kind}`).getBoundingClientRect().left);
		check("칸 이름이 그 칸 위에 온다", kinds.every((k) => headLeft(k) === lefts(k)[0]), Object.fromEntries(kinds.map((k) => [k, [headLeft(k), lefts(k)[0]]])));
		check("칸 이름 줄은 스크롤해도 맨 위에 붙어 있다", getComputedStyle(head).position === "sticky");
		const oHead = head.querySelector(".a4p-hub-c-o");
		const dateHead = Array.from(head.children).find((c) => c.textContent === "날짜");
		check("칸 이름에 축 색이 든다(Outcome은 다른 칸 이름과 색이 다르다)", getComputedStyle(oHead).display === "none" || getComputedStyle(oHead).color !== getComputedStyle(dateHead).color, [getComputedStyle(oHead).color, getComputedStyle(dateHead).color]);

		// 제목은 다듬지 않는다 — 앞머리 날짜를 떼거나 밑줄을 가운뎃점으로 바꾸면 미리보기 머리줄 · 탐색기의 이름과 달라 보인다
		const dated = plugin.store.index.list().find((r) => /^\d{6}_.+_/.test(r.name));
		if (dated) {
			await show((f) => (f.scope = { label: "제목", folders: [], files: [dated.path] }));
			const dr = await waitFor(() => rowOf(dated.path), 3000);
			check("날짜 · 밑줄이 든 이름도 파일 이름 그대로 보인다", dr?.querySelector(".a4p-hub-title")?.textContent === dated.name, [dr?.querySelector(".a4p-hub-title")?.textContent, dated.name]);
		} else check("날짜 · 밑줄이 든 이름의 노트가 개발 볼트에 있다(없으면 이 확인을 못 한다)", false);

		// 점검으로 모으면 제목 뒤에 「걸린 까닭」 칸이 선다
		await show((f) => (f.issue = "emptyKey"));
		const why = cellOf(rowOf(B), "why");
		check("점검으로 모은 목록: 「걸린 까닭」 칸", why && why.textContent.includes("Outcome") && why.previousElementSibling?.classList.contains("a4p-hub-title"), why?.textContent);
		check("칸 이름 줄에도 「걸린 까닭」", Array.from(modal.querySelectorAll(".a4p-hub-colhead > span")).some((c) => c.textContent === "걸린 까닭"));
		await show((f) => (f.issue = "noWord"));
		check("값 없는 노트: 「값 없음」", cellOf(rowOf(A), "why")?.textContent === "값 없음", cellOf(rowOf(A), "why")?.textContent);

		// 왼쪽 「더 좁히기」의 폴더는 번호순(000 → 900) → 나머지 이름순 — 노트 수 순이 아니다
		await show((f) => (f.scope = null));
		const folderRows = () => {
			const heads = Array.from(modal.querySelectorAll(".a4p-hub-ax.is-more .a4p-hub-subhead"));
			const head = heads.find((h) => h.textContent === "폴더");
			const out = [];
			for (let el = head?.nextElementSibling; el && !el.classList.contains("a4p-hub-subhead"); el = el.nextElementSibling) {
				for (const r of el.matches(".a4p-hub-fv") ? [el] : Array.from(el.querySelectorAll(".a4p-hub-fv"))) out.push({ name: r.querySelector(".a4p-hub-fv-label").textContent.replace(/^📁 /, ""), n: Number(r.querySelector(".a4p-hub-fv-n").textContent.replace(/,/g, "")) });
			}
			return out;
		};
		const shownFolders = folderRows();
		const names = shownFolders.map((x) => x.name);
		const numbered = names.filter((n) => /^\d/.test(n));
		check("폴더 목록이 보인다", names.length > 2, names);
		check("번호 붙은 폴더가 앞에, 번호순으로", names.slice(0, numbered.length).every((n) => /^\d/.test(n)) && numbered.join("|") === numbered.slice().sort((a, b) => a.localeCompare(b, "ko", { numeric: true })).join("|"), names);
		check("노트 수 순이 아니다(많은 폴더가 뒤에 올 수 있다)", shownFolders.some((x, i) => i > 0 && x.n > shownFolders[i - 1].n), shownFolders.map((x) => x.n));

		// 지금 조건(위)과 함께 쓰인 값(아래)이 한눈에 갈린다 — 위가 더 크고 진하다
		const anyR = plugin.store.taxonomy.entries.R[0]?.value;
		await show((f) => {
			f.scope = null;
			if (anyR) f.axes.R.include = [anyR];
		});
		const active = modal.querySelector(".a4p-hub-active");
		const co = modal.querySelector(".a4p-hub-co");
		const aChip = active.querySelector(".a4p-hub-chip");
		const cChip = co.querySelector(".a4p-hub-chip");
		check("위 줄 앞머리 「지금 조건」 · 아래 줄 앞머리 「함께 쓰인 값」", active.querySelector(".a4p-hub-rowlabel")?.textContent === "지금 조건" && co.querySelector(".a4p-hub-rowlabel")?.textContent === "함께 쓰인 값", [active.querySelector(".a4p-hub-rowlabel")?.textContent, co.querySelector(".a4p-hub-rowlabel")?.textContent]);
		if (check("조건 칩과 함께 쓰인 값 칩이 모두 있다", aChip && cChip)) {
			const fs = (e) => parseFloat(getComputedStyle(e).fontSize);
			check("지금 조건의 칩이 더 크다", fs(aChip) > fs(cChip) + 1 && aChip.getBoundingClientRect().height > cChip.getBoundingClientRect().height + 3, [fs(aChip), fs(cChip), Math.round(aChip.getBoundingClientRect().height), Math.round(cChip.getBoundingClientRect().height)]);
			check("지금 조건 줄에는 바탕이 깔리고 아래에 선이 있다", getComputedStyle(active).backgroundColor !== getComputedStyle(co).backgroundColor && parseFloat(getComputedStyle(active).borderBottomWidth) > 0, [getComputedStyle(active).backgroundColor, getComputedStyle(co).backgroundColor, getComputedStyle(active).borderBottomWidth]);
			// 아래 줄은 축마다 한 줄 — 축 이름 칸이 위 줄의 칩과 같은 자리에서 시작한다
			const left = (e, sel) => Math.round(e.querySelector(sel).getBoundingClientRect().left);
			check("아래 줄의 축 이름이 위 줄의 칩과 같은 자리에서 시작한다", left(active, ".a4p-hub-chips") === left(co, ".a4p-hub-cogrid"), [left(active, ".a4p-hub-chips"), left(co, ".a4p-hub-cogrid")]);
		}
		await show((f) => (f.scope = null));
		check("조건이 없으면 앞머리 없이 안내만", !modal.querySelector(".a4p-hub-active .a4p-hub-rowlabel") && !modal.querySelector(".a4p-hub-active").classList.contains("has-filter"));

		// 켜고 끄기
		await show();
		check("점검을 풀면 「걸린 까닭」 칸이 사라진다", !cellOf(rowOf(B), "why"));
		const toggle = () => modal.querySelector(".a4p-hub-listhead-detail");
		check("목록 위에 켜고 끄는 글이 있다", toggle()?.textContent === "제목만 보기", toggle()?.textContent);
		toggle().click();
		await sleep(500);
		check("끄면 제목만 보인다(칸 이름 줄도 없음)", plugin.session.detail === false && rowOf(B) && !cellOf(rowOf(B), "path") && !modal.querySelector(".a4p-hub-colhead") && toggle().textContent === "폴더 · 값도 보기");
		toggle().click();
		await sleep(500);
		check("다시 켜면 칸이 돌아온다", plugin.session.detail === true && !!cellOf(rowOf(B), "path"));
	} finally {
		plugin.session.filter = JSON.parse(savedFilter);
		plugin.session.detail = savedDetail;
		ui.reload();
		H.closeHub();
	}
	return H.done();
})()
