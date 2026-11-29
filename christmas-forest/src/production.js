import {WorkerEntrypoint} from 'cloudflare:workers';
import worker, {cleanup} from './index.js';

export default worker;

export class ForestMaintenance extends WorkerEntrypoint {
  async pruneExpiredRecords() {
    await cleanup(this.env);
  }
}
