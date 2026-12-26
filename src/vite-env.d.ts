/// <reference types="vite/client" />

/** Personal data from src/data/private/, empty in a normal build. See vite.config.ts. */
declare module 'virtual:private-data' {
  export const apartments: import('./types').Apartment[];
  export const settings: { weeklyCapNzd?: number; defaultCampusId?: string; spreadsheetId?: string };
}
