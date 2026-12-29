# local.limits · Codex quota refresh

Local changes to [Mayhopar/i-need-to-pi at 0796bb3](https://github.com/Mayhopar/i-need-to-pi/tree/0796bb3f48fa3e700b0ec544d800ad5156e563fa), distributed as an MIT patch (see LICENSE). Adds provider-bound refresh requests, cooldown and stale-data handling for the Chat UI quota button. No account configuration is included.

To reproduce, use a separate clean checkout of the upstream project. From its root:

```sh
git switch --detach 0796bb3f48fa3e700b0ec544d800ad5156e563fa
PATCH=/absolute/path/to/pi-roam-plugins/patches/local-limits/refresh.patch
git apply --check "$PATCH" && git apply "$PATCH"
```

Use the patched checkout **instead of** the stock plugin source, not alongside it. The default `install.sh` does not apply this patch. Recheck compatibility before updating upstream. The refresh action requires a matching Codex provider and an active session.
