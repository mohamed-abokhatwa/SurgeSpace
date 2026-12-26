// Keyboard shortcuts as this computer writes them: ⌘S on a Mac, Ctrl+S elsewhere.
import { isMac } from './desktop';
export const keyText = (s: string) => (isMac()
  ? s.replace(/Ctrl\/⌘/g, '⌘').replace(/(,| or) ⌘? ?\+? ?Ctrl \+ Y/g, '').replace(/, Ctrl \+ Y/, '').replace(/Ctrl ?\+ ?Shift ?\+ ?/g, '⇧⌘').replace(/⌘ ?\+ ?Shift ?\+ ?/g, '⇧⌘').replace(/Ctrl\+Y/g, '⇧⌘Z').replace(/(Ctrl|⌘) ?\+ ?/g, '⌘')
  : s.replace(/Ctrl\/⌘/g, 'Ctrl'));
