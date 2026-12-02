const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../city/dist/assets/players.js"), "utf8");
const storage = new Map();
const localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
function tab() {
  const handlers = {};
  const context = vm.createContext({
    localStorage, window: {addEventListener: (type, fn) => { handlers[type] = fn; }},
    miniLaunch: null, storageKey: "streaky-city-v1", mode: "player", state: {},
    clearTimeout, el: () => ({}), go() {}, resetAdminPanel() {}, loadDemo: () => ({}),
    playerApi: async () => ({}),
  });
  vm.runInContext(source, context);
  vm.runInContext("resetPlayerView=()=>{}; connected=true", context);
  return {context, handlers};
}

async function checkLogout() {
  const key = "streaky-city-account";
  const identity = JSON.stringify({id: 7});
  storage.set(key, identity);
  storage.set("streaky-city-v1-account-7", '{"history":[1]}');
  storage.set("streaky-city-v1-demo-7", '{"history":[2]}');
  storage.set("streaky-city-v1-account-8", '{"history":[3]}');
  const first = tab(), other = tab();
  await vm.runInContext("logoutPlayer()", first.context);
  assert.equal(storage.has(key), false);
  assert.equal(storage.has("streaky-city-v1-account-7"), false);
  assert.equal(storage.has("streaky-city-v1-demo-7"), false);
  // A pending edit in another tab before its storage notification arrives.
  storage.set("streaky-city-account-pending-7", '{"game":{}}');
  other.handlers.storage({key, oldValue: identity, newValue: null});
  assert.equal(vm.runInContext("account", other.context), null);
  assert.equal(storage.has("streaky-city-account-pending-7"), false);
  assert.equal(storage.has("streaky-city-v1-account-8"), true);
}
checkLogout().catch(error => { console.error(error); process.exitCode = 1; });
