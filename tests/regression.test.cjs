const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(root, p), "utf8");

test("JavaScript files and inline application scripts parse", () => {
  const files = [
    "shared/bfstore.js", "shared/update.js",
    "isofeed/app.js", "myofeed/app.js",
    "chronos/sw.js", "isofeed/sw.js", "myofeed/sw.js", "reaction/sw.js"
  ];
  for (const file of files) assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }), file);

  for (const file of ["chronos/index.html", "isofeed/index.html", "myofeed/index.html", "reaction/index.html"]) {
    const html = read(file);
    const scripts = [...html.matchAll(/<script([^>]*)>([\\s\\S]*?)<\\/script>/gi)];
    for (let i = 0; i < scripts.length; i++) {
      if (/\\bsrc\\s*=/.test(scripts[i][1])) continue;
      const code = scripts[i][2].trim();
      if (code) assert.doesNotThrow(() => new vm.Script(code, { filename: file + "#inline-" + i }), file + " inline script " + i);
    }
  }
});

for (const app of ["chronos", "isofeed", "myofeed", "reaction"]) {
  test(app + " service worker only removes its own previous caches", async () => {
    const listeners = {};
    const initial = [
      "chronos-v6", "chronos-v7",
      "isofeed-v17", "isofeed-v18",
      "myofeed-v27", "myofeed-v28",
      "reaction-v12", "reaction-v13",
      "shared-assets-v1", "other-app-cache"
    ];
    const deleted = [];
    const cacheApi = {
      keys: async () => initial.slice(),
      delete: async key => { deleted.push(key); return true; }
    };
    const self = {
      location: { origin: "https://example.test" },
      clients: { claim: () => Promise.resolve() },
      addEventListener: (name, fn) => { listeners[name] = fn; },
      skipWaiting: () => Promise.resolve()
    };
    vm.runInNewContext(read(app + "/sw.js"), { self, caches: cacheApi, Promise, URL });
    let activation;
    listeners.activate({ waitUntil: promise => { activation = promise; } });
    await activation;
    const prefix = app + "-";
    assert.deepEqual(deleted.sort(), initial.filter(k => k.startsWith(prefix) && k !== ({
      chronos: "chronos-v7", isofeed: "isofeed-v18", myofeed: "myofeed-v28", reaction: "reaction-v13"
    })[app]).sort());
    assert.equal(deleted.some(k => !k.startsWith(prefix)), false);
  });
}
