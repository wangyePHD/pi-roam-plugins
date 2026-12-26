import { bool, defineFacet, invalid, obj, opt, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	makeAsAgents,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RoomKind, TeamFields } from "./contract.ts";
import { buildTeam } from "./team.ts";

export default defineFacet((_host, self) => {
	thingTools(self, RoomKind, {
		description: "协作室 Agent Room：从普通聊天指令一键创建多人团队，指定编排者、角色、模型、职责、目录与权限。",
		instructions:
			"用户要求建协作室时直接用 make，不要改源码、代建普通会话或启动临时子智能体。名称未指定就按目标简短命名。根据人数和目标补全合理分工；编排者计入总人数，明确说“另加”则另算。只询问真正缺失的必要信息。默认仅创建，不执行，默认只读。只有用户明确要求立即开始才传 start:true，只有明确授权的成员可设 write:true。创建后用 pi__things__workspace__open({thing:room}) 展示。若返回 startError，房间已经创建，不要重复创建。",
		tools: ({ here }) => [
			defineTool({
				name: "make",
				description:
					"创建已配置的协作室，默认放在本会话（自动出现在协作室侧栏），可指定有创建权限的 workspace。members 为 1–32 个成员，lead 唯一，默认第一人。默认 pi / openai-codex/gpt-6.3-astra；可设置 defaultHarness、defaultModel，成员覆盖优先；切换执行器时默认使用新执行器自身模型，空字符串也表示原生默认。harness: pi、codex、claude、dsh、mcode、opencode。模型格式示例：pi 用 openai-codex/gpt-6.3-astra、codex 用 gpt-6.3-astra、mcode 用 MiniMax-M4、dsh 用 deepseek-v4-pro。cwd 本机绝对路径，可稍后选择；成员可单独覆盖。start 需要任务和目录，可能产生费用。",
				parameters: obj({
					name: str({ min: 1, max: 200 }),
					workspace: opt(WorkspaceId),
					...TeamFields,
					start: opt(bool()),
				}),
				structuredOutputSchema: obj({
					room: str(),
					workspace: WorkspaceId,
					started: bool(),
					startError: opt(str()),
				}),
				execute: async ({ name, workspace, start, ...input }, _api, context) => {
					if (!name.trim() || !input.members?.length) throw invalid("args", "需要房间名和成员列表");
					const { task, cwd } = buildTeam(input);
					if (start && (!task.trim() || !cwd)) throw invalid("args", "立即开始需要任务和本机工作目录，未创建房间");
					return chord(async (ctx) => {
						const room = await makeAsAgents(here, workspace, RoomKind, { name: name.trim(), input }, ctx);
						const result = { room, workspace: workspace ?? here.info.value.workspace };
						if (start) {
							try {
								const ref = await getThingWith(RoomKind, room, "write", ctx);
								await ref.start(ctx);
							} catch (error) {
								return answered({
									...result,
									started: false,
									startError: error instanceof Error ? error.message : String(error),
								});
							}
						}
						return answered({ ...result, started: !!start });
					}, context);
				},
			}),
		],
	});
});
