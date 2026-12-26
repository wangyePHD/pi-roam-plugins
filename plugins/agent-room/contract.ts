// The agent room kind (`wangye.agent-room.room`): one collaboration = one room, with a shared task, a working folder
// and a list of members (a harness + model + role/instruction + write), which start/stop runs them in parallel.
// Data only: every facet imports it.
import {
	arr,
	bool,
	editor,
	method,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { activities } from "./activity.ts";
import { messages } from "./messages.ts";
import { agentRoomPlugin } from "./plugin.ts";

/** The room app (`wangye.agent-room.room`), which the Home tile opens with. */
export const RoomApp = agentRoomPlugin.app("room");

/** The harnesses a member may run as (the same set `runner.ts` accepts). */
export const HARNESSES = ["claude", "codex", "dsh", "mcode", "opencode", "pi"] as const;
export type HarnessId = (typeof HARNESSES)[number];

/** A member's run status. */
export const MEMBER_STATUSES = ["queued", "running", "done", "failed", "stopped"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

/** A room's status. */
export const ROOM_STATUSES = ["idle", "running", "done"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

/** One member of a room (see `RoomMember`); `cwd` is its own folder, the room's when left out. */
export const MemberSchema = obj({
	id: str(),
	harness: str(),
	model: str(),
	role: str(),
	instruction: str(),
	write: bool(),
	/** Whether this member is the room's lead (编排者: plans, assigns, reviews and synthesizes). At most one true. */
	lead: bool(),
	cwd: opt(str()),
	status: str(),
	activity: opt(obj({ kind: oneOf(...activities), since: num(), tools: num() })),
	output: str(),
	error: str(),
	durationMs: num(),
	costUsd: num(),
	/** Tokens this member has used across all its runs in this room (0 when unknown/estimated). */
	tokens: num(),
});
export type RoomMember = Static<typeof MemberSchema>;

/** Per-invocation ledger, retained with the initiating turn even if a member is removed. */
const CallSchema = obj({
	memberId: str(),
	harness: str(),
	model: str(),
	phase: str(),
	tokens: num(),
	cacheReadTokens: opt(num()),
	estimated: bool(),
	costUsd: opt(num()),
	ok: bool(),
	diagnostic: opt(str()),
});
export type RoomCall = Static<typeof CallSchema>;

/** One entry of a room's conversation: the user's task or follow-up, a member's answer, the lead's plan or the final summary. kind: "user" | "member" | "plan" | "summary". */
export const ChatEntrySchema = obj({
	id: str(),
	kind: str(), // "user" | "member"
	memberId: str(),
	text: str(),
	at: num(),
	calls: opt(arr(CallSchema)),
	unverified: opt(bool()),
	/** Public continuation links only; never use private messages as shared evidence. */
	resumeFrom: opt(str()),
	cwd: opt(str()),
	assignment: opt(str()),
	roster: opt(str()),
});
export type ChatEntry = Static<typeof ChatEntrySchema>;
const CHAT = arr(ChatEntrySchema);

const TASK = str();
const CWD = str();
const MODE = str();
const STATUS = str();
const MEMBERS = arr(MemberSchema);
const CREATED_AT = num();

/** A room's stored state (`server.ts` keeps one value per room). */
export const RoomStateSchema = obj({
	task: TASK,
	cwd: CWD,
	mode: MODE,
	status: STATUS,
	members: MEMBERS,
	createdAt: CREATED_AT,
	chat: CHAT,
});
export type RoomState = Static<typeof RoomStateSchema>;

// A creation request contains configuration only, never runtime state, ids or chat.
export const TeamFields = {
	task: opt(str()),
	cwd: opt(str()),
	defaultHarness: opt(oneOf(...HARNESSES)),
	defaultModel: opt(str()),
	members: arr(
		obj({
			role: str({ min: 1, max: 120 }),
			instruction: opt(str()),
			harness: opt(oneOf(...HARNESSES)),
			model: opt(str()),
			lead: opt(bool()),
			write: opt(bool()),
			cwd: opt(str()),
		}),
		{ min: 1, max: 32 },
	),
};
export const TeamInput = obj({ ...TeamFields, members: opt(TeamFields.members) });
export type TeamInput = Static<typeof TeamInput>;
/**
 * A room: its shared task, folder, mode, status, members and createdAt; `configure` edits the fields given (members
 * replaced whole when given), `start` runs every member with a harness in parallel, `stop` stops the running ones.
 */
export const RoomKind = agentRoomPlugin.thing("room", {
	version: 1,
	make: { atLeast: editor },
	input: TeamInput,
	state: {
		task: TASK,
		cwd: CWD,
		mode: MODE,
		status: STATUS,
		members: MEMBERS,
		createdAt: CREATED_AT,
		chat: CHAT,
	},
	methods: {
		configure: method(
			obj({
				task: opt(str()),
				cwd: opt(str()),
				mode: opt(str()),
				members: opt(arr(MemberSchema)),
			}),
		),
		start: method(),
		stop: method(),
		// Reject a direct message if the requested member became the public lead before delivery.
		followUp: method(obj({ message: str({ min: 1 }), memberId: opt(str()), privateOnly: opt(bool()) })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["task", "cwd", "mode", "status", "members", "createdAt", "chat"],
			atLeast: viewer,
		},
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "configure"], atLeast: editor },
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "configure", "start", "stop", "followUp"],
			atLeast: participant,
		},
	},
});

export const VisibleRooms = agentRoomPlugin.selection("visible-rooms", {
	kinds: [RoomKind],
	depth: "everything",
	sort: [{ by: "madeAt", dir: "desc" }],
});
