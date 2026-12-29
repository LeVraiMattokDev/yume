export type Role = "leadDev" | "developer" | "contributor";

/** The contributors page, here and in the mobile app. The picture of each is `public/contributors/<login>.png`. */
export const CONTRIBUTORS: { login: string; role: Role }[] = [
  { login: "LeVraiMattokDev", role: "leadDev" },
  { login: "SundayMC", role: "contributor" },
  { login: "Tigerstone56", role: "contributor" },
  { login: "xXLePrinceTheoXx", role: "contributor" },
];
