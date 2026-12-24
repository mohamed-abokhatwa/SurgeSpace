// About: what the program is, how its answers are checked, who makes it.
import { COMPANY, FOUNDER, type Founder } from '../app/about';
import { tr } from '../app/i18n';
import { Logo } from './Logo';
import { CONTACT_EMAIL } from '../license/publicKey';

const DOES: [string, string][] = [
  ['Surge analysis', 'Pump trips and starts, valve operations, vapour cavities and air, in lines and networks.'],
  ['Protection design', 'Vessels, tanks, air valves and valve closures designed, tested in every case, costed and compared.'],
  ['Autopilot', 'From drawings, tables and a description to a finished study.'],
  ['Report', 'A complete engineering report in English or Arabic.'],
];
const HOW: string[] = [
  'A run is calculated a second time by a separate program, written with another method. The two must agree before a result is called verified; what the second one does not cover is said.',
  'Thousands of random systems are held to rules that must always be true: water is conserved, and the way a line is drawn changes nothing.',
  'Checked against closed-form theory, EPANET, published cases and real projects.',
  'When something was assumed, left out or not tested, the program says so.',
];
export function About({ version }: { version: string }) {
  const f = FOUNDER as Founder | null;
  return (
    <div className="about">
      <div className="about-h"><Logo size={58} /><div><h2>SurgeSpace</h2><p>{tr('Water hammer and surge analysis for pipelines and networks')}</p><span className="pill">{tr('Version')} {version}</span></div></div>
      <div className="about-g">{DOES.map(([t, d]) => <div key={t}><b>{tr(t)}</b><p>{tr(d)}</p></div>)}</div>
      <h3>{tr('How far you can trust it')}</h3>
      <ul>{HOW.map((x) => <li key={x}>{tr(x)}</li>)}</ul>
      <p className="small muted">{tr('The results support the judgement of a qualified engineer; they do not replace it.')}</p>
      {f && <><h3>{tr('The founder')}</h3><div className="about-f"><b>{f.name}</b><span className="muted"> · {f.title}</span><p>{f.text}</p>{f.link && <a href={f.link} target="_blank" rel="noreferrer">{f.link.replace(/^https?:\/\//, '')}</a>}</div></>}
      <h3>{tr('The company')}</h3>
      <p>{COMPANY.name}, {COMPANY.place}<br /><a href={COMPANY.site} target="_blank" rel="noreferrer">engspace.app</a> · <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></p>
      <p className="small muted">© {new Date().getFullYear()} {COMPANY.name}</p>
    </div>
  );
}
