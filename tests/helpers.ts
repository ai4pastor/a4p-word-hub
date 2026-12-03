import { buildTaxonomy, PkmFile } from "../src/taxonomy";
import { DEFAULT_PROPS, Taxonomy } from "../src/types";
import { Frontmatter } from "../src/values";
import { buildRecord, NoteRecord } from "../src/word-index";

export const ROOT = "900. 설정/910. PKM";

export function pkm(...rel: string[]): PkmFile[] {
	return rel.map((r) => {
		const path = `${ROOT}/${r}.md`;
		return { path, basename: r.slice(r.lastIndexOf("/") + 1) };
	});
}

/** 시험용 작은 분류 체계 — 메인 볼트와 같은 약속(축별 하위 폴더 + 이름 앞 기호) */
export function sampleTaxonomy(): Taxonomy {
	return buildTaxonomy(
		pkm(
			"🌍 World/📖 100 신학",
			"🌍 World/📩 101 조직신학",
			"🌍 World/📩 102 성경신학",
			"🌍 World/📖 200 설교 & 사역",
			"🌍 World/📩 201 청소년부 설교",
			"🌍 World/📩 203 대예배 설교",
			"🌍 World/📩 206 설교 조각 & 영감",
			"🎯 Outcome/🏷️ 설교",
			"🎯 Outcome/🏷️ 연구",
			"🎯 Outcome/🏷️ 참고자료",
			"🛤️ Route/📝완료",
			"🛤️ Route/📝입력",
			"🛤️ Route/📝기록",
			"🛤️ Route/📝작업",
			"✝️ Doctrine/🔖십자가",
			"✝️ Doctrine/🔖부활",
			"✝️ Doctrine/🔖성육신",
			"✝️ Doctrine/🔖성령님",
			"👤 People/홍길동",
		),
		ROOT,
	);
}

let seq = 0;

export function note(name: string, fm: Frontmatter | null, folder = "300. 설교"): NoteRecord {
	seq++;
	return buildRecord(
		{ path: `${folder}/${name}.md`, basename: name, mtime: 1_700_000_000_000 + seq * 1000, ctime: 1_700_000_000_000, frontmatter: fm },
		DEFAULT_PROPS,
	);
}

export const L = (v: string): string => `[[${v}]]`;
