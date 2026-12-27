import { bool, plugin } from "@earendil-works/pi-roam/v1";
// Per-person, server-backed workspace mark; never infer the session type from its title.
export const controller = plugin("wangye.session-hub").mark("controller", bool(), false);
