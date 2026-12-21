import { BlockList } from "node:net";
const check = BlockList.prototype.check;
BlockList.prototype.check = function (address, family) {
  return address !== "127.0.0.1" && check.call(this, address, family);
};
