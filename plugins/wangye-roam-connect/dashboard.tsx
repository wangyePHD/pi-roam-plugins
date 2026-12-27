import { isLoopback, PublicBase, type SessionId, type SignInId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type MySignIn, MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import {
	ErrorLine,
	type Held,
	homePath,
	navigate,
	PageConnection,
	useAction,
	useHeld,
	useMe,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { pageSignIn, SignInAnotherDevice } from "@earendil-works/pi-roam/v1/web/sign-in";
import { PublicAddressPartsAt } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { type Device, MyDevices } from "./contract.ts";
import s from "./screen.module.css";

type Naming = { alias: string; setAlias: (next: string) => void };
const LIST = ["list"] as const;
type Logins = Held<typeof MySignIns, typeof LIST>;

export function Dashboard(naming: Naming) {
	const status = useRegistry(PageConnection);
	const [pair, setPair] = useState(false);
	const [draft, setDraft] = useState<string | undefined>(undefined);
	const devices = useHeld(MyDevices, {}, ["devices"]);
	const logins = useHeld(MySignIns, {}, LIST);
	const offline = status === "waiting" || status === "connecting";
	return (
		<div className={s.screen} data-roam-connect="">
			<div className={s.body}>
				<header className={s.header}>
					<div>
						<span className={s.brand}>ROAM CONNECT</span>
						<h1 className={s.heading}>多端协同</h1>
					</div>
					<button
						type="button"
						className={s.primary}
						disabled={offline}
						aria-expanded={pair && !offline}
						onClick={() => setPair(!pair)}
					>
						{pair && !offline ? "收起连接面板" : "＋ 连接设备"}
					</button>
				</header>
				{offline ? (
					<p className={s.note} aria-live="polite">
						与主机的连接已中断，正在重连。设备列表将在恢复后刷新。
					</p>
				) : (
					<>
						{pair && <Pairing />}
						{devices.kind === "ready" && logins.kind === "ready" ? (
							<Connected
								{...naming}
								draft={draft}
								setDraft={setDraft}
								devices={devices.held.data.devices}
								logins={logins.held}
							/>
						) : (
							<p aria-live="polite">
								{devices.kind === "loading" || logins.kind === "loading"
									? "正在获取设备…"
									: "无法读取设备，请确认当前登录与插件状态。"}
							</p>
						)}
					</>
				)}
			</div>
		</div>
	);
}

function Pairing() {
	const base = useHeld(PublicBase, {}, ["host"]);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	if (base.kind !== "ready")
		return (
			<p className={s.note}>{base.kind === "loading" ? "正在检查跨设备地址…" : "无法读取主机地址，请检查连接。"}</p>
		);
	const hosted = base.held.data.host !== null;
	return (
		<section className={s.panel}>
			<h2 className={s.title}>用手机或平板连接</h2>
			{hosted ? (
				<p className={s.note}>
					请用目标浏览器打开可信的 HTTPS 地址。一次性登录码等同于本人权限，10
					分钟内有效。不要分享或截图。收起面板不会让旧码失效，生成新码会替换旧码。
				</p>
			) : (
				<p className={s.note}>
					{owner
						? "如未显示二维码，请进入 Global → Radius，开启 Remote access，等状态变为 Online 再回来。用手机扫下方 Radius 入口码，在 Chrome 登录同一账号。"
						: "请向主机所有者获取可访问的 Pi 地址，在另一端登录同一账号。"}{" "}
					localhost 链接只能在主机使用，不能在手机上打开。
				</p>
			)}
			{!hosted ? (
				<div data-connect-remote="">
					<PublicAddressPartsAt slot="device" />
				</div>
			) : location.protocol === "https:" || isLoopback(new URL(location.href)) ? (
				<SignInAnotherDevice start="hint" />
			) : (
				<p className={s.note}>当前地址未加密。请改用可信的 HTTPS 地址或在主机本地打开此页面。</p>
			)}
			<p className={s.note}>Android 可在 Chrome 菜单中选择「添加到主屏幕」。主机需保持运行并联网。</p>
		</section>
	);
}

function Connected({
	devices,
	logins,
	alias,
	setAlias,
	draft,
	setDraft,
}: Naming & { draft: string | undefined; setDraft: (value: string | undefined) => void } & {
	devices: readonly Device[];
	logins: Logins;
}) {
	const [here] = useState(pageSignIn);
	const { rows, moreAfter } = logins.data.list;
	const byId = new Map(rows.map((r) => [r.signIn, r]));
	const others = devices.filter((d) => d.signIn !== here);
	const mine = devices.find((d) => d.signIn === here);
	const editing = draft !== undefined;
	const action = useAction(logins);
	return (
		<>
			<section className={s.panel}>
				<div className={s.line}>
					<div className={s.grow}>
						<div className={s.caption}>此设备</div>
						<h2 className={s.title}>{alias || (here && byId.get(here)?.label) || "当前浏览器"}</h2>
					</div>
					<button
						type="button"
						className={s.button}
						onClick={() => {
							setDraft(editing ? undefined : alias);
						}}
					>
						{editing ? "取消" : "命名"}
					</button>
					<button type="button" className={s.button} onClick={() => navigate(homePath([], CodingApp))}>
						打开工作区 ↗
					</button>
				</div>
				{editing && (
					<form
						className={s.line}
						onSubmit={(e) => {
							e.preventDefault();
							setAlias(draft.trim());
							setDraft(undefined);
						}}
					>
						<input
							className={s.input}
							aria-label="此浏览器的名称"
							placeholder="例如：书房平板（留空恢复默认）"
							maxLength={40}
							value={draft}
							onChange={(e) => setDraft(e.target.value)}
						/>
						<button className={s.primary} type="submit">
							保存
						</button>
					</form>
				)}
				{mine?.sessions.map((id) => (
					<Continue key={id} id={id} />
				))}
			</section>
			<div className={s.section}>
				<h2 className={s.title}>其他在线设备 · {others.length}</h2>
				<p className={s.note}>点击会话只在本机打开，另一端保持原样。终端由各端共享，请轮流输入。</p>
			</div>
			{others.length === 0 ? (
				<div className={s.empty}>在另一台设备登录同一个 Pi，打开的会话就会显示在这里。</div>
			) : (
				others.map((d) => (
					<section className={s.panel} data-peer="" key={d.signIn}>
						<div className={s.line}>
							<div className={s.grow}>
								<h3 className={s.title}>{d.alias || byId.get(d.signIn)?.label || "其他浏览器"}</h3>
								<span className={s.note}>
									{d.windows} 个页面 · {d.sessions.length} 个会话
								</span>
							</div>
							<span className={s.badge}>● 在线</span>
						</div>
						{d.sessions.map((id) => (
							<Continue key={id} id={id} />
						))}
					</section>
				))
			)}
			<details className={s.panel}>
				<summary className={s.summary}>管理登录与撤销授权</summary>
				<p className={s.note}>
					按登录记录区分设备，同一设备的不同浏览器分别列出。时间为上次使用。撤销仅结束这次登录，不会移除 Radius
					账号或作废未使用的登录码。
				</p>
				{rows.map((row) => (
					<Login
						key={row.signIn}
						row={row}
						own={here}
						logins={logins}
						device={devices.find((d) => d.signIn === row.signIn)}
					/>
				))}
				{moreAfter && (
					<button
						type="button"
						className={s.button}
						disabled={action.pending}
						onClick={() => action.run((ctx) => logins.plain.more(ctx))}
					>
						加载更多
					</button>
				)}
				<ErrorLine text={action.error} />
			</details>
		</>
	);
}

// Resolve names and access through the normal workspace hold. No synchronised URLs, direct terminal writes or forced navigation.
function Continue({ id }: { id: SessionId }) {
	const hold = useWorkspace(id, ["info"]);
	if (hold.kind !== "ready") return <p className={s.note}>{hold.kind === "loading" ? "读取会话…" : "会话已不可用"}</p>;
	const { info } = hold.held.data;
	if (!info.present || info.kind !== SessionWorkspace.name) return null;
	return (
		<button
			type="button"
			className={s.session}
			data-resume=""
			onClick={() => navigate(`/at/w/${encodeURIComponent(id)}?app=${CodingApp}`)}
		>
			<span className={s.grow}>{info.name || "未命名会话"}</span>
			<span className={s.jump}>继续会话 →</span>
		</button>
	);
}

function Login({
	row,
	own,
	logins,
	device,
}: {
	row: MySignIn;
	own: SignInId | undefined;
	logins: Logins;
	device?: Device;
}) {
	const action = useAction(logins);
	const [confirm, setConfirm] = useState(false);
	const [ended, setEnded] = useState(false);
	const local = row.signIn === own;
	return (
		<div className={s.login}>
			<div className={s.line}>
				<div className={s.grow}>
					<strong>{device?.alias || row.label || "未命名设备"}</strong>
					<div className={s.note}>
						{local ? "本机" : device ? "在线" : "未连接"} · {device?.alias && row.label ? `${row.label} · ` : ""}
						{new Date(row.lastUsedAt).toLocaleString()}
					</div>
				</div>
				{!local && own !== undefined && (
					<button
						type="button"
						className={s.button}
						disabled={action.pending}
						onClick={() => setConfirm(!confirm)}
					>
						{confirm ? "取消" : "撤销授权"}
					</button>
				)}
			</div>
			{confirm && (
				<div className={s.line}>
					<span className={s.grow}>
						确认结束 {row.label || "此设备"} 于 {new Date(row.createdAt).toLocaleString()}{" "}
						建立的登录？此操作将断开这次登录的所有页面。
					</span>
					<button
						type="button"
						className={s.danger}
						disabled={action.pending}
						onClick={() =>
							action.run(async (ctx) => {
								const done = await logins.plain.revoke({ signIn: row.signIn }, ctx);
								if (!done) setEnded(true);
								setConfirm(false);
							})
						}
					>
						确认撤销
					</button>
				</div>
			)}
			{ended && <span aria-live="polite">该登录已结束。</span>}
			<ErrorLine text={action.error} />
		</div>
	);
}
