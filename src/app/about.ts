// What the About page says about the maker. The founder's part follows the About page of his own website.
export interface Founder { name: string; title: string; text: string; link?: string }
export const COMPANY = { name: 'Engineering for Root Cause Solutions', place: 'Makkah, Saudi Arabia', site: 'https://engspace.app' };
export const FOUNDER: Founder = {
  name: 'Mohamed Abokhatwa', title: 'Technical and Engineering Manager, PMP, PMI-RMP, ENV SP',
  text: 'A mechanical engineer with more than 22 years in large water infrastructure and building services: transmission pipelines, pump stations, water and wastewater treatment. His speciality is hydraulic transient analysis, water hammer and surge. He founded and builds SurgeSpace.',
  link: 'https://abokhatwa.com',
};
