import { arr, bool, int, obj, Server, SessionId, SignInId, type Static, str } from "@earendil-works/pi-roam/v1";
import { connect } from "./plugin.ts";

export const ConnectApp = connect.app("app");
export const nameSchema = str({ max: 40 });
// A non-lingering hold, even when the browser is not on the Connect screen.
// No client-supplied logins, URLs, session ids or identity claims.
export const WindowHere = connect.remote(
	"window",
	{
		version: 1,
		params: { alias: nameSchema, changed: str({ max: 16 }) },
		hostAddress: () => Server(),
		state: { here: bool() },
	},
	{ linger: false },
);
export const Device = obj({ signIn: SignInId, alias: nameSchema, windows: int({ min: 1 }), sessions: arr(SessionId) });
export type Device = Static<typeof Device>;
export const MyDevices = connect.remote(
	"devices",
	{
		version: 1,
		params: {},
		hostAddress: () => Server(),
		state: { devices: arr(Device) },
	},
	{ linger: false },
);
