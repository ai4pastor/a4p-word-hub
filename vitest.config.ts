import path from "node:path";
import { defineConfig } from "vitest/config";

// obsidian 패키지는 형식만 있고 실행 코드가 없다 — 옵시디언 쪽 모듈(writer · store)을 시험할 때는 작은 대역을 쓴다
export default defineConfig({
	resolve: { alias: { obsidian: path.resolve(__dirname, "tests/obsidian-stub.ts") } },
});
