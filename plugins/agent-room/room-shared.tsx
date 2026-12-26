import type { RoomMember } from "./contract.ts";
import { HARNESS_INFO } from "./models.ts";
export function memberLabel(member: RoomMember | undefined, number: number) {
	return member?.role.trim() || (number ? `成员 ${number}` : "成员");
}
export function modelName(member: RoomMember) {
	const info = HARNESS_INFO.find((item) => item.id === member.harness);
	return member.model || info?.models[0].label.match(/（(?:环境路由：)?(.+)）/)?.[1] || "默认模型";
}
const faces = [
	["#9baeff", "M6 9h12v8H6zM9 6h6M9 12v1m6-1v1"],
	["#89d6b4", "M5 12 9 6h6l4 6-4 6H9zM10 11v2m4-2v2"],
	["#f2b287", "M6 16V8l3 2h6l3-2v8l-6 2zM10 13h.1m3.9 0h.1"],
	["#d0abff", "M5 13a7 7 0 0 1 14 0v4H5zM10 12v1m4-1v1"],
	["#83d1e9", "M5 12l7-7 7 7-7 7zM10 12h.1m3.9 0h.1"],
	["#e8a7bc", "M5 11h14v5H5zM12 7v4m-2 2.5h.1m3.9 0h.1"],
];
export function Avatar({ member, number, size = 24 }: { member?: RoomMember; number: number; size?: number }) {
	const [color, path] = faces[Math.max(0, number - 1) % faces.length];
	return (
		<svg aria-hidden="true" width={size} height={size} style={{ flexShrink: 0, color }} viewBox="0 0 24 24">
			<rect width="24" height="24" rx="7" fill="currentColor" opacity=".15" />
			<path
				d={path}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.6"
				strokeLinejoin="round"
				strokeLinecap="round"
			/>
			{member?.status === "running" && <circle r="3" cx="21" cy="3" fill="var(--ar-good)" />}
		</svg>
	);
}
