// What the About page says about the maker. The founder's part appears only once he has given it.
export interface Founder { name: string; title: string; text: string; link?: string }
export const COMPANY = { name: 'Engineering for Root Cause Solutions', place: 'Makkah, Saudi Arabia', site: 'https://engspace.app' };
export const FOUNDER: Founder | null = null;
