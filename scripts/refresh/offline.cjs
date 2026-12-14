/* eslint-disable @typescript-eslint/no-require-imports -- Node --require preloader */
// Preload in every Node subprocess in frozen staging. Fail immediately on a
// TCP/TLS request; allow local IPC used by the compiler and browser harness.
const net = require("node:net");
const { syncBuiltinESMExports } = require("node:module");
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
  if ((typeof opts === "string" && opts.startsWith("/")) || opts?.path ||
      ["127.0.0.1","::1","localhost"].includes(opts?.host))
    return connect.apply(this,args);
  throw new Error("Network disabled in frozen refresh");
};
const blocked = () => { throw new Error("Network disabled in frozen refresh"); };
globalThis.fetch = blocked;
for (const kind of ["node:http","node:https","node:tls","node:http2","node:dgram"]) {
  const mod = require(kind);
  for (const name of ["get","request","connect","createSocket"]) if (typeof mod[name] === "function") mod[name] = blocked;
}
syncBuiltinESMExports();
