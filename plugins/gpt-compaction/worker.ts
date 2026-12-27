import { awaitWithContext, BACKGROUND_CONTEXT, contribute, defineFacet, withCancel } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { HarnessSettings, type RunSettings, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { compact } from "./plugin.ts";
import { type CatalogRow, rules } from "./policy.ts";

export default defineFacet((host) => {
    contribute(host, compact.id("policy"), (self) => {
        const settings = self.writable<RunSettings>({});
        self.contribute(HarnessSettings, settings);
        // Only watch model names and window sizes. No conversation access or provider requests.
        thingHarness(self, ModelProvider, (things) => {
            const providers = things.filter((p) => p.granted.has("use"));
            let ready = Promise.resolve();
            return {
                again: () => {
                    const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
                    const catalogs = new Map<string, ReturnType<typeof rules>>();
                    const publish = () => {
                        if (context.abortSignal?.aborted) return;
                        const modelOverrides = Object.assign({}, ...catalogs.values());
                        settings.set(Object.keys(modelOverrides).length ? { compaction: { modelOverrides } } : {});
                    };
                    ready = Promise.allSettled(providers.map(async ({thing, ref}) => {
                        const watch = await ref.models.watch(context);
                        if (context.abortSignal?.aborted) return;
                        const update = (rows: readonly CatalogRow[]) => {
                            catalogs.set(thing, rules(thing, rows));
                            publish();
                        };
                        update(watch.value.rows);
                        watch.start(async (event) => {
                            if (event.kind === "value") update(event.value.rows);
                        });
                    })).then(() => publish());
                    return () => cancel("provider list changed");
                },
                effect: async (_, context) => { await awaitWithContext(ready, context); },
            };
        });
    });
});
