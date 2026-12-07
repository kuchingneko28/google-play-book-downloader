import type { CAC } from 'cac';
import { register as registerActivation } from './activation';
import { register as registerAuth } from './auth';
import { register as registerDecrypt } from './decrypt';
import { register as registerDoctor } from './doctor';
import { register as registerDownload } from './download';
import { register as registerInfo } from './info';
import { register as registerLibrary } from './library';
import { register as registerSetup } from './setup';

export function registerCommands(cli: CAC): void {
  registerDownload(cli);
  registerLibrary(cli);
  registerAuth(cli);
  registerActivation(cli);
  registerSetup(cli);
  registerDecrypt(cli);
  registerInfo(cli);
  registerDoctor(cli);
}
