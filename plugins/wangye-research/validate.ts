import type { Block } from "./types.ts";

function fail(at: string, message: string): never {
	throw new Error(`${at}：${message}`);
}

function record(value: unknown, at: string): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) fail(at, "需要对象");
	const proto = Object.getPrototypeOf(value);
	if (proto !== null && proto !== Object.prototype) fail(at, "需要普通对象");
	for (const key of Reflect.ownKeys(value)) {
		const descriptor = Object.getOwnPropertyDescriptor(value, key);
		if (typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor))
			fail(at, "只允许普通数据属性");
	}
	return value as Record<string, unknown>;
}

function fields(obj: Record<string, unknown>, at: string, ...allowed: string[]) {
	for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail(at, `不支持的字段 ${key}`);
}

function list(value: unknown, at: string, max: number, min = 1): unknown[] {
	if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) fail(at, "需要数组");
	if (value.length < min || value.length > max) fail(at, min === max ? `需要 ${max} 项` : `需要 ${min} 至 ${max} 项`);
	if (Reflect.ownKeys(value).length !== value.length + 1) fail(at, "数组不能缺项或带额外属性");
	for (let i = 0; i < value.length; i++) {
		const d = Object.getOwnPropertyDescriptor(value, i);
		if (!d?.enumerable || !("value" in d)) fail(`${at}[${i}]`, "缺少数据项");
	}
	return value;
}

function string(value: unknown, at: string, required = false): string {
	if (typeof value !== "string" || value.length > 65536) fail(at, "需要不超过 64K 的字符串");
	if (required && !value.trim()) fail(at, "不能为空");
	return value;
}

function finite(value: unknown, at: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) fail(at, "需要有限数值");
	return value;
}

function cell(value: unknown, at: string) {
	if (typeof value === "string") string(value, at);
	else finite(value, at);
}

function block(value: unknown, at: string) {
	const b = record(value, at);
	const check = (...keys: string[]) => fields(b, at, "kind", "title", ...keys);
	const optional = (...keys: string[]) => {
		for (const key of keys) if (Object.hasOwn(b, key)) string(b[key], `${at}.${key}`);
	};
	string(b.title, `${at}.title`, true);
	switch (b.kind) {
		case "line":
		case "bar":
		case "scatter":
		case "box": {
			const box = b.kind === "box";
			if (box) check("groups");
			else {
				check("series", "labels", "xLabel", "yLabel");
				optional("xLabel", "yLabel");
				if (Object.hasOwn(b, "labels"))
					list(b.labels, `${at}.labels`, 20000).forEach((v, i) => {
						string(v, `${at}.labels[${i}]`);
					});
			}
			const groups = box ? "groups" : "series";
			const points = box ? "values" : "points";
			let count = 0;
			list(b[groups], `${at}.${groups}`, 16).forEach((g, i) => {
				const path = `${at}.${groups}[${i}]`;
				const group = record(g, path);
				fields(group, path, "name", points);
				string(group.name, `${path}.name`, true);
				const data = list(group[points], `${path}.${points}`, 20000);
				count += data.length;
				if (count > 20000) fail(at, "数据点合计不能超过 20000 个");
				data.forEach((point, j) => {
					const p = `${path}.${points}[${j}]`;
					if (box) finite(point, p);
					else
						list(point, p, 3, 2).forEach((v, k) => {
							finite(v, `${p}[${k}]`);
						});
				});
			});
			break;
		}
		case "heatmap": {
			check("values", "rows", "columns");
			const rows = list(b.values, `${at}.values`, 200);
			let width = 0;
			rows.forEach((row, i) => {
				const path = `${at}.values[${i}]`;
				const values = list(row, path, width || 200, width || 1);
				width = values.length;
				values.forEach((v, j) => {
					finite(v, `${path}[${j}]`);
				});
			});
			for (const key of ["rows", "columns"])
				if (Object.hasOwn(b, key)) {
					const n = key === "rows" ? rows.length : width;
					list(b[key], `${at}.${key}`, n, n).forEach((v, i) => {
						string(v, `${at}.${key}[${i}]`);
					});
				}
			break;
		}
		case "table": {
			check("columns", "rows");
			const columns = list(b.columns, `${at}.columns`, 64);
			columns.forEach((v, i) => {
				string(v, `${at}.columns[${i}]`);
			});
			list(b.rows, `${at}.rows`, 5000, 0).forEach((row, i) => {
				const path = `${at}.rows[${i}]`;
				list(row, path, columns.length, columns.length).forEach((v, j) => {
					cell(v, `${path}[${j}]`);
				});
			});
			break;
		}
		case "feed":
		case "image":
		case "pdf": {
			if (b.kind === "feed") {
				check("path", "view", "seconds");
				if (!["line", "bar", "scatter", "table", "log"].includes(string(b.view, `${at}.view`)))
					fail(`${at}.view`, "不支持的视图类型");
				if (Object.hasOwn(b, "seconds")) {
					const seconds = finite(b.seconds, `${at}.seconds`);
					if (!Number.isInteger(seconds) || seconds < 3 || seconds > 3600)
						fail(`${at}.seconds`, "刷新间隔必须为 3 至 3600 的整数");
				}
			} else {
				if (b.kind === "pdf") check("path", "caption", "page");
				else check("path", "caption");
				optional("caption");
			}
			const path = string(b.path, `${at}.path`, true);
			if (
				path !== path.trim() ||
				path.startsWith("/") ||
				/[\\:]|\p{Cc}/u.test(path) ||
				path.split("/").includes("..")
			)
				fail(`${at}.path`, "只允许工作目录内的相对路径");
			const ext =
				b.kind === "feed"
					? /\.(csv|tsv|jsonl|log|txt)$/i
					: b.kind === "pdf"
						? /\.pdf$/i
						: /\.(png|jpe?g|webp|gif)$/i;
			if (!ext.test(path)) fail(`${at}.path`, "文件扩展名与媒体类型不匹配");
			if (Object.hasOwn(b, "page") && (!Number.isSafeInteger(b.page) || finite(b.page, `${at}.page`) < 1))
				fail(`${at}.page`, "页码必须为正整数");
			break;
		}
		case "metric":
			check("value", "unit", "note");
			cell(b.value, `${at}.value`);
			optional("unit", "note");
			break;
		case "progress": {
			check("current", "total", "note");
			const total = finite(b.total, `${at}.total`);
			if (total <= 0) fail(`${at}.total`, "总量必须为正数");
			const current = finite(b.current, `${at}.current`);
			if (current < 0 || current > total) fail(`${at}.current`, "当前进度应在 0 和总量之间");
			optional("note");
			break;
		}
		case "text":
		case "log":
		case "formula":
			check("text");
			string(b.text, `${at}.text`);
			break;
		default:
			fail(`${at}.kind`, "未知的区块类型");
	}
}

export function validate(blocks: unknown): asserts blocks is Block[] {
	list(blocks, "区块列表", 48, 0).forEach((v, i) => {
		block(v, `第 ${i + 1} 个区块`);
	});
}
