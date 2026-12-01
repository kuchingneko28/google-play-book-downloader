import type { CAC } from 'cac';
import { register as registerDoctor } from './doctor';
import { register as registerDownload } from './download';
import { register as registerInfo } from './info';
import { register as registerMetadata } from './metadata';
import { register as registerShelf } from './shelf';

export function registerCommands(cli: CAC): void {
  registerDownload(cli);
  registerShelf(cli);
  registerInfo(cli);
  registerMetadata(cli);
  registerDoctor(cli);
}
