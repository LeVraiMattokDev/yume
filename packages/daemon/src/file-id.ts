import type { BigIntStats } from "node:fs";

/** What tells a file or a folder from one made later under its name. The number alone may serve again once it is gone. */
export const fileId = ({ ino, birthtimeNs }: BigIntStats) => `${ino} ${birthtimeNs}`;
