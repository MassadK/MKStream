// Where other devices at home find this PC.
import { networkInterfaces } from 'node:os';

const HOME = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** @param {number} [port] */
export const homeAddresses = (port = 48190) =>
  Object.values(networkInterfaces()).flatMap((all) => all ?? []).filter((a) => a.family === 'IPv4' && !a.internal && HOME.test(a.address)).map((a) => `http://${a.address}:${port}`);
