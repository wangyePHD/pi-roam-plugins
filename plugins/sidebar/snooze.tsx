// The snooze button and its time choices, from T3 Thread: presets (30 minutes, 1 hour, tomorrow 9:00, next Monday
// 9:00, indefinitely), a duration in hours or days, another day and hour, or a custom local time in the future.

import { ChevronLeftIcon, ChevronRightIcon, Popover, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "./messages.ts";
import styles from "./sessions-list.module.css";
import { hour, indefinite, later, localInput, monday } from "./triage.ts";

type PickTime = { choose: (time: number) => void };

export function Snooze({ choose }: PickTime) {
	const popup = usePopup();
	const { t } = useMessages(messages);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger title={t("snooze")} aria-label={t("snooze")} className={styles.quick}>
				<svg
					aria-hidden="true"
					width="15"
					height="15"
					viewBox="0 0 20 20"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.6"
				>
					<circle cx="10" cy="10" r="7.5" />
					<path d="M10 5v5l3 2" />
				</svg>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={4}>
					<Popover.Popup className={styles.popup} aria-label={t("snooze")}>
						{popup.open && (
							<Times
								choose={(time) => {
									popup.onOpenChange(false);
									choose(time);
								}}
							/>
						)}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function Times({ choose }: PickTime) {
	const { t, locale } = useMessages(messages);
	const [now] = useState(Date.now);
	const [page, setPage] = useState<"duration" | "date" | "custom">();
	const [amount, setAmount] = useState(1);
	const [days, setDays] = useState(false);
	const [day, setDay] = useState(1);
	const [at, setAt] = useState(9);
	const [custom, setCustom] = useState(localInput(now + hour));
	const [error, setError] = useState(false);
	const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
	const calendar = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", weekday: "short" });
	const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
	const presets = {
		half: now + hour / 2,
		hour: now + hour,
		tomorrow: later(now, 1, 9),
		monday: monday(now),
		forever: indefinite,
	};
	function submit(time: number) {
		if (time > Date.now()) choose(time);
		else setError(true);
	}
	if (!page)
		return (
			<>
				{(Object.keys(presets) as (keyof typeof presets)[]).map((key) => (
					<button key={key} onClick={() => submit(presets[key])} type="button">
						{t(key)} {key !== "forever" && <small>{clock.format(presets[key])}</small>}
					</button>
				))}
				<hr />
				{(["duration", "date", "custom"] as const).map((key) => (
					<button
						key={key}
						onClick={() => {
							setPage(key);
							setError(false);
						}}
						type="button"
					>
						{t(key)} <ChevronRightIcon />
					</button>
				))}
				{error && <small role="alert">{t("future")}</small>}
			</>
		);
	const time =
		page === "custom"
			? Date.parse(custom)
			: page === "date"
				? later(now, day, at)
				: days
					? later(now, amount)
					: now + amount * hour;
	return (
		<>
			<button onClick={() => setPage(undefined)} type="button">
				<ChevronLeftIcon />
				{t("back")}
			</button>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					submit(time);
				}}
			>
				{page === "custom" ? (
					<input
						type="datetime-local"
						aria-label={t(page)}
						required
						value={custom}
						onChange={(e) => setCustom(e.target.value)}
					/>
				) : page === "date" ? (
					<>
						<select aria-label={t(page)} value={day} onChange={(e) => setDay(Number(e.target.value))}>
							{range(14).map((n) => (
								<option key={n} value={n}>
									{calendar.format(later(now, n))}
								</option>
							))}
						</select>
						<select aria-label={t("hours")} value={at} onChange={(e) => setAt(Number(e.target.value))}>
							{range(24).map((n) => (
								<option key={n} value={n - 1}>
									{clock.format(later(now, day, n - 1))}
								</option>
							))}
						</select>
					</>
				) : (
					<>
						<select aria-label={t(page)} value={amount} onChange={(e) => setAmount(Number(e.target.value))}>
							{range(days ? 14 : 24).map((n) => (
								<option key={n}>{n}</option>
							))}
						</select>
						<select
							aria-label={t("duration")}
							value={days ? "days" : "hours"}
							onChange={(e) => {
								setDays(e.target.value === "days");
								setAmount(1);
							}}
						>
							<option value="hours">{t("hours")}</option>
							<option value="days">{t("days")}</option>
						</select>
					</>
				)}
				{error && <small role="alert">{t("future")}</small>}
				<button type="submit">
					{t("snooze")}{" "}
					{Number.isFinite(time) && (
						<small>
							{calendar.format(time)} {clock.format(time)}
						</small>
					)}
				</button>
			</form>
		</>
	);
}
