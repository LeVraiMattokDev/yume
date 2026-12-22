/** Drops the accents: "Café" gives "Cafe". */
export const stripAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Folds accents and case: "Café" matches "cafe". */
export const fold = (s: string) => stripAccents(s).toLowerCase();
