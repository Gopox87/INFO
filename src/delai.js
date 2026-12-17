// Délais d'attente : toute opération réseau ou IA est bornée dans le temps (jamais d'attente infinie).

export const DELAI_REQUETE_MS = 90_000;
export const DELAI_JUGE_MS = 240_000;

/** Erreur de délai dépassé (code « DELAI ») : reconnaissable sans dépendre du message. */
export class ErreurDelai extends Error {
  constructor(message) {
    super(message);
    this.name = 'ErreurDelai';
    this.code = 'DELAI';
  }
}

export function estDelai(e) {
  return !!e && e.code === 'DELAI';
}

/**
 * Exécute `fn(signal)` avec un délai maximal. Au-delà : le signal est interrompu et la promesse est rejetée
 * (ErreurDelai), même si `fn` ignore le signal. `delaiMs` non fini ou <= 0 : pas de délai.
 */
export function avecDelai(delaiMs, message, fn) {
  if (!Number.isFinite(delaiMs) || delaiMs <= 0) return Promise.resolve().then(() => fn(undefined));
  const ctrl = new AbortController();
  let minuteur;
  const delai = new Promise((_, rejeter) => {
    minuteur = setTimeout(() => {
      const e = new ErreurDelai(message);
      ctrl.abort(e);
      rejeter(e);
    }, delaiMs);
  });
  const travail = Promise.resolve().then(() => fn(ctrl.signal));
  travail.catch(() => {}); // rejet tardif après délai : déjà traité
  return Promise.race([travail, delai]).finally(() => clearTimeout(minuteur));
}
