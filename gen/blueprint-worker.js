// One blueprint per worker; the page ends it when the setup changes.
self.onmessage = async ({ data }) => {
  try {
    const v = self.location.search;
    importScripts('blueprint.js' + v);
    const res = await fetch('blueprint.wasm' + v);
    if (!res.ok) throw new Error(`the blueprint generator did not load (HTTP ${res.status})`);
    const generate = await self.FBlueprint.loadGenerator(await res.arrayBuffer());
    self.postMessage(self.FBlueprint.firstAnswer(generate, data.requests));
  } catch (e) { self.postMessage({ why: String(e.message || e) }); }
};
