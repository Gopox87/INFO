// Corps du worker d'analyse (voir analyse.js) : reçoit l'entrée par workerData, poste {resultat} ou {erreur}.
import { parentPort, workerData } from 'node:worker_threads';
import { analyserDirect } from './analyse.js';

try {
  const resultat = await analyserDirect(workerData);
  parentPort.postMessage({ resultat });
} catch (e) {
  parentPort.postMessage({ erreur: String((e && e.message) || e).slice(0, 300) });
}
