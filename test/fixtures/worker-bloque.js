// Worker de test : boucle synchrone infinie (aucune promesse ne peut s'exécuter), arrêtable seulement de l'extérieur.
import { workerData } from 'node:worker_threads';
if (workerData && workerData.mode === 'rapide') {
  const { parentPort } = await import('node:worker_threads');
  parentPort.postMessage({ resultat: { ok: true } });
} else {
  for (;;) {
    /* blocage synchrone volontaire */
  }
}
