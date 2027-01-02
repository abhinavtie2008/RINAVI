// Preloaded into the CLI under test: any attempt to use the network throws.
import dns from "node:dns";
import net from "node:net";

const refuse = () => {
  throw new Error("network access attempted");
};
net.Socket.prototype.connect = refuse;
dns.lookup = refuse;
globalThis.fetch = refuse;
